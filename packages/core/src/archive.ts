import { prisma } from "./db.js";
import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import { withAudit, type Tx } from "./audit.js";
import { CharacterNameTaken, claimNamesInGuild, lockPersonCharacters } from "./characters.js";
import { clearBroughtInInTx } from "./callOuts.js";
import { actorPersonId, lockGuildShare, pickRestoredMain, StalePlace, TRIAL_REVIEW_DAYS } from "./teams.js";
import type { Prisma, TeamMemberType } from "./generated/prisma/client.js";

// The Archive (/mnt/project-files/rework/archive-reinstate-proposal.md).
// When an officer removes an approved member (teams.ts removeFromGuild), the
// membership becomes ARCHIVED: they're off every team and every coming night,
// but their names stay reserved here, and the places the removal ended keep
// their rows (ended REMOVED_FROM_GUILD at the membership's archivedAt). An officer
// reinstates them from their player page, choosing first which of those places
// come back and as what; nothing chosen there counts until Reinstate, which
// starts new places that carry on from the old ones (continuesId), so the
// nights away count neither way. Someone who left by themselves, or whose
// request was waiting, isn't archived: they ask to join again. An archived
// person may ask too; while that request waits they're not in the Archive,
// and if it's withdrawn, declined or removed they're back in it, names kept
// (archivedAt stays set until they're approved or reinstated). Reinstate is on
// the site only (the owner, 2027-01-01).

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuid = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id : NIL_UUID);
const DAY = 24 * 60 * 60 * 1000;
const PLACE_TYPES: readonly TeamMemberType[] = ["RAIDER", "TRIAL"];
/** At most this many places in one Reinstate (a guild has far fewer teams). */
export const REINSTATE_PLACES_MAX = 50;

/** Why Reinstate can't go ahead, one list for the page and the route. */
export const REINSTATE_REFUSALS = ["not_archived", "stale", "self", "not_in_server", "name_taken", "no_character", "no_free_main", "team_removed", "bad_place"] as const;
export type ReinstateRefusalCode = (typeof REINSTATE_REFUSALS)[number];

export class CannotReinstate extends Error {
  constructor(
    readonly code: ReinstateRefusalCode,
    /** name_taken: the character's full name; team_removed and no_free_main: the team's name. */
    readonly detail?: string,
  ) {
    super(`Can't reinstate: ${code}`);
    this.name = "CannotReinstate";
  }
}

/** A refusal as its code and detail, or null for any other error. */
export function reinstateRefusal(err: unknown): { code: ReinstateRefusalCode; detail?: string } | null {
  if (err instanceof CannotReinstate) return { code: err.code, ...(err.detail !== undefined ? { detail: err.detail } : {}) };
  if (err instanceof StalePlace) return { code: "stale" };
  return null;
}

export interface ArchivedPlace {
  teamMemberId: string;
  team: { id: string; name: string };
  type: "RAIDER" | "TRIAL";
  reviewBy: Date | null;
  /** The team was removed since: this place can't come back. */
  teamRemoved: boolean;
  /** The roster's live characters, main first. */
  characters: { id: string; firstName: string; lastName: string; isMain: boolean }[];
}

export interface ArchivedMember {
  memberId: string;
  personId: string;
  displayName: string;
  discordId: string;
  /** What the pages call them, as the roster did: a place's main, else their oldest live character. */
  characterName: string | null;
  archivedAt: Date;
  /** The officer who archived them; null once they're forgotten. */
  archivedBy: { displayName: string } | null;
  reason: string | null;
  version: number;
  /** What they were in the guild: their places, A to Z by team. Empty for a Freelancer. */
  places: ArchivedPlace[];
  /** Why Reinstate would be refused as things are now, so the page can say so instead of offering it. */
  block?: { code: ReinstateRefusalCode; detail?: string };
}

type Row = { id: string; guildId: string; personId: string; status: string; archivedAt: Date | null; archivedById: string | null; version: number };

/**
 * Who's in the Archive: archived, or asked again from it and that request
 * ended without an approval (withdrawn, declined or removed). A waiting
 * request isn't: it's on the Requests page.
 */
