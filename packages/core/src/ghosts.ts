import { randomUUID } from "node:crypto";
import { featureOn } from "./features.js";
import { existsSync } from "node:fs";
import { prisma } from "./db.js";
import { authorize, checkAccess, type Actor, type MemberDirectory } from "./accessControl.js";
import { withAudit, type Tx } from "./audit.js";
import { mapGuildRole } from "./guildRoles.js";
import { createTeam, LastTeam, placeGhostInTx, removeTeam } from "./teams.js";
import { seedTeamsToRemove } from "./seed.js";

const TEST_GUILD = "Test Guild";
const TEST_TEAM = "Test Team";
import type { Person, TeamMemberType, WowClass } from "./generated/prisma/client.js";
import { SPECS } from "./specs.js";
import { characterNameKey, claimNamesInGuild, cleanCharacterName, lockPersonCharacters } from "./characters.js";
import { startFreelancerInTx } from "./freelancers.js";
import { PENDING_PER_GUILD, TooManyRequests, requestToJoin } from "./joins.js";

// Ghost test raiders (C6): pretend players, only ever on staging, so views can
// be tried at full size. A ghost is a Person with isTest set and a Discord id
// of "ghost:<uuid>", which no real Discord id can be (the person_test_id rule
// ties the two). Ghosts hold no Discord roles, so they can be members but
// never officers, and the bot never mentions, pings or DMs them
// (apps/bot/src/lib/ghostGuard.ts). The spec is the "C6: ghost test raiders
// on staging" doc.

export const GHOST_PREFIX = "ghost:";
/** The most ghosts one request makes. */
export const GHOST_BATCH_LIMIT = 50;

export function isGhostId(discordId: string): boolean {
  return discordId.startsWith(GHOST_PREFIX);
}

export type Env = Record<string, string | undefined>;

/**
 * The lock baked into release images. The Dockerfile writes it when the
 * checkout has release.json, which only the Release workflow's commits on
 * `production` have, so production's image can never allow ghosts, whatever
 * its variables say.
 */
export const GHOST_LOCK_PATH = "deploy/no-ghosts";

/** Whether this image is a release build, locked against ghosts. */
export function ghostsLocked(lockPath: string = GHOST_LOCK_PATH): boolean {
  return existsSync(lockPath);
}

/**
 * Ghosts are allowed only in an image that isn't a release build, with both
 * an explicit switch and staging's environment name, so neither a copied
 * variable nor a renamed environment turns them on in production.
 */
export function ghostsAllowed(env: Env = process.env, lockPath: string = GHOST_LOCK_PATH): boolean {
  return env.GHOSTS_ENABLED === "1" && env.RAILWAY_ENVIRONMENT_NAME === "staging" && !ghostsLocked(lockPath);
}

/** /ghosts setup's leader role must be one the person holds, so mapping it lets them manage teams. */
export class LeaderRoleNotHeld extends Error {
  constructor() {
    super("Pick a role you hold.");
    this.name = "LeaderRoleNotHeld";
  }
}

export class GhostsNotAllowed extends Error {
  constructor() {
    super("Ghost test raiders are only allowed on staging.");
    this.name = "GhostsNotAllowed";
  }
}

export class GhostsEnabledOutsideStaging extends Error {
  constructor() {
    super("GHOSTS_ENABLED is set on a release build or outside staging, which never allow ghosts. Remove the variable. Refusing to start.");
    this.name = "GhostsEnabledOutsideStaging";
  }
}

export class GhostDataOutsideStaging extends Error {
  constructor(readonly count: number) {
    super(`This database has ${count} ghost test raider(s), which only staging may have. Refusing to start.`);
    this.name = "GhostDataOutsideStaging";
  }
}

/**
 * Boot calls this. GHOSTS_ENABLED set on a release build, or anywhere but
 * staging, stops the bot, so the slip is seen; and outside staging, any
 * ghost in the database stops it.
 */
export async function assertNoGhostsOutsideStaging(env: Env = process.env, lockPath: string = GHOST_LOCK_PATH): Promise<void> {
  if (env.GHOSTS_ENABLED !== undefined && (ghostsLocked(lockPath) || env.RAILWAY_ENVIRONMENT_NAME !== "staging")) {
    throw new GhostsEnabledOutsideStaging();
  }
  if (ghostsAllowed(env, lockPath)) return;
  const count = await prisma.person.count({ where: { isTest: true } });
  if (count > 0) throw new GhostDataOutsideStaging(count);
}

