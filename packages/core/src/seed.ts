import { createHash } from "node:crypto";
import { prisma } from "./db.js";
import { authorize, AccessDenied, type Actor, type MemberDirectory } from "./accessControl.js";
import { withAudit, type AuditEntry, type Tx } from "./audit.js";
import { claimNamesInGuild, lockPersonCharacters, prepareCharacter } from "./characters.js";
import { GHOST_LOCK_PATH, GHOST_PREFIX, GhostsNotAllowed, ghostsAllowed, isGhostId, withGhosts, type Env } from "./ghosts.js";
import { guildNameKey } from "./guilds.js";
import { COOLDOWN_DAYS, requestToJoin } from "./joins.js";
import { placeInTx } from "./teams.js";
import { testingRefusal } from "./testDatabase.js";
import { SEED_PLAN, SEED_TEAMS, type SeedPerson, type SeedTeam } from "./seedPool.js";

// E5: builds SEED_PLAN's guild. The 6 pending people ask through E3's own
// requestToJoin, so their officers' posts are E4's and the only ones. Every
// other person is written by seedMemberInTx, one transaction each, with
// past dates, which no door allows, so it checks for itself every time that
// it runs only for ghosts where ghosts are allowed, or on a local test
// database under NODE_ENV=test (the browser tests' world). Its audit rows
// keep the real time and record the offsets.

const DAY = 24 * 60 * 60 * 1000;

/** The seed step was asked to write outside staging's ghosts or the browser tests' database. */
export class SeedNotAllowed extends Error {
  constructor() {
    super("The seed only writes ghosts on staging, or people on a local test database.");
    this.name = "SeedNotAllowed";
  }
}

/** A second run for a guild while the first is still going (one process). */
export class SeedRunning extends Error {
  constructor(readonly guildName: string) {
    super(`A seed is already running for ${guildName}. Try again when it finishes.`);
    this.name = "SeedRunning";
  }
}

/** The person's key already has someone: a run leaves them as they are. */
class AlreadySeeded extends Error {}

/**
 * Who the planned people are: ghosts (staging), or ordinary people with the
 * browser tests' own Discord ids.
 */
export type SeedMode = { kind: "ghosts" } | { kind: "testWorld"; discordIdFor: (key: string) => string };

export type SeedResult =
  | { already: true; guildName: string }
  | { already: false; guildName: string; added: number; mainRaid: number; altRaid: number; noTeam: number; pending: number };

