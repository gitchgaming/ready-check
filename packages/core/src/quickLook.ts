import { prisma } from "./db.js";
import { authorize, checkAccess, mappedLevels, type Actor, type MemberDirectory } from "./accessControl.js";
import { comingNightsFor, type PageNight } from "./schedulePage.js";
import { attendanceCard, signUpCard, type AttendanceCard, type SignUpCard } from "./nightMarks.js";
import { characterOf, find, PlayerNotFound, PLAYER_NIGHTS, type PlayerRef } from "./players.js";
import { lockoutSaves } from "./raidSaves.js";
import { weekStartOf } from "./raidNights.js";
import { bossTotal } from "./raidInstances.js";
import type { PlaceEndReason, SpecRole, TeamMemberType, WowClass } from "./generated/prisma/client.js";

// The Roster's quick look (UX's drawer build spec, the owner 2027-01-02): one
// person at a glance, for whoever may see the Roster (roster.view). Attendance
// is the guild's to see (the owner, 2027-01-02): showed-up and the
// night-by-night record, no-shows and excused included. Officers only
// (roster.manage, note.view): the officer note, a Trial's review date and the
// place history. Saves come from published lineups only for anyone who isn't
// an officer, so a draft never shows through.

export interface QuickLookSave {
  raidId: string;
  /** "Hyjal Summit 2", with another team's name where it's theirs. */
  name: string;
  instance: string;
  size: number;
  down: number | null;
  bosses: number | null;
  /** The start of the night it last killed a boss on. */
  at: Date | null;
  /** The others saved to it this lockout, by their character, A to Z. */
  with: { memberId: string; placeIds: string[]; firstName: string; lastName: string; class: WowClass }[];
}

export interface QuickLook {
  teamMemberId: string | null;
  memberId: string | null;
  type: TeamMemberType;
  lead: "GUILD_LEADER" | "OFFICER" | null;
  /** On the team (a place) since, or approved in the guild since (a Freelancer). */
  since: Date;
  /** Officers only: a Trial's review date. */
  reviewBy: Date | null;
  team: { id: string; name: string } | null;
  /** `resetWeekday` as Luxon numbers it (1 Monday to 7 Sunday), for grouping nights into lockout weeks. */
  guild: { id: string; name: string; timezone: string; resetWeekday: number };
  /** It's the viewer themselves. */
  me: boolean;
  character: { id: string; firstName: string; lastName: string; class: WowClass; main: { spec: string; role: SpecRole } | null; off: { spec: string; role: SpecRole } | null } | null;
  /** Their other characters on the team. */
  alts: { id: string; firstName: string; lastName: string; class: WowClass }[];
  /** Officers only. */
  note: { text: string; updatedAt: Date } | null;
  nights: PageNight[];
  attendance?: AttendanceCard;
  signUps?: SignUpCard;
  saves: QuickLookSave[];
  /** Officers only: their places on this guild's teams, newest first. */
  history?: { team: string; type: TeamMemberType; addedAt: Date; endedAt: Date | null; endReason: PlaceEndReason | null }[];
  can: { manage: boolean; note: boolean };
}