/**
 * The member directory with ghosts added: while ghosts are allowed, a ghost
 * id is a member of every server, with no roles. Everyone else, and every
 * ghost when they aren't allowed, is answered by `base`.
 */
export function withGhosts(base: MemberDirectory, env: Env = process.env): MemberDirectory {
  const ghost = (discordId: string) => isGhostId(discordId) && ghostsAllowed(env);
  return {
    ready: (serverId) => base.ready(serverId),
    isMember: (serverId, discordId) => (ghost(discordId) ? true : !isGhostId(discordId) && base.isMember(serverId, discordId)),
    roles: (serverId, discordId) => (isGhostId(discordId) ? [] : base.roles(serverId, discordId)),
    ownerId: (serverId) => {
      const owner = base.ownerId(serverId);
      return owner && isGhostId(owner) ? undefined : owner;
    },
    // Ghosts hold no roles, so they're never a role's holders.
    holderIds: (serverId, roleId) => base.holderIds(serverId, roleId).filter((id) => !isGhostId(id)),
    role: (serverId, roleId) => base.role(serverId, roleId),
    botTopPosition: (serverId) => base.botTopPosition(serverId),
  };
}

// ---------------------------------------------------------------- presets

export const GHOST_PRESETS = ["full40", "shortHealers", "hybrids", "alts", "trialsFreelancers"] as const;

/** The presets the switches allow: no alts preset while alts are off (owner feedback, staging). */
export const shownGhostPresets = (): GhostPreset[] => GHOST_PRESETS.filter((p) => p !== "alts" || featureOn("alts"));
export type GhostPreset = (typeof GHOST_PRESETS)[number];

/** One ghost to make: their type on the team and their characters. */
interface GhostPlan {
  type: TeamMemberType;
  main: CharacterPlan;
  alts: CharacterPlan[];
}

interface CharacterPlan {
  wowClass: WowClass;
  mainSpec: string;
  offSpec?: string;
}

const c = (wowClass: WowClass, mainSpec: string, offSpec?: string): CharacterPlan => ({ wowClass, mainSpec, offSpec });

const TANKS = [c("WARRIOR", "Protection", "Fury"), c("WARRIOR", "Protection"), c("DRUID", "Feral (bear)", "Feral (cat)"), c("PALADIN", "Protection", "Holy")];
const HEALERS = [
  c("PRIEST", "Holy", "Discipline"),
  c("PRIEST", "Discipline"),
  c("PALADIN", "Holy", "Retribution"),
  c("DRUID", "Restoration", "Balance"),
  c("SHAMAN", "Restoration", "Elemental"),
];
const DAMAGE = [
  c("MAGE", "Frost"),
  c("MAGE", "Fire"),
  c("WARLOCK", "Affliction"),
  c("WARLOCK", "Destruction"),
  c("ROGUE", "Combat"),
  c("ROGUE", "Assassination"),
  c("HUNTER", "Marksmanship"),
  c("HUNTER", "Beast Mastery"),
  c("WARRIOR", "Fury", "Protection"),
  c("PRIEST", "Shadow", "Holy"),
  c("SHAMAN", "Enhancement", "Restoration"),
  c("SHAMAN", "Elemental"),
  c("DRUID", "Balance", "Restoration"),
  c("DRUID", "Feral (cat)", "Feral (bear)"),
  c("PALADIN", "Retribution", "Holy"),
];
const HYBRIDS = [
  c("DRUID", "Feral (cat)", "Feral (bear)"),
  c("DRUID", "Balance", "Restoration"),
  c("PALADIN", "Retribution", "Holy"),
  c("PALADIN", "Holy", "Protection"),
  c("SHAMAN", "Enhancement", "Restoration"),
  c("SHAMAN", "Elemental", "Restoration"),
  c("PRIEST", "Shadow", "Holy"),
  c("WARRIOR", "Fury", "Protection"),
];

const pick = <T>(list: readonly T[], i: number) => list[i % list.length];

