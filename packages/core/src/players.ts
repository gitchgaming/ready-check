import { prisma } from "./db.js";
import { authorize, checkAccess, mappedLevels, type Actor, type MemberDirectory } from "./accessControl.js";
import { cleanParagraph } from "./guilds.js";
import { audited, NothingToChange } from "./teams.js";
import { comingNightsFor, type PageNight } from "./schedulePage.js";
import { attendanceCard, type AttendanceCard } from "./nightMarks.js";
import type { SpecRole, TeamMemberType, WowClass } from "./generated/prisma/client.js";

// The site's player page (officers: roster.manage): one place on a team, with
// its type and review date, coming nights, roster main with Main spec and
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
  teamMemberId: string;
  version: number;
  type: TeamMemberType;
  /** A Guild Leader or Officer by the guild's mapped roles: their badge replaces Raider's. */
  lead: "GUILD_LEADER" | "OFFICER" | null;
  ended: boolean;
  addedAt: Date;
  reviewBy: Date | null;
  team: { id: string; name: string };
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
}

async function placeOf(id: string) {
  const place = await prisma.teamMember.findUnique({ where: { id }, select: { teamId: true, team: { select: { guildId: true } } } });
  if (!place) throw new PlayerNotFound();
  return { teamId: place.teamId, guildId: place.team.guildId };
}

export async function playerPage(directory: MemberDirectory, actor: Actor, teamMemberIdRaw: unknown): Promise<PlayerPage> {
  const id = asUuid(teamMemberIdRaw);
  const { teamId, guildId } = await placeOf(id);
  await authorize(directory, actor, "roster.manage", { teamId, teamMemberId: id });
  const place = await prisma.teamMember.findUniqueOrThrow({
    where: { id },
    include: {
      team: { include: { guild: true } },
      person: { select: { id: true, discordId: true, displayName: true, forgottenAt: true } },
      characters: { where: { endedAt: null, isMain: true }, include: { character: { include: { specs: true } } } },
    },
  });
  if (place.team.removedAt || place.person.forgottenAt) throw new PlayerNotFound();
  const main = place.characters[0]?.character ?? null;
  const [member, note, nights, canNote, canAttendance] = await Promise.all([
    prisma.guildMember.findUnique({ where: { guildId_personId: { guildId, personId: place.personId } }, select: { decidedAt: true, status: true } }),
    main ? prisma.guildCharacterNote.findUnique({ where: { guildId_characterId: { guildId, characterId: main.id } } }) : null,
    place.endedAt ? [] : comingNightsFor(place.personId, teamId, guildId, PLAYER_NIGHTS),
    main ? checkAccess(directory, actor, "note.view", { guildId, characterId: main.id }) : false,
    checkAccess(directory, actor, "attendance.manage", { teamId }),
  ]);
  const card = canAttendance ? await attendanceCard(place.id) : null;
  const spec = (slot: "MAIN" | "OFF") => {
    const s = main?.specs.find((x) => x.slot === slot);
    return s ? { spec: s.spec, role: s.role } : null;
  };
  return {
    teamMemberId: place.id,
    version: place.version,
    type: place.type,
    lead: (await mappedLevels(directory, guildId))(place.person.discordId),
    ended: place.endedAt !== null,
    addedAt: place.addedAt,
    reviewBy: place.reviewBy,
    team: { id: place.team.id, name: place.team.name },
    guild: { id: guildId, name: place.team.guild.name, timezone: place.team.guild.timezone, serverId: place.team.guild.serverId },
    personId: place.person.id,
    discordId: place.person.discordId,
    displayName: place.person.displayName,
    joinedAt: member?.status === "APPROVED" ? member.decidedAt : null,
    character: main ? { id: main.id, firstName: main.firstName, lastName: main.lastName, class: main.class, main: spec("MAIN"), off: spec("OFF") } : null,
    note: canNote && note ? { text: note.officerNote, updatedAt: note.updatedAt } : null,
    nights,
    can: { manage: true, note: canNote, attendance: canAttendance },
    ...(card ? { attendance: card } : {}),
  };
}

/** Sets (or, with an empty text, clears) the guild's officer note on a place's roster main. The words go only in AuditText. */
export async function setOfficerNote(directory: MemberDirectory, actor: Actor, input: { teamMemberId: unknown; text: unknown }): Promise<{ text: string | null }> {
  const id = asUuid(input.teamMemberId);
  if (typeof input.text !== "string") throw new InvalidNote();
  const text = cleanParagraph(input.text, OFFICER_NOTE_MAX);
  if (text === null) throw new InvalidNote();
  const { guildId } = await placeOf(id);
  const main = await prisma.rosterCharacter.findFirst({ where: { teamMemberId: id, endedAt: null, isMain: true }, select: { characterId: true } });
  if (!main) throw new PlayerNotFound();
  await authorize(directory, actor, "note.write", { guildId, characterId: main.characterId });
  return audited(actor, async (tx) => {
    const key = { guildId_characterId: { guildId, characterId: main.characterId } };
    const before = await tx.guildCharacterNote.findUnique({ where: key });
    if ((before?.officerNote ?? undefined) === text) throw new NothingToChange({ text: text ?? null });
    if (text === undefined) await tx.guildCharacterNote.delete({ where: key });
    else await tx.guildCharacterNote.upsert({ where: key, create: { guildId, characterId: main.characterId, officerNote: text }, update: { officerNote: text } });
    return {
      result: { text: text ?? null },
      entry: {
        action: text === undefined ? "note.clear" : "note.write",
        guildId,
        targetIds: [main.characterId, id],
        hiddenFields: ["officerNote"],
        ...(text === undefined ? {} : { texts: [{ kind: "officerNote", text, hidden: true }] }),
      },
    };
  });
}
