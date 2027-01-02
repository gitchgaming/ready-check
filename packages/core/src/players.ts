import { prisma } from "./db.js";
import { authorize, checkAccess, mappedLevels, type Actor, type MemberDirectory } from "./accessControl.js";
import { cleanParagraph } from "./guilds.js";
import { audited, NothingToChange } from "./teams.js";
import { comingNightsFor, type PageNight } from "./schedulePage.js";
import { attendanceCard, signUpCard, type AttendanceCard, type SignUpCard } from "./nightMarks.js";
import type { SpecRole, TeamMemberType, WowClass } from "./generated/prisma/client.js";

// The site's player page (officers: roster.manage): one place on a team, or
// a Freelancer by their membership, with its type and review date, coming nights, roster main with Main spec and
// Off-spec, joined date, and the guild's officer note on that character.
// Everything here is officers-only, so the route never answers anyone else.

export const OFFICER_NOTE_MAX = 1000;
export const PLAYER_NIGHTS = 8;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuid = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id : "00000000-0000-0000-0000-000000000000");

export class PlayerNotFound extends Error {
  constructor() {
    super("That place isn't there any more.");
    this.name = "PlayerNotFound";
  }
}

export class InvalidNote extends Error {
  constructor() {
    super("An officer note is up to 1000 characters, without control characters.");
    this.name = "InvalidNote";
  }
}

export interface PlayerPage {
  /** Their place on the team; null for a Freelancer. */
  teamMemberId: string | null;
  /** Their membership of the guild; null only for someone with a place and no membership. */
  memberId: string | null;
  version: number;
  type: TeamMemberType;
  /** A Guild Leader or Officer by the guild's mapped roles: their badge replaces Raider's. */
  lead: "GUILD_LEADER" | "OFFICER" | null;
  ended: boolean;
  addedAt: Date;
  reviewBy: Date | null;
  team: { id: string; name: string } | null;
  guild: { id: string; name: string; timezone: string; serverId: string };
  personId: string;
  discordId: string;
  displayName: string;
  /** When their membership was approved. */
  joinedAt: Date | null;
  character: { id: string; firstName: string; lastName: string; class: WowClass; main: { spec: string; role: SpecRole } | null; off: { spec: string; role: SpecRole } | null } | null;
  note: { text: string; updatedAt: Date } | null;
  nights: PageNight[];
  can: { manage: boolean; note: boolean; attendance: boolean };
  /** Officers only (attendance.manage): the last four lockout weeks and since joining. */
  attendance?: AttendanceCard;
  /** Officers only: what they signed up for over the same four weeks, with their no-shows. Never attendance. */
  signUps?: SignUpCard;
}

/** Who the page is about: a place on a team, or a Freelancer's membership of the guild. */
/** A membership may name a team (the Lineup page's): their place on it comes first. */
export type PlayerRef = { teamMemberId: unknown } | { memberId: unknown; teamId?: unknown };

export interface Found {
  guildId: string;
  personId: string;
  /** What the access check names, so another guild's officer is refused. */
  target: { guildId: string; teamMemberId?: string; memberId?: string };
  placeId: string | null;
}

/** The record named: a place, or a membership, which means their place on a team while they have one. */
export async function find(ref: PlayerRef): Promise<Found> {
  if ("memberId" in ref) {
    const memberId = asUuid(ref.memberId);
    const member = await prisma.guildMember.findUnique({ where: { id: memberId }, select: { guildId: true, personId: true, status: true } });
    if (member?.status !== "APPROVED") throw new PlayerNotFound();
    const live = { personId: member.personId, endedAt: null, team: { guildId: member.guildId, removedAt: null } };
    const teamId = typeof ref.teamId === "string" && UUID.test(ref.teamId) ? ref.teamId : null;
    const place =
      (teamId && (await prisma.teamMember.findFirst({ where: { ...live, teamId }, select: { id: true } }))) ||
      (await prisma.teamMember.findFirst({ where: live, orderBy: [{ addedAt: "asc" }, { id: "asc" }], select: { id: true } }));
    return { guildId: member.guildId, personId: member.personId, target: { guildId: member.guildId, memberId }, placeId: place?.id ?? null };
  }
  const id = asUuid(ref.teamMemberId);
  const place = await prisma.teamMember.findUnique({ where: { id }, select: { personId: true, team: { select: { guildId: true } } } });
  if (!place) throw new PlayerNotFound();
  return { guildId: place.team.guildId, personId: place.personId, target: { guildId: place.team.guildId, teamMemberId: id }, placeId: id };
}