/** The plans for a preset's default pool, in order. */
function presetPlans(preset: GhostPreset): GhostPlan[] {
  // The switches decide: no alts while alts are off, and Trials in place of Freelancers while Freelancers are off.
  const raider = (main: CharacterPlan, type: TeamMemberType = "RAIDER", alts: CharacterPlan[] = []): GhostPlan => ({
    type: type === "FREE_LANCER" && !featureOn("freelancers") ? "TRIAL" : type,
    main,
    alts: featureOn("alts") ? alts : [],
  });
  const mix = (tanks: number, healers: number, damage: number) => [
    ...Array.from({ length: tanks }, (_, i) => pick(TANKS, i)),
    ...Array.from({ length: healers }, (_, i) => pick(HEALERS, i)),
    ...Array.from({ length: damage }, (_, i) => pick(DAMAGE, i)),
  ];
  switch (preset) {
    case "full40":
      // A raiding pool of Raiders: the usual tank and healer mix, every
      // class, and two players with an alt. (Trials and Free Lancers have
      // their own preset.)
      return mix(4, 10, 26).map((main, i) => raider(main, "RAIDER", i === 5 || i === 20 ? [pick(DAMAGE, i + 3)] : []));
    case "shortHealers":
      return mix(4, 5, 31).map((main) => raider(main));
    case "hybrids":
      return Array.from({ length: 16 }, (_, i) => raider(pick(HYBRIDS, i)));
    case "alts":
      return Array.from({ length: 12 }, (_, i) =>
        raider(pick([...TANKS, ...HEALERS], i), "RAIDER", i % 3 === 0 ? [pick(DAMAGE, i), pick(HEALERS, i + 1)] : [pick(DAMAGE, i)]),
      );
    case "trialsFreelancers":
      // With Freelancers off, every one is a Trial.
      return mix(1, 3, 8).map((main, i) => raider(main, i % 2 === 0 ? "TRIAL" : "FREE_LANCER"));
  }
}

// ---------------------------------------------------------------- names

// Name parts, joined into first and last names of 2 to 12 letters. Some are
// long and some accented, so staging shows layout limits before production.
const FIRST_STARTS = ["Ar", "Bel", "Cor", "Dra", "El", "Fen", "Gal", "Hal", "Is", "Jor", "Kael", "Lor", "Mor", "Ny", "Or", "Per", "Quel", "Ran", "Syl", "Thal", "Ul", "Val", "Wyn", "Zan", "Æl", "Lú", "Ér"];
const FIRST_ENDS = ["a", "ion", "is", "or", "wyn", "eth", "ara", "ius", "ondor", "elle", "ás", "ïa", "dris", "ric", "mir", "on"];
const LAST_STARTS = ["Ash", "Black", "Dawn", "Ember", "Frost", "Gold", "Iron", "Moon", "Night", "Oak", "Raven", "Shadow", "Storm", "Sun", "Thorn", "Wind", "Winter", "Grim", "Silver", "Mör"];
const LAST_ENDS = ["blade", "brook", "fall", "forge", "hammer", "heart", "helm", "mane", "shield", "song", "strider", "vale", "ward", "whisper", "bough", "dóttir"];

const NAME_PART = /^\p{L}{2,12}$/u;

/** A small seeded random generator (mulberry32), so a seed always gives the same pool. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The first names in every batch use these, so each pool has a 12-letter
// part and an accented one.
const LONG_LASTS = ["Shadowhammer", "Wintershield", "Thornwhisper", "Stormstrider"];
const ACCENTED_STARTS = ["Æl", "Lú", "Ér"];

/** A seed given as text becomes a number (FNV-1a), so "wednesday" works as well as 7. */
function seedNumber(seed: number | string): number {
  if (typeof seed === "number") return seed;
  let h = 0x811c9dc5;
  for (const ch of seed) h = Math.imul(h ^ ch.codePointAt(0)!, 0x01000193) >>> 0;
  return h;
}

function nameMaker(seed: number | string, taken: Set<string>) {
  const random = seeded(seedNumber(seed));
  const from = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  let made = 0;
  return (): { firstName: string; lastName: string } => {
    for (;;) {
      const firstName = (made === 1 ? from(ACCENTED_STARTS) : from(FIRST_STARTS)) + from(FIRST_ENDS);
      const lastName = made === 0 ? from(LONG_LASTS) : from(LAST_STARTS) + from(LAST_ENDS);
      const key = characterNameKey(firstName, lastName);
      if (!NAME_PART.test(firstName) || !NAME_PART.test(lastName) || taken.has(key)) continue;
      taken.add(key);
      made++;
      return { firstName, lastName };
    }
  };
}