export const IN_ARCHIVE = { archivedAt: { not: null }, status: { in: ["ARCHIVED", "WITHDRAWN", "DECLINED", "LEFT"] } } satisfies Prisma.GuildMemberWhereInput;

const inArchive = (row: { status: string; archivedAt: Date | null }) => row.archivedAt !== null && IN_ARCHIVE.status.in.includes(row.status as (typeof IN_ARCHIVE.status.in)[number]);

/** The places the archive ended: ended REMOVED_FROM_GUILD at the very moment the membership was archived. */
function archivedPlacesWhere(row: Row) {
  return { personId: row.personId, team: { guildId: row.guildId }, endReason: "REMOVED_FROM_GUILD" as const, endedAt: row.archivedAt ?? new Date(0) };
}

/**
 * The name the guild keeps for a character: its own, or, if it was renamed
 * since the archive, the name its claim here still holds (Security), written
 * as the game does, a capital then lower case.
 */
function keptName(c: { firstName: string; lastName: string; nameKey: string; claims: { nameKey: string }[] }): { firstName: string; lastName: string } {
  const kept = c.claims[0]?.nameKey;
  if (!kept || kept === c.nameKey) return { firstName: c.firstName, lastName: c.lastName };
  const word = (w: string) => {
    const [first = "", ...rest] = [...w];
    return first.toUpperCase() + rest.join("");
  };
  const [first = "", last = ""] = kept.split(" ");
  return { firstName: word(first), lastName: word(last) };
}