/** A ghost's id for a key in a guild: a UUIDv5 of the two, so a second run finds them. */
export function seedGhostId(guildId: string, key: string): string {
  const hash = createHash("sha1").update(`ready-check seed ${guildId} ${key}`).digest();
  hash[6] = (hash[6]! & 0x0f) | 0x50;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString("hex");
  return `${GHOST_PREFIX}${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Whether the seed step may write this person here. Ghosts on staging, or anyone on a local test database. */
function seedAllowed(discordId: unknown, env: Env, lockPath: string): boolean {
  if (typeof discordId !== "string" || discordId.length === 0) return false;
  if (isGhostId(discordId)) return ghostsAllowed(env, lockPath);
  return testingRefusal(env) === undefined;
}

export interface SeedMemberInput {
  guildId: string;
  discordId: string;
  plan: SeedPerson;
  /** The seed's teams in this guild, by name. */
  teams: Record<SeedTeam, string>;
}

/**
 * Writes one planned person, inside the caller's transaction: the person
 * and their characters (E1's rules), and unless they're to ask for
 * themselves (PENDING), their membership with past dates, their name
 * claims if approved, and their places, placed through E2's placeInTx with
 * a past `now`. Returns the person and the audit entry, `seed.member` (or
 * `seed.person` for someone who will ask), with ids and offsets only.
 * Refuses (SeedNotAllowed) before writing anything unless seedAllowed.
 */
export async function seedMemberInTx(
  tx: Tx,
  actor: Actor,
  input: SeedMemberInput,
  env: Env = process.env,
  lockPath: string = GHOST_LOCK_PATH,
): Promise<{ personId: string; entry: AuditEntry }> {
  if (!seedAllowed(input?.discordId, env, lockPath)) throw new SeedNotAllowed();
  if (actor.kind !== "person") throw new SeedNotAllowed();
  const by = actor.person.id;
  const { plan, guildId } = input;
  const now = Date.now();
  const ago = (days: number) => new Date(now - days * DAY);

  // E4's order: the guild row, then the person, then the membership row.
  const guild = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Guild" WHERE "id" = ${guildId}::uuid FOR NO KEY UPDATE`;
  if (guild.length === 0) throw new Error("No such guild.");
  if (await tx.person.findUnique({ where: { discordId: input.discordId } })) throw new AlreadySeeded();
  const person = await tx.person.create({
    data: { discordId: input.discordId, displayName: plan.displayName, isTest: isGhostId(input.discordId) },
  });
  await lockPersonCharacters(tx, person.id);

  const characterIds: string[] = [];
  for (const c of plan.characters) {
    const ready = prepareCharacter({ firstName: c.firstName, lastName: c.lastName, wowClass: c.wowClass, main: c.main, off: c.off });
    const made = await tx.character.create({
      data: { personId: person.id, firstName: ready.firstName, lastName: ready.lastName, nameKey: ready.nameKey, class: ready.wowClass, specs: { create: ready.specs } },
    });
    characterIds.push(made.id);
  }

  if (plan.status === "PENDING") {
    // They ask for themselves next, through requestToJoin.
    return { personId: person.id, entry: { action: "seed.person", guildId, subjectIds: [person.id], targetIds: [person.id], change: { key: plan.key } } };
  }

  const requestedAt = ago(plan.askedDaysAgo);
  const decidedAt = ago(plan.decidedDaysAgo ?? plan.askedDaysAgo - 1);
  await tx.guildMember.create({
    data: {
      guildId,
      personId: person.id,
      status: plan.status,
      commitment: plan.commitment,
      joinNote: plan.note ?? null,
      requestedAt,
      decidedAt,
      decidedById: plan.status === "WITHDRAWN" ? null : by,
      ...(plan.status === "DECLINED" ? { mayAskAgainAt: new Date(decidedAt.getTime() + COOLDOWN_DAYS * DAY) } : {}),
    },
  });
  if (plan.status === "APPROVED") await claimNamesInGuild(tx, person.id, guildId);

  const placed: { teamId: string; placeId: string; type: string; placedDaysAgo: number; endedDaysAgo?: number }[] = [];
  const texts: { kind: string; text: string }[] = [];
  for (const p of plan.places) {
    const teamId = input.teams[p.team];
    const placedAt = ago(p.placedDaysAgo);
    const place = await placeInTx(
      tx,
      by,
      { teamId, personId: person.id, type: p.type, characterIds: p.characters.map((i) => characterIds[i]), mainId: characterIds[p.main] },
      placedAt,
    );
    await tx.teamMember.update({ where: { id: place.id }, data: { addedAt: placedAt, ...(p.noReviewDate ? { reviewBy: null } : {}) } });
    await tx.rosterCharacter.updateMany({ where: { teamMemberId: place.id }, data: { addedAt: placedAt } });
    if (p.ended) {
      const endedAt = ago(p.ended.daysAgo);
      await tx.rosterCharacter.updateMany({ where: { teamMemberId: place.id }, data: { endedAt } });
      await tx.teamMember.update({ where: { id: place.id }, data: { endedAt, endedById: by, endReason: "REMOVED_FROM_TEAM" } });
      texts.push({ kind: "reason", text: p.ended.reason });
    }
    placed.push({ teamId, placeId: place.id, type: p.type, placedDaysAgo: p.placedDaysAgo, ...(p.ended ? { endedDaysAgo: p.ended.daysAgo } : {}) });
  }

  return {
    personId: person.id,
    entry: {
      action: "seed.member",
      guildId,
      subjectIds: [person.id],
      targetIds: [person.id, ...placed.map((p) => p.placeId)],
      change: {
        key: plan.key,
        status: plan.status,
        askedDaysAgo: plan.askedDaysAgo,
        decidedDaysAgo: plan.decidedDaysAgo ?? plan.askedDaysAgo - 1,
        places: placed.map(({ teamId, type, placedDaysAgo, endedDaysAgo }) => ({ teamId, type, placedDaysAgo, ...(endedDaysAgo !== undefined ? { endedDaysAgo } : {}) })),
      },
      ...(texts.length ? { texts } : {}),
    },
  };
}

const running = new Set<string>();

/**
 * Fills the guild with SEED_PLAN: its two teams (made if missing, marked
 * `change.seed`), then every planned person whose key has nobody yet, then
 * the pending ones' requests, in plan order. Officers only (ghosts.manage),
 * never an agent; ghosts only where ghosts are allowed. A key that already
 * has a person is left as it is, so a second run adds nothing.
 */