/**
 * The name keys taken in the guild, so new ghosts never clash with anyone:
 * its claims (E1), and to be safe the live characters of everyone pending or
 * approved there, which the claims should already cover.
 */
async function guildNames(tx: Tx, guildId: string): Promise<Set<string>> {
  const claims = await tx.characterNameClaim.findMany({ where: { guildId }, select: { nameKey: true } });
  const characters = await tx.character.findMany({
    where: { removedAt: null, person: { guildMembers: { some: { guildId, status: { in: ["PENDING", "APPROVED"] } } } } },
    select: { nameKey: true },
  });
  return new Set([...claims, ...characters].map((c) => c.nameKey));
}

// ---------------------------------------------------------------- add and remove

function actingPerson(actor: Actor): string {
  if (actor.kind === "person") return actor.person.id;
  if (actor.kind === "agent") return actor.officer.id;
  throw new Error("The system doesn't make ghosts.");
}

const DEFAULT_SEED = 20261223;

export interface AddGhostsInput {
  guildId: string;
  teamId: string;
  preset: GhostPreset;
  /** How many to make; the preset's own size if left out. Larger than the preset repeats its pattern. */
  count?: number;
  /** The same seed gives the same names. */
  seed?: number | string;
}

/**
 * Adds ghost raiders to a team: each an approved guild member with a place on
 * the team, a roster main and the preset's alts. One audit entry lists them.
 */
export async function addGhosts(
  directory: MemberDirectory,
  actor: Actor,
  input: AddGhostsInput,
  env: Env = process.env,
  lockPath: string = GHOST_LOCK_PATH,
): Promise<Person[]> {
  if (!ghostsAllowed(env, lockPath)) throw new GhostsNotAllowed();
  if (!GHOST_PRESETS.includes(input.preset)) throw new RangeError(`Unknown preset: ${input.preset}`);
  const base = presetPlans(input.preset);
  const count = input.count ?? base.length;
  if (!Number.isInteger(count) || count < 1 || count > GHOST_BATCH_LIMIT) {
    throw new RangeError(`Make between 1 and ${GHOST_BATCH_LIMIT} ghosts at a time.`);
  }
  await authorize(directory, actor, "ghosts.manage", { guildId: input.guildId, teamId: input.teamId });
  const by = actingPerson(actor);
  const plans = Array.from({ length: count }, (_, i) => base[i % base.length]);

  return withAudit(
    actor,
    (people: Person[]) => ({
      action: "ghosts.add",
      guildId: input.guildId,
      teamId: input.teamId,
      subjectIds: people.map((p) => p.id),
      targetIds: people.map((p) => p.id),
      change: { preset: input.preset, count },
    }),
    async (tx) => {
      const nextName = nameMaker(input.seed ?? DEFAULT_SEED, await guildNames(tx, input.guildId));
      const now = new Date();
      const people: Person[] = [];
      for (const plan of plans) {
        const mainName = nextName();
        const person = await tx.person.create({
          data: { discordId: `${GHOST_PREFIX}${randomUUID()}`, displayName: mainName.firstName, isTest: true },
        });
        await tx.guildMember.create({
          data: { guildId: input.guildId, personId: person.id, status: "APPROVED", decidedById: by, decidedAt: now, decidedType: plan.type },
        });
        const characterIds: string[] = [];
        for (const [i, ch] of [plan.main, ...plan.alts].entries()) {
          const made = i === 0 ? mainName : nextName();
          // The same name rules as everyone's (E1).
          const name = { firstName: cleanCharacterName(made.firstName, "first"), lastName: cleanCharacterName(made.lastName, "last") };
          const character = await tx.character.create({
            data: { personId: person.id, ...name, nameKey: characterNameKey(name.firstName, name.lastName), class: ch.wowClass },
          });
          const specs = [{ spec: ch.mainSpec, slot: "MAIN" as const }, ...(ch.offSpec ? [{ spec: ch.offSpec, slot: "OFF" as const }] : [])];
          for (const s of specs) {
            const info = SPECS[ch.wowClass].find((x) => x.spec === s.spec);
            if (!info) throw new Error(`No ${s.spec} spec for ${ch.wowClass}`);
            await tx.characterSpec.create({ data: { characterId: character.id, spec: s.spec, role: info.role, slot: s.slot } });
          }
          characterIds.push(character.id);
        }
        // An approved member's names are claimed in the guild, as anyone's are.
        await claimNamesInGuild(tx, person.id, input.guildId);
        if (plan.type === "FREE_LANCER") {
          // Feature 3: a Freelancer belongs to the guild, not the team.
          await lockPersonCharacters(tx, person.id);
          await startFreelancerInTx(tx, input.guildId, person.id, by, now);
        } else {
          // Placed through E2's own checks (approved member, live characters, one main).
          await placeGhostInTx(
            tx,
            by,
            { teamId: input.teamId, personId: person.id, type: plan.type, characterIds, mainId: characterIds[0] },
            env,
            lockPath,
          );
        }
        people.push(person);
      }
      return people;
    },
  );
}