/** Whose character the page shows: a place's roster main, or a Freelancer's oldest live character claimed in this guild. */
export async function characterOf({ placeId, personId, guildId }: Found) {
  if (placeId) {
    const main = await prisma.rosterCharacter.findFirst({ where: { teamMemberId: placeId, endedAt: null, isMain: true }, include: { character: { include: { specs: true } } } });
    return main?.character ?? null;
  }
  return prisma.character.findFirst({ where: { personId, removedAt: null, claims: { some: { guildId } } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { specs: true } });
}

/** For the note routes' access check: the guild and character a note would go on, or undefined with none. */
export async function notedCharacter(ref: PlayerRef): Promise<{ guildId: string; characterId: string } | undefined> {
  try {
    const found = await find(ref);
    const character = await characterOf(found);
    return character ? { guildId: found.guildId, characterId: character.id } : undefined;
  } catch (err) {
    if (err instanceof PlayerNotFound) return undefined;
    throw err;
  }
}

export async function playerPage(directory: MemberDirectory, actor: Actor, ref: PlayerRef): Promise<PlayerPage> {
  const found = await find(ref);
  const { guildId, personId, placeId } = found;
  await authorize(directory, actor, "roster.manage", found.target);
  const [guild, person, member, place, character] = await Promise.all([
    prisma.guild.findUniqueOrThrow({ where: { id: guildId } }),
    prisma.person.findUniqueOrThrow({ where: { id: personId }, select: { id: true, discordId: true, displayName: true, forgottenAt: true } }),
    prisma.guildMember.findUnique({ where: { guildId_personId: { guildId, personId } }, select: { id: true, version: true, decidedAt: true, requestedAt: true, status: true } }),
    placeId ? prisma.teamMember.findUniqueOrThrow({ where: { id: placeId }, include: { team: { select: { id: true, name: true, removedAt: true } } } }) : null,
    characterOf(found),
  ]);
  if (place?.team.removedAt || person.forgottenAt || (!place && !member)) throw new PlayerNotFound();
  const [note, canNote, canAttendance] = await Promise.all([
    character ? prisma.guildCharacterNote.findUnique({ where: { guildId_characterId: { guildId, characterId: character.id } } }) : null,
    character ? checkAccess(directory, actor, "note.view", { guildId, characterId: character.id }) : false,
    checkAccess(directory, actor, "attendance.manage", { guildId }),
  ]);
  // A Freelancer's coming nights are every team's, soonest first.
  const teamIds = place ? (place.endedAt ? [] : [place.team.id]) : (await prisma.team.findMany({ where: { guildId, removedAt: null }, select: { id: true } })).map((t) => t.id);
  const nights = (await Promise.all(teamIds.map((teamId) => comingNightsFor(personId, teamId, guildId, PLAYER_NIGHTS)))).flat();
  nights.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const card = canAttendance && place ? await attendanceCard(place.id) : null;
  const signUps = canAttendance ? await signUpCard(guild, personId) : null;
  const spec = (slot: "MAIN" | "OFF") => {
    const s = character?.specs.find((x) => x.slot === slot);
    return s ? { spec: s.spec, role: s.role } : null;
  };
  return {
    teamMemberId: place?.id ?? null,
    memberId: member?.id ?? null,
    version: place?.version ?? member!.version,
    type: place?.type ?? "FREE_LANCER",
    lead: (await mappedLevels(directory, guildId))(person.discordId),
    ended: place !== null && place.endedAt !== null,
    addedAt: place?.addedAt ?? member!.decidedAt ?? member!.requestedAt,
    reviewBy: place?.reviewBy ?? null,
    team: place ? { id: place.team.id, name: place.team.name } : null,
    guild: { id: guildId, name: guild.name, timezone: guild.timezone, serverId: guild.serverId },
    personId: person.id,
    discordId: person.discordId,
    displayName: person.displayName,
    joinedAt: member?.status === "APPROVED" ? member.decidedAt : null,
    character: character ? { id: character.id, firstName: character.firstName, lastName: character.lastName, class: character.class, main: spec("MAIN"), off: spec("OFF") } : null,
    note: canNote && note ? { text: note.officerNote, updatedAt: note.updatedAt } : null,
    nights: nights.slice(0, PLAYER_NIGHTS),
    can: { manage: true, note: canNote, attendance: canAttendance },
    ...(card ? { attendance: card } : {}),
    // A Freelancer always has it; a Raider or Trial once they've signed up for something.
    ...(signUps && (!place || signUps.signedUp > 0) ? { signUps } : {}),
  };
}

/** Sets (or, with an empty text, clears) the guild's officer note on a place's roster main, or a Freelancer's character. The words go only in AuditText. */
export async function setOfficerNote(directory: MemberDirectory, actor: Actor, input: PlayerRef & { text: unknown }): Promise<{ text: string | null }> {
  if (typeof input.text !== "string") throw new InvalidNote();
  const text = cleanParagraph(input.text, OFFICER_NOTE_MAX);
  if (text === null) throw new InvalidNote();
  const found = await find(input);
  const { guildId } = found;
  const main = await characterOf(found);
  if (!main) throw new PlayerNotFound();
  await authorize(directory, actor, "note.write", { guildId, characterId: main.id });
  return audited(actor, async (tx) => {
    const key = { guildId_characterId: { guildId, characterId: main.id } };
    const before = await tx.guildCharacterNote.findUnique({ where: key });
    if ((before?.officerNote ?? undefined) === text) throw new NothingToChange({ text: text ?? null });
    if (text === undefined) await tx.guildCharacterNote.delete({ where: key });
    else await tx.guildCharacterNote.upsert({ where: key, create: { guildId, characterId: main.id, officerNote: text }, update: { officerNote: text } });
    return {
      result: { text: text ?? null },
      entry: {
        action: text === undefined ? "note.clear" : "note.write",
        guildId,
        targetIds: [main.id, found.placeId ?? found.target.memberId!],
        hiddenFields: ["officerNote"],
        ...(text === undefined ? {} : { texts: [{ kind: "officerNote", text, hidden: true }] }),
      },
    };
  });
}