export async function seedGuild(
  directory: MemberDirectory,
  actor: Actor,
  input: { guildId: string; serverId: string; mode?: SeedMode },
  env: Env = process.env,
  lockPath: string = GHOST_LOCK_PATH,
): Promise<SeedResult> {
  const mode = input.mode ?? { kind: "ghosts" };
  if (mode.kind === "ghosts" ? !ghostsAllowed(env, lockPath) : testingRefusal(env) !== undefined) {
    throw mode.kind === "ghosts" ? new GhostsNotAllowed() : new SeedNotAllowed();
  }
  if (actor.kind !== "person") throw new AccessDenied("ghosts.manage", "agent-refused");
  await authorize(directory, actor, "ghosts.manage", { guildId: input.guildId });
  const guild = await prisma.guild.findUniqueOrThrow({ where: { id: input.guildId } });
  if (running.has(guild.id)) throw new SeedRunning(guild.name);
  running.add(guild.id);
  try {
    const discordIdFor = (key: string) => (mode.kind === "ghosts" ? seedGhostId(guild.id, key) : mode.discordIdFor(key));
    const teams = await seedTeams(actor, guild.id);
    let added = 0;
    const pendingPeople: { plan: SeedPerson; personId: string }[] = [];
    for (const plan of SEED_PLAN) {
      try {
        const { personId } = await withAudit(
          actor,
          (r: { entry: AuditEntry }) => r.entry,
          (tx) => seedMemberInTx(tx, actor, { guildId: guild.id, discordId: discordIdFor(plan.key), plan, teams }, env, lockPath),
        );
        added++;
        if (plan.status === "PENDING") pendingPeople.push({ plan, personId });
      } catch (err) {
        if (!(err instanceof AlreadySeeded) && !isUniqueClash(err)) throw err;
      }
    }
    // The pending ones ask for themselves, as anyone would, in plan order.
    const asking = mode.kind === "ghosts" ? withGhosts(directory, env) : directory;
    for (const { plan, personId } of pendingPeople) {
      const person = await prisma.person.findUniqueOrThrow({ where: { id: personId } });
      await requestToJoin(asking, { kind: "person", person }, {
        guildId: guild.id,
        fromServerId: input.serverId,
        commitment: plan.commitment,
        ...(plan.note ? { note: plan.note } : {}),
      });
    }
    if (added === 0) return { already: true, guildName: guild.name };
    return { already: false, guildName: guild.name, added, ...(await seedCounts(guild.id, teams, SEED_PLAN.map((p) => discordIdFor(p.key)))) };
  } finally {
    running.delete(guild.id);
  }
}

/** Two processes racing on the same key: the loser skips, like AlreadySeeded. */
function isUniqueClash(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code: string }).code === "P2002";
}

/** The seed's teams, made where the guild has no live team of that name (ignoring capitals), audited with change.seed. */
async function seedTeams(actor: Actor, guildId: string): Promise<Record<SeedTeam, string>> {
  const ids = {} as Record<SeedTeam, string>;
  for (const name of SEED_TEAMS) {
    const nameKey = guildNameKey(name);
    const live = await prisma.team.findFirst({ where: { guildId, nameKey, removedAt: null } });
    if (live) {
      ids[name] = live.id;
      continue;
    }
    const team = await withAudit(
      actor,
      (t: { id: string }) => ({ action: "team.create", guildId, teamId: t.id, targetIds: [t.id], change: { seed: true }, texts: [{ kind: "teamName", text: name }] }),
      (tx) => tx.team.create({ data: { guildId, name, nameKey } }),
    );
    ids[name] = team.id;
  }
  return ids;
}

async function seedCounts(guildId: string, teams: Record<SeedTeam, string>, discordIds: string[]) {
  const people = { discordId: { in: discordIds }, forgottenAt: null };
  const onTeam = (teamId: string) => prisma.teamMember.count({ where: { teamId, endedAt: null } });
  return {
    mainRaid: await onTeam(teams["Main Raid"]),
    altRaid: await onTeam(teams["Alt Raid"]),
    noTeam: await prisma.guildMember.count({
      where: { guildId, status: "APPROVED", person: { ...people, teamMembers: { none: { endedAt: null, team: { guildId } } } } },
    }),
    pending: await prisma.guildMember.count({ where: { guildId, status: "PENDING", person: people } }),
  };
}

/**
 * For /ghosts remove: the seed's own teams in the guild (their team.create
 * carries change.seed) that only ghosts were ever placed on, ended places
 * included. Teams an officer made, or that ever held a real person, aren't.
 */
export async function seedTeamsToRemove(guildId: string): Promise<string[]> {
  const made = await prisma.auditLog.findMany({ where: { guildId, action: "team.create" }, select: { targetIds: true, change: true } });
  const seeded = made.filter((a) => (a.change as { seed?: boolean } | null)?.seed === true).flatMap((a) => a.targetIds);
  const teams = await prisma.team.findMany({ where: { id: { in: seeded }, guildId, removedAt: null }, select: { id: true } });
  const keep: string[] = [];
  for (const team of teams) {
    const real = await prisma.teamMember.count({ where: { teamId: team.id, person: { isTest: false } } });
    if (real === 0) keep.push(team.id);
  }
  return keep;
}