/**
 * Removes the guild's ghosts (or only a team's): ends their places on teams
 * and rosters, marks them left and forgets them, the way a real "forget me"
 * does, so audit entries still point at rows that exist. Never touches
 * anyone who isn't a ghost. Returns how many were removed.
 */
export async function removeGhosts(
  directory: MemberDirectory,
  actor: Actor,
  input: { guildId: string; teamId?: string },
  env: Env = process.env,
  lockPath: string = GHOST_LOCK_PATH,
): Promise<number> {
  if (!ghostsAllowed(env, lockPath)) throw new GhostsNotAllowed();
  await authorize(directory, actor, "ghosts.manage", { guildId: input.guildId, teamId: input.teamId });

  const ghosts = await prisma.person.findMany({
    where: {
      isTest: true,
      forgottenAt: null,
      guildMembers: { some: { guildId: input.guildId } },
      ...(input.teamId ? { teamMembers: { some: { teamId: input.teamId, endedAt: null } } } : {}),
    },
    select: { id: true },
  });
  // Ghost visitors from /ghosts be who never asked belong to no guild, so
  // removing every ghost takes them too.
  // Only those made from this guild (their ghosts.actAs or ghosts.add entry names it).
  const madeHere = input.teamId
    ? []
    : await prisma.auditLog.findMany({ where: { guildId: input.guildId, action: { in: ["ghosts.actAs", "ghosts.add"] } }, select: { targetIds: true } });
  const guildless = madeHere.length
    ? await prisma.person.findMany({
        where: { id: { in: madeHere.flatMap((a) => a.targetIds) }, isTest: true, forgottenAt: null, guildMembers: { none: {} } },
        select: { id: true },
      })
    : [];
  const ids = [...ghosts, ...guildless].map((g) => g.id);
  const removed = ids.length === 0 ? 0 : await forgetGhosts(actor, input, ids);
  // E5: the seed's own teams go too, through removeTeam's check and audit,
  // when only ghosts were ever placed on them (seedTeamsToRemove).
  // While several teams is off, the guild's one team stays (LastTeam), even a seeded one.
  if (!input.teamId) {
    for (const teamId of await seedTeamsToRemove(input.guildId)) {
      await removeTeam(directory, actor, teamId).catch((err: unknown) => {
        if (!(err instanceof LastTeam)) throw err;
      });
    }
  }
  return removed;
}

