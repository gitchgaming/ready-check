import { prisma } from "./db.js";
import { actingPerson, authorize, checkAccess, type Actor, type MemberDirectory } from "./accessControl.js";
import { SPECS } from "./specs.js";
import { comingNightsFor, type PageNight } from "./schedulePage.js";
import { raidNames } from "./raidInstances.js";
import { attendanceCard, type AttendanceCard } from "./nightMarks.js";
import type { SpecRole, WowClass } from "./generated/prisma/client.js";

// The site's My character page: the person's own characters with their
// specs, and their nights on each team they're placed on (night.view), with
// the past four weeks' call-outs. Only their own data.

export const MY_NIGHTS = 8;
export const PAST_DAYS = 28;

export interface MyCharacter {
  id: string;
  firstName: string;
  lastName: string;
  class: WowClass;
  main: { spec: string; role: SpecRole } | null;
  off: { spec: string; role: SpecRole } | null;
  /** On a live roster, so the class can't change. */
  onRoster: boolean;
  /** The roster main on at least one team. */
  isMain: boolean;
}

export interface MyTeamNights {
  teamId: string;
  teamName: string;
  guildName: string;
  timezone: string;
  type: "RAIDER" | "TRIAL";
  nights: PageNight[];
  /** Raid nights of the past four weeks they called out of, newest first. */
  pastCallOuts: { id: string; startsAt: Date; raids: string[] }[];
  /** Officers only (attendance.manage on the team): their own attendance card. Never sent to a Raider, even about themselves. */
  attendance?: AttendanceCard;
}

export interface MePage {
  characters: MyCharacter[];
  /** Each of their classes' specs, for the editor. */
  specs: Partial<Record<WowClass, { spec: string; role: SpecRole }[]>>;
  teams: MyTeamNights[];
}

export async function mePage(directory: MemberDirectory, actor: Actor, now = new Date()): Promise<MePage> {
  const person = actingPerson(actor);
  if (!person) return { characters: [], specs: {}, teams: [] };
  await authorize(directory, actor, "character.manageOwn", { personId: person.id });
  const [characters, rostered, places] = await Promise.all([
    prisma.character.findMany({ where: { personId: person.id, removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { specs: true } }),
    prisma.rosterCharacter.findMany({ where: { endedAt: null, teamMember: { personId: person.id, endedAt: null, team: { removedAt: null } } }, select: { characterId: true, isMain: true } }),
    prisma.teamMember.findMany({
      where: { personId: person.id, endedAt: null, type: { in: ["RAIDER", "TRIAL"] }, team: { removedAt: null } },
      include: { team: { include: { guild: { select: { name: true, timezone: true } } } } },
      orderBy: [{ team: { createdAt: "asc" } }, { teamId: "asc" }],
    }),
  ]);
  const specs: MePage["specs"] = {};
  for (const c of characters) specs[c.class] = SPECS[c.class].map((s) => ({ spec: s.spec, role: s.role }));
  const teams: MyTeamNights[] = [];
  for (const place of places) {
    if (!(await checkAccess(directory, actor, "night.view", { teamId: place.teamId }))) continue;
    const since = new Date(now.getTime() - PAST_DAYS * 86_400_000);
    const past = await prisma.callOut.findMany({
      where: { teamMemberId: place.id, endedAt: null, night: { removedAt: null, kind: "MANDATORY", startsAt: { gte: since, lte: now } } },
      include: { night: { include: { raids: { where: { removedAt: null }, orderBy: [{ size: "desc" }, { instance: "asc" }, { createdAt: "asc" }] } } } },
      orderBy: { night: { startsAt: "desc" } },
    });
    const card = (await checkAccess(directory, actor, "attendance.manage", { teamId: place.teamId })) ? await attendanceCard(place.id, now) : null;
    teams.push({
      teamId: place.teamId,
      teamName: place.team.name,
      guildName: place.team.guild.name,
      timezone: place.team.guild.timezone,
      type: place.type as "RAIDER" | "TRIAL",
      nights: await comingNightsFor(place, place.team.guildId, MY_NIGHTS, now),
      pastCallOuts: past.map((c) => ({ id: c.night.id, startsAt: c.night.startsAt, raids: raidNames(c.night.raids).map((r) => r.name) })),
      ...(card ? { attendance: card } : {}),
    });
  }
  return {
    characters: characters.map((c) => {
      const main = c.specs.find((s) => s.slot === "MAIN");
      const off = c.specs.find((s) => s.slot === "OFF");
      const on = rostered.filter((r) => r.characterId === c.id);
      return {
        id: c.id,
        firstName: c.firstName,
        lastName: c.lastName,
        class: c.class,
        main: main ? { spec: main.spec, role: main.role } : null,
        off: off ? { spec: off.spec, role: off.role } : null,
        onRoster: on.length > 0,
        isMain: on.some((r) => r.isMain),
      };
    }),
    specs,
    teams,
  };
}