async function describe(directory: MemberDirectory, actor: Actor, row: Row): Promise<ArchivedMember> {
  const [person, by, log, places] = await Promise.all([
    prisma.person.findUniqueOrThrow({ where: { id: row.personId }, select: { displayName: true, discordId: true } }),
    row.archivedById ? prisma.person.findUnique({ where: { id: row.archivedById }, select: { displayName: true, forgottenAt: true } }) : null,
    // The removal that archived them: the one closest to archivedAt (a later request's removal may follow within seconds).
    prisma.auditLog
      .findMany({
        where: { action: "member.remove", guildId: row.guildId, subjectIds: { has: row.personId }, ...(row.archivedAt ? { at: { gte: new Date(row.archivedAt.getTime() - 60_000), lte: new Date(row.archivedAt.getTime() + 60_000) } } : {}) },
        orderBy: { at: "desc" },
        take: 10,
        select: { at: true, texts: { where: { kind: "reason" }, select: { text: true } } },
      })
      .then((logs) => {
        const at = row.archivedAt?.getTime() ?? 0;
        return logs.reduce<(typeof logs)[number] | null>((best, l) => (!best || Math.abs(l.at.getTime() - at) < Math.abs(best.at.getTime() - at) ? l : best), null);
      }),
    prisma.teamMember.findMany({
      where: archivedPlacesWhere(row),
      include: {
        team: { select: { id: true, name: true, removedAt: true } },
        characters: {
          where: { endedAt: row.archivedAt ?? new Date(0), character: { removedAt: null } },
          include: { character: { include: { claims: { where: { guildId: row.guildId }, select: { nameKey: true } } } } },
          orderBy: [{ addedAt: "asc" }, { id: "asc" }] },
      },
    }),
  ]);
  const archivedPlaces = places
    .filter((p) => p.type === "RAIDER" || p.type === "TRIAL")
    .map((p) => ({
      teamMemberId: p.id,
      team: { id: p.team.id, name: p.team.name },
      type: p.type as "RAIDER" | "TRIAL",
      reviewBy: p.reviewBy,
      teamRemoved: p.team.removedAt !== null,
      characters: [...p.characters]
        .sort((a, b) => Number(b.isMain) - Number(a.isMain))
        .map((r) => ({ id: r.character.id, ...keptName(r.character), isMain: r.isMain })),
    }))
    .sort((a, b) => a.team.name.localeCompare(b.team.name, "en", { sensitivity: "base" }));
  const block = await blockFor(directory, actor, row);
  const main = archivedPlaces.flatMap((p) => p.characters).find((c) => c.isMain)
    // Only a character with its name kept here: one made since the archive isn't the guild's to see (Security).
    ?? (await prisma.character
      .findFirst({
        where: { personId: row.personId, removedAt: null, claims: { some: { guildId: row.guildId } } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { firstName: true, lastName: true, nameKey: true, claims: { where: { guildId: row.guildId }, select: { nameKey: true } } },
      })
      .then((c) => (c ? keptName(c) : null)));
  return {
    memberId: row.id,
    personId: row.personId,
    displayName: person.displayName,
    discordId: person.discordId,
    characterName: main ? `${main.firstName} ${main.lastName}` : null,
    archivedAt: row.archivedAt ?? new Date(0),
    archivedBy: by && !by.forgottenAt ? { displayName: by.displayName } : null,
    reason: log?.texts[0]?.text ?? null,
    version: row.version,
    places: archivedPlaces,
    ...(block ? { block } : {}),
  };
}

/** Why Reinstate would refuse right now, checked as reinstateMember checks, or undefined. */
async function blockFor(directory: MemberDirectory, actor: Actor, row: Row): Promise<{ code: ReinstateRefusalCode; detail?: string } | undefined> {
  if (actorPersonId(actor) === row.personId) return { code: "self" };
  if (!(await inServer(directory, row.guildId, row.personId))) return { code: "not_in_server" };
  const live = await prisma.character.findMany({ where: { personId: row.personId, removedAt: null }, select: { id: true, firstName: true, lastName: true, nameKey: true } });
  if (live.length === 0) return { code: "no_character" };
  const taken = await prisma.characterNameClaim.findMany({
    where: { guildId: row.guildId, nameKey: { in: live.map((c) => c.nameKey) }, characterId: { notIn: live.map((c) => c.id) } },
    select: { nameKey: true },
  });
  const clash = live.find((c) => taken.some((t) => t.nameKey === c.nameKey));
  return clash ? { code: "name_taken", detail: `${clash.firstName} ${clash.lastName}` } : undefined;
}

/** Whether they're still in the guild's Discord server, as Approve checks (someone who left or was banned can't come back this way). */
async function inServer(directory: MemberDirectory, guildId: string, personId: string): Promise<boolean> {
  const [guild, person] = await Promise.all([
    prisma.guild.findUniqueOrThrow({ where: { id: guildId }, select: { serverId: true } }),
    prisma.person.findUniqueOrThrow({ where: { id: personId }, select: { discordId: true } }),
  ]);
  return directory.isMember(guild.serverId, person.discordId);
}

/** The guild's Archive, newest first (member.reinstate). Forgotten people are never listed. */
export async function listArchived(directory: MemberDirectory, actor: Actor, guildIdRaw: unknown): Promise<ArchivedMember[]> {
  const guildId = asUuid(guildIdRaw);
  await authorize(directory, actor, "member.reinstate", { guildId });
  const rows = await prisma.guildMember.findMany({
    where: { guildId, ...IN_ARCHIVE, person: { forgottenAt: null } },
    orderBy: [{ archivedAt: "desc" }, { id: "asc" }],
  });
  return Promise.all(rows.map((r) => describe(directory, actor, r)));
}

export class NotArchived extends Error {
  constructor() {
    super("They aren't in the Archive.");
    this.name = "NotArchived";
  }
}

/** One archived membership, for their player page (member.reinstate); NotArchived for anything else. */
export async function archivedMember(directory: MemberDirectory, actor: Actor, memberIdRaw: unknown): Promise<ArchivedMember & { guild: { id: string; name: string; timezone: string } }> {
  const memberId = asUuid(memberIdRaw);
  const row = await prisma.guildMember.findUnique({ where: { id: memberId }, include: { person: { select: { forgottenAt: true } }, guild: { select: { id: true, name: true, timezone: true } } } });
  await authorize(directory, actor, "member.reinstate", { guildId: row?.guildId ?? NIL_UUID, memberId });
  if (!row || !inArchive(row) || row.person.forgottenAt) throw new NotArchived();
  return { ...(await describe(directory, actor, row)), guild: row.guild };
}

/** Whether a membership is archived (for the player page's route to choose its view). */
export async function isArchived(memberIdRaw: unknown): Promise<boolean> {
  const row = await prisma.guildMember.findUnique({ where: { id: asUuid(memberIdRaw) }, select: { status: true, archivedAt: true, person: { select: { forgottenAt: true } } } });
  return !!row && inArchive(row) && row.person.forgottenAt === null;
}

export interface ReinstateInput {
  memberId: unknown;
  /** The membership's version the page showed. */
  version: unknown;
  /** The places to bring back, each as Raider or Trial; none means back in the guild on no team (a Freelancer). */
  places: unknown;
}

function cleanPlaces(raw: unknown): { teamMemberId: string; type: "RAIDER" | "TRIAL" }[] {
  if (!Array.isArray(raw) || raw.length > REINSTATE_PLACES_MAX) throw new CannotReinstate("bad_place");
  const seen = new Set<string>();
  const out: { teamMemberId: string; type: "RAIDER" | "TRIAL" }[] = [];
  for (const p of raw) {
    if (typeof p !== "object" || p === null) throw new CannotReinstate("bad_place");
    const { teamMemberId, type } = p as Record<string, unknown>;
    if (typeof teamMemberId !== "string" || !UUID.test(teamMemberId) || !PLACE_TYPES.includes(type as TeamMemberType)) throw new CannotReinstate("bad_place");
    if (seen.has(teamMemberId)) throw new CannotReinstate("bad_place");
    seen.add(teamMemberId);
    out.push({ teamMemberId, type: type as "RAIDER" | "TRIAL" });
  }
  return out;
}

/**
 * Brings an archived member back (member.reinstate): approved again, with the
 * chosen places the archive ended reopened, each as the type chosen (a new
 * Trial gets a fresh review date; a Trial kept as one keeps theirs), with
 * their roster characters that are still live. Sign-ups the archive ended
 * stay ended. Refused for themselves, a stale version, a name someone else
 * took since, no live character, or a chosen place whose team was removed.
 * Locks: guild row FOR SHARE, the teams sorted FOR SHARE, the person, then
 * the rows. They're told (a PersonNotice).
 */
export async function reinstateMember(directory: MemberDirectory, actor: Actor, input: ReinstateInput): Promise<{ places: number }> {
  const memberId = asUuid(input.memberId);
  const first = await prisma.guildMember.findUnique({ where: { id: memberId } });
  await authorize(directory, actor, "member.reinstate", { guildId: first?.guildId ?? NIL_UUID, memberId });
  if (!first || !inArchive(first)) throw new CannotReinstate("not_archived");
  if (typeof input.version !== "number" || !Number.isInteger(input.version)) throw new CannotReinstate("bad_place");
  const version = input.version;
  const chosen = cleanPlaces(input.places);
  const by = actorPersonId(actor);
  if (by === first.personId) throw new CannotReinstate("self");
  if (!(await inServer(directory, first.guildId, first.personId))) throw new CannotReinstate("not_in_server");
  const { guildId, personId } = first;
  const rows = await prisma.teamMember.findMany({ where: { id: { in: chosen.map((c) => c.teamMemberId) } }, select: { id: true, teamId: true } });
  const teamIds = [...new Set(rows.map((r) => r.teamId))].sort();

  return withAudit(
    actor,
    (r: { places: number; changedType: number }) => ({
      action: "member.reinstate",
      guildId,
      subjectIds: [personId],
      targetIds: [memberId],
      change: { places: r.places, changedType: r.changedType },
      notify: [{ personId }],
    }),
    async (tx) => {
      await lockGuildShare(tx, guildId);
      for (const t of teamIds) await tx.$queryRaw`SELECT "id" FROM "Team" WHERE "id" = ${t}::uuid FOR SHARE`;
      await lockPersonCharacters(tx, personId);
      const member = await tx.guildMember.findUniqueOrThrow({ where: { id: memberId }, include: { person: { select: { forgottenAt: true } } } });
      if (!inArchive(member) || member.person.forgottenAt) throw new CannotReinstate("not_archived");
      if (member.version !== version) throw new StalePlace();
      const live = await tx.character.count({ where: { personId, removedAt: null } });
      if (live === 0) throw new CannotReinstate("no_character");

      const now = new Date();
      // Every chosen place must be one this archive ended, on a team that's still there.
      const places = await tx.teamMember.findMany({ where: { id: { in: chosen.map((c) => c.teamMemberId) }, ...archivedPlacesWhere(member) }, include: { team: true } });
      if (places.length !== chosen.length) throw new CannotReinstate("bad_place");
      const gone = places.find((p) => p.team.removedAt !== null);
      if (gone) throw new CannotReinstate("team_removed", gone.team.name);

      // Back as approved. A request they made from the Archive and that ended is done with: the row no longer waits on anyone,
      // a decline they never heard isn't told as an approval, and its officers' post keeps what it said (it's forgotten, so never redrawn).
      await tx.guildMember.update({
        where: { id: memberId },
        data: {
          status: "APPROVED",
          leftAt: null,
          removedById: null,
          archivedAt: null,
          archivedById: null,
          mayAskAgainAt: null,
          outcomeUnseen: false,
          requestChannelId: null,
          requestMessageId: null,
          version: { increment: 1 },
        },
      });
      // Names were kept while archived; this claims any made since, and names a clash
      // (only possible for someone removed before the Archive existed).
      try {
        await claimNamesInGuild(tx, personId, guildId);
      } catch (err) {
        if (!(err instanceof CharacterNameTaken)) throw err;
        const c = await tx.character.findUniqueOrThrow({ where: { id: err.characterId }, select: { firstName: true, lastName: true } });
        throw new CannotReinstate("name_taken", `${c.firstName} ${c.lastName}`);
      }

      let changedType = 0;
      let restored = 0;
      for (const place of [...places].sort((a, b) => a.teamId.localeCompare(b.teamId))) {
        const type = chosen.find((c) => c.teamMemberId === place.id)!.type;
        // Someone archived has no place here, as only approved members are placed; the check costs nothing.
        const again = await tx.teamMember.findFirst({ where: { teamId: place.teamId, personId, endedAt: null } });
        if (again) throw new CannotReinstate("bad_place");
        const rosterRows = await tx.rosterCharacter.findMany({
          where: { teamMemberId: place.id, endedAt: member.archivedAt, character: { removedAt: null } },
          orderBy: [{ addedAt: "asc" }, { id: "asc" }],
        });
        const { mainRow, newCharacter } = await pickRestoredMain(tx, guildId, personId, rosterRows);
        // Every live character of theirs is already the main on another place chosen here: say so, never skip it.
        if (!mainRow && !newCharacter) throw new CannotReinstate("no_free_main", place.team.name);
        if (type !== place.type) changedType++;
        const reviewBy = type === "RAIDER" ? null : place.type === "TRIAL" ? place.reviewBy : new Date(now.getTime() + TRIAL_REVIEW_DAYS * DAY);
        // A new place carrying on from the old one, which stays ended where the
        // archive ended it: the nights away count neither as there nor missed,
        // and the attendance card reads both (nightMarks.ts).
        const fresh = await tx.teamMember.create({
          data: { teamId: place.teamId, personId, type, nameOnTeam: place.nameOnTeam, addedById: by, addedAt: now, reviewBy, continuesId: place.id },
        });
        // The main first, so the one-main indexes never see two.
        const mainId = mainRow?.characterId ?? newCharacter!.id;
        const alts = rosterRows.filter((r) => r !== mainRow).map((r) => r.characterId);
        for (const characterId of [mainId, ...alts]) {
          await tx.rosterCharacter.create({ data: { teamMemberId: fresh.id, teamId: place.teamId, guildId, personId, characterId, isMain: characterId === mainId, addedAt: now } });
        }
        restored++;
      }
      if (restored > 0) await clearBroughtInInTx(tx as Tx, guildId, personId, now);
      return { places: restored, changedType };
    },
  ).then((r) => ({ places: r.places }));
}