async function forgetGhosts(actor: Actor, input: { guildId: string; teamId?: string }, ids: string[]): Promise<number> {
  return withAudit(
    actor,
    {
      action: "ghosts.remove",
      guildId: input.guildId,
      teamId: input.teamId,
      subjectIds: ids,
      targetIds: ids,
      change: { count: ids.length },
    },
    async (tx) => {
      const now = new Date();
      // isTest is repeated in every filter, so no slip can reach a real person.
      const mine = { personId: { in: ids }, person: { isTest: true } };
      await tx.rosterCharacter.updateMany({
        where: { personId: { in: ids }, teamMember: { person: { isTest: true } }, endedAt: null },
        data: { endedAt: now },
      });
      await tx.teamMember.updateMany({ where: { ...mine, endedAt: null }, data: { endedAt: now, endedById: actingPerson(actor), endReason: "REMOVED_FROM_GUILD", version: { increment: 1 } } });
      await tx.guildFreelancerTeam.updateMany({
        where: { freelancer: { ...mine, endedAt: null }, endedAt: null },
        data: { endedAt: now, endedById: actingPerson(actor), endReason: "FREELANCER_ENDED" },
      });
      await tx.guildFreelancer.updateMany({ where: { ...mine, endedAt: null }, data: { endedAt: now, endedById: actingPerson(actor), endReason: "FORGOTTEN", version: { increment: 1 } } });
      await tx.guildMember.updateMany({ where: { ...mine, leftAt: null }, data: { status: "LEFT", leftAt: now, version: { increment: 1 } } });
      // Gone from every guild, so their names are free everywhere.
      await tx.characterNameClaim.deleteMany({ where: { character: { personId: { in: ids }, person: { isTest: true } } } });
      // Forgetting deletes their After the night marks.
      await tx.nightMark.deleteMany({ where: { personId: { in: ids }, place: { person: { isTest: true } } } });
      await tx.lineupSpot.deleteMany({ where: { personId: { in: ids }, place: { person: { isTest: true } } } });
      for (const id of ids) {
        await tx.person.update({
          where: { id, isTest: true },
          data: { forgottenAt: now, discordId: `${GHOST_PREFIX}${randomUUID()}` },
        });
      }
      return ids.length;
    },
  );
}

/** Forgets a ghost who never got into a guild (its request lost the race for the last pending place). */
async function forgetGuildlessGhost(actor: Actor, guildId: string, id: string): Promise<void> {
  await withAudit(actor, { action: "ghosts.remove", guildId, subjectIds: [id], targetIds: [id], change: { count: 1 } }, (tx) =>
    tx.person.updateMany({
      where: { id, isTest: true, guildMembers: { none: {} } },
      data: { forgottenAt: new Date(), discordId: `${GHOST_PREFIX}${randomUUID()}` },
    }),
  );
}

/** A guild's current ghosts, for listing. */
export async function listGhosts(guildId: string) {
  const placed = await prisma.teamMember.findMany({
    where: { endedAt: null, team: { guildId }, person: { isTest: true, forgottenAt: null } },
    select: {
      type: true,
      team: { select: { name: true } },
      person: { select: { id: true, displayName: true } },
      characters: {
        where: { endedAt: null },
        select: { isMain: true, character: { select: { firstName: true, lastName: true, class: true } } },
      },
    },
    orderBy: [{ team: { name: "asc" } }, { addedAt: "asc" }],
  });
  // Feature 3: guild Freelancers, listed after, with their characters oldest first.
  const freelancers = await prisma.guildFreelancer.findMany({
    where: { guildId, endedAt: null, person: { isTest: true, forgottenAt: null } },
    orderBy: { addedAt: "asc" },
    select: {
      person: {
        select: {
          id: true,
          displayName: true,
          characters: { where: { removedAt: null }, orderBy: { createdAt: "asc" }, select: { firstName: true, lastName: true, class: true } },
        },
      },
    },
  });
  return [
    ...placed,
    ...freelancers.map((f) => ({
      type: "FREE_LANCER" as const,
      team: null,
      person: { id: f.person.id, displayName: f.person.displayName },
      characters: f.person.characters.map((character, i) => ({ isMain: i === 0, character })),
    })),
  ];
}

/** The guild the ghost commands use in a server: its oldest. */
export function serverTestGuild(serverId: string) {
  return prisma.guild.findFirst({
    where: { serverId },
    orderBy: { createdAt: "asc" },
    include: { teams: { where: { removedAt: null }, orderBy: { createdAt: "asc" } } },
  });
}

/**
 * Staging scaffolding: makes sure the server has a guild and a team, so
 * ghosts have somewhere to go. It uses the server's own guild, the one the
 * ghost commands use (`serverTestGuild`), and only makes "Test Guild" when
 * the server has none (C2's guild.create: the server owner). The leader
 * role is mapped on a new guild, or on an existing one only when the actor
 * can't yet manage its teams, so it never adds a mapping nobody needed.
 * A guild with no live team gets "Test Team"; one with teams keeps them.
 */