export async function quickLook(directory: MemberDirectory, actor: Actor, ref: PlayerRef, now = new Date()): Promise<QuickLook> {
  const found = await find(ref);
  const { guildId, personId, placeId } = found;
  await authorize(directory, actor, "roster.view", found.target);
  const manage = await checkAccess(directory, actor, "roster.manage", found.target);
  const [guild, person, member, place, character] = await Promise.all([
    prisma.guild.findUniqueOrThrow({ where: { id: guildId } }),
    prisma.person.findUniqueOrThrow({ where: { id: personId }, select: { id: true, discordId: true, forgottenAt: true } }),
    prisma.guildMember.findUnique({ where: { guildId_personId: { guildId, personId } }, select: { id: true, decidedAt: true, requestedAt: true, status: true } }),
    placeId ? prisma.teamMember.findUniqueOrThrow({ where: { id: placeId }, include: { team: { select: { id: true, name: true, removedAt: true } } } }) : null,
    characterOf(found),
  ]);
  // Only approved people on a live place, or approved Freelancers: nobody the Roster wouldn't list.
  if (place?.team.removedAt || place?.endedAt || person.forgottenAt || member?.status !== "APPROVED") throw new PlayerNotFound();
  const canNote = manage && character !== null && (await checkAccess(directory, actor, "note.view", { guildId, characterId: character.id }));
  const teamIds = place ? [place.team.id] : (await prisma.team.findMany({ where: { guildId, removedAt: null }, select: { id: true } })).map((t) => t.id);
  const [note, alts, nightLists, card, signUps, saves, history] = await Promise.all([
    canNote ? prisma.guildCharacterNote.findUnique({ where: { guildId_characterId: { guildId, characterId: character!.id } } }) : null,
    place
      ? prisma.rosterCharacter.findMany({
          where: { teamMemberId: place.id, endedAt: null, isMain: false, character: { removedAt: null } },
          orderBy: [{ addedAt: "asc" }, { id: "asc" }],
          select: { character: { select: { id: true, firstName: true, lastName: true, class: true } } },
        })
      : [],
    Promise.all(teamIds.map((teamId) => comingNightsFor(personId, teamId, guildId, PLAYER_NIGHTS, now))),
    place ? attendanceCard(place.id, now) : null,
    signUpCard(guild, personId),
    savesOf(guildId, guild, personId, !manage, now),
    manage
      ? prisma.teamMember.findMany({
          where: { personId, team: { guildId } },
          orderBy: [{ addedAt: "desc" }, { id: "asc" }],
          select: { type: true, addedAt: true, endedAt: true, endReason: true, team: { select: { name: true } } },
        })
      : null,
  ]);
  const nights = nightLists.flat().sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const spec = (slot: "MAIN" | "OFF") => {
    const s = character?.specs.find((x) => x.slot === slot);
    return s ? { spec: s.spec, role: s.role } : null;
  };
  return {
    teamMemberId: place?.id ?? null,
    memberId: member.id,
    type: place?.type ?? "FREE_LANCER",
    lead: (await mappedLevels(directory, guildId))(person.discordId),
    since: place?.addedAt ?? member.decidedAt ?? member.requestedAt,
    reviewBy: manage ? (place?.reviewBy ?? null) : null,
    team: place ? { id: place.team.id, name: place.team.name } : null,
    guild: { id: guildId, name: guild.name, timezone: guild.timezone, resetWeekday: guild.resetWeekday },
    me: actor.kind === "person" && actor.person.id === personId,
    character: character ? { id: character.id, firstName: character.firstName, lastName: character.lastName, class: character.class, main: spec("MAIN"), off: spec("OFF") } : null,
    alts: alts.map((a) => a.character),
    note: note ? { text: note.officerNote, updatedAt: note.updatedAt } : null,
    nights: nights.slice(0, PLAYER_NIGHTS),
    ...(card ? { attendance: card } : {}),
    ...(signUps && (!place || signUps.signedUp > 0) ? { signUps } : {}),
    saves,
    ...(history ? { history: history.map((h) => ({ team: h.team.name, type: h.type, addedAt: h.addedAt, endedAt: h.endedAt, endReason: h.endReason })) } : {}),
    can: { manage, note: canNote },
  };
}

/** What they're saved to this lockout, with who else is, by character name. */
async function savesOf(guildId: string, clock: Parameters<typeof weekStartOf>[0], personId: string, publishedOnly: boolean, now: Date): Promise<QuickLookSave[]> {
  const all = await lockoutSaves(prisma, guildId, weekStartOf(clock, now), { publishedOnly });
  const mine = all.filter((s) => s.personId === personId);
  if (mine.length === 0) return [];
  const raidIds = [...new Set(mine.map((s) => s.raidId))];
  const others = all.filter((s) => raidIds.includes(s.raidId) && s.personId !== personId);
  const [raids, characters] = await Promise.all([
    prisma.raid.findMany({ where: { id: { in: raidIds } }, select: { id: true, size: true, instance: true, runs: { select: { bossesDown: true, night: { select: { startsAt: true } } } } } }),
    prisma.character.findMany({ where: { id: { in: others.map((o) => o.characterId) } }, select: { id: true, firstName: true, lastName: true, class: true, person: { select: { forgottenAt: true } } } }),
  ]);
  // A name opens that person's quick look, by their membership here (never a person id).
  const members = await prisma.guildMember.findMany({ where: { guildId, status: "APPROVED", personId: { in: others.map((o) => o.personId) } }, select: { id: true, personId: true } });
  const memberOf = new Map(members.map((m) => [m.personId, m.id]));
  // And their live places on this guild's teams, so the Roster can step to them by the card it shows.
  const places = await prisma.teamMember.findMany({ where: { personId: { in: members.map((m) => m.personId) }, endedAt: null, team: { guildId, removedAt: null } }, select: { id: true, personId: true } });
  const nameOf = new Map(characters.filter((c) => !c.person.forgottenAt).map((c) => [c.id, c]));
  const seen = new Set<string>();
  const out: QuickLookSave[] = [];
  for (const s of mine) {
    if (seen.has(s.raidId)) continue;
    seen.add(s.raidId);
    const raid = raids.find((r) => r.id === s.raidId)!;
    const downs = raid.runs.map((r) => r.bossesDown).filter((d): d is number => d !== null);
    const kills = raid.runs.filter((r) => (r.bossesDown ?? 0) > 0).map((r) => r.night.startsAt.getTime());
    out.push({
      raidId: s.raidId,
      name: s.raidName,
      instance: raid.instance,
      size: raid.size,
      down: downs.length ? Math.max(...downs) : null,
      bosses: bossTotal(raid.instance),
      at: kills.length ? new Date(Math.max(...kills)) : null,
      with: others
        .filter((o) => o.raidId === s.raidId && nameOf.has(o.characterId) && memberOf.has(o.personId))
        .map((o) => {
          const c = nameOf.get(o.characterId)!;
          return { memberId: memberOf.get(o.personId)!, placeIds: places.filter((p) => p.personId === o.personId).map((p) => p.id), firstName: c.firstName, lastName: c.lastName, class: c.class };
        })
        .sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`)),
    });
  }
  return out;
}