export async function setUpTestGuild(
  directory: MemberDirectory,
  actor: Actor,
  input: { serverId: string; leaderRoleId: string },
  env: Env = process.env,
  lockPath: string = GHOST_LOCK_PATH,
): Promise<{ guildId: string; guildName: string; teamId: string; teamName: string; madeGuild: boolean; madeTeam: boolean }> {
  if (!ghostsAllowed(env, lockPath)) throw new GhostsNotAllowed();

  // Checked before anything is saved, so a role they don't hold never leaves a mapping behind.
  if (actor.kind !== "person" || !directory.roles(input.serverId, actor.person.discordId).includes(input.leaderRoleId)) {
    throw new LeaderRoleNotHeld();
  }

  let guild: { id: string; name: string } | null = await serverTestGuild(input.serverId);
  const madeGuild = !guild;
  if (!guild) {
    await authorize(directory, actor, "guild.create", { serverId: input.serverId });
    guild = await withAudit(
      actor,
      (g: { id: string }) => ({ action: "guild.create", guildId: g.id, targetIds: [g.id] }),
      (tx) => tx.guild.create({ data: { serverId: input.serverId, name: TEST_GUILD, timezone: "America/Chicago" } }),
    );
  }
  const guildId = guild.id;
  if (madeGuild || !(await checkAccess(directory, actor, "team.manage", { guildId }))) {
    await mapGuildRole(directory, actor, { guildId, roleId: input.leaderRoleId, level: "GUILD_LEADER" });
  }

  const existing = await prisma.team.findFirst({ where: { guildId, removedAt: null }, orderBy: { createdAt: "asc" } });
  const team = existing ?? (await createTeam(directory, actor, { guildId, name: TEST_TEAM }));
  return { guildId, guildName: guild.name, teamId: team.id, teamName: team.name, madeGuild, madeTeam: !existing };
}

// ---------------------------------------------------------------- testing as a ghost

/**
 * Staging: one Discord account can play both sides of a workflow. `/ghosts be`
 * makes the bot treat the caller as a ghost (a fresh visitor, or a ghost
 * already in the guild), and `/ghosts ask` has ghosts ask to join, so an
 * officer has requests to review. Both need ghosts.manage in a guild of the
 * server, and both are audited.
 */
export class NotAGhost extends Error {
  constructor() {
    super("That isn't a ghost here.");
    this.name = "NotAGhost";
  }
}

/** The first guild of the server where the actor may manage ghosts; refuses (as for the oldest guild) when there's none. */
async function ghostGuildFor(directory: MemberDirectory, actor: Actor, serverId: string): Promise<string> {
  const guilds = await prisma.guild.findMany({ where: { serverId }, orderBy: { createdAt: "asc" }, select: { id: true } });
  for (const g of guilds) if (await checkAccess(directory, actor, "ghosts.manage", { guildId: g.id })) return g.id;
  await authorize(directory, actor, "ghosts.manage", { guildId: guilds[0]?.id ?? NIL_UUID });
  throw new Error("unreachable");
}

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const GHOST_VISITOR_NAME = "Ghost visitor";

/**
 * The ghost the caller will act as: the one named, which must be a live
 * ghost who has been in one of this server's guilds, or else a fresh ghost
 * visitor with no characters and no guild. Audited as `ghosts.actAs`, by the
 * real person, naming the ghost.
 */
export async function ghostToBe(
  directory: MemberDirectory,
  actor: Actor,
  input: { serverId: string; ghostId?: string },
  env: Env = process.env,
  lockPath: string = GHOST_LOCK_PATH,
): Promise<Person> {
  if (!ghostsAllowed(env, lockPath)) throw new GhostsNotAllowed();
  const guildId = await ghostGuildFor(directory, actor, input.serverId);
  const ghostId = input.ghostId === undefined ? undefined : UUID.test(input.ghostId) ? input.ghostId : NIL_UUID;
  return withAudit(
    actor,
    (ghost: Person) => ({ action: "ghosts.actAs", guildId, subjectIds: [ghost.id], targetIds: [ghost.id], change: { fresh: ghostId === undefined } }),
    async (tx) => {
      if (ghostId === undefined) {
        return tx.person.create({ data: { discordId: `${GHOST_PREFIX}${randomUUID()}`, displayName: GHOST_VISITOR_NAME, isTest: true } });
      }
      const ghost = await tx.person.findFirst({
        where: { id: ghostId, isTest: true, forgottenAt: null, guildMembers: { some: { guild: { serverId: input.serverId } } } },
      });
      if (!ghost) throw new NotAGhost();
      return ghost;
    },
  );
}

/** The live ghosts of a server's guilds, for the `/ghosts be` picker: main character's name (or display name) and status. */
export async function ghostsInServer(serverId: string) {
  const rows = await prisma.person.findMany({
    where: { isTest: true, forgottenAt: null, guildMembers: { some: { guild: { serverId } } } },
    select: {
      id: true,
      displayName: true,
      characters: { where: { removedAt: null }, orderBy: { createdAt: "asc" }, take: 1, select: { firstName: true, lastName: true } },
      guildMembers: { where: { guild: { serverId } }, select: { status: true, guild: { select: { name: true } } } },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return rows.map((r) => ({
    id: r.id,
    name: r.characters[0] ? `${r.characters[0].firstName} ${r.characters[0].lastName}` : r.displayName,
    memberships: r.guildMembers.map((m) => ({ guildName: m.guild.name, status: m.status })),
  }));
}

const GHOST_NOTES = [
  "Hi! Raided as main tank last tier, happy to heal too.",
  "Found you through a friend.\nI can make most raid nights.",
  "Returning player, still gearing up.",
];

/**
 * Has `count` new ghosts ask to join the guild, each with one character from
 * the full-40 mix, through E3's own requestToJoin (so every rule applies and
 * each request is audited as the ghost's own). Most ask as Raiders, every
 * third as a Freelancer, and every other one leaves a note. Stops early,
 * without failing, when the guild's pending limit is reached. Returns the
 * ghosts who asked.
 */
export async function ghostsAskToJoin(
  directory: MemberDirectory,
  actor: Actor,
  input: { guildId: string; serverId: string; count: number; seed?: number | string },
  env: Env = process.env,
  lockPath: string = GHOST_LOCK_PATH,
): Promise<Person[]> {
  if (!ghostsAllowed(env, lockPath)) throw new GhostsNotAllowed();
  if (!Number.isInteger(input.count) || input.count < 1 || input.count > GHOST_BATCH_LIMIT) {
    throw new RangeError(`Make between 1 and ${GHOST_BATCH_LIMIT} ghosts at a time.`);
  }
  await authorize(directory, actor, "ghosts.manage", { guildId: input.guildId });
  const plans = presetPlans("full40");
  const seed = input.seed ?? Date.now();
  const asked: Person[] = [];
  // Each ghost is made just before it asks, so stopping early leaves none behind.
  for (let i = 0; i < input.count; i++) {
    if ((await prisma.guildMember.count({ where: { guildId: input.guildId, status: "PENDING" } })) >= PENDING_PER_GUILD) break;
    const { person, name } = await withAudit(
      actor,
      (made: { person: Person }) => ({
        action: "ghosts.add",
        guildId: input.guildId,
        subjectIds: [made.person.id],
        targetIds: [made.person.id],
        change: { preset: "visitors", count: 1 },
      }),
      async (tx) => {
        // The same seed walks the same names, skipping those taken by now (the batch's earlier ghosts included).
        const name = nameMaker(seed, await guildNames(tx, input.guildId))();
        const person = await tx.person.create({
          data: { discordId: `${GHOST_PREFIX}${randomUUID()}`, displayName: name.firstName, isTest: true },
        });
        return { person, name };
      },
    );
    const plan = plans[(i * 7) % plans.length].main;
    try {
      await requestToJoin(withGhosts(directory, env), { kind: "person", person }, {
        guildId: input.guildId,
        fromServerId: input.serverId,
        // While Freelancers are switched off, every ghost asks as a Raider.
        commitment: i % 3 === 2 && featureOn("freelancers") ? "WHEN_FREE" : "EVERY_RAID",
        note: i % 2 === 0 ? GHOST_NOTES[(i / 2) % GHOST_NOTES.length] : undefined,
        character: { ...name, wowClass: plan.wowClass, main: plan.mainSpec, off: plan.offSpec },
      });
    } catch (err) {
      // Lost a race for the last pending place: forget the ghost that couldn't ask.
      if (err instanceof TooManyRequests && err.scope === "guild") {
        await forgetGuildlessGhost(actor, input.guildId, person.id);
        break;
      }
      throw err;
    }
    asked.push(person);
  }
  return asked;
}
