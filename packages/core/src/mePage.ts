import { prisma } from "./db.js";
import { actingPerson, authorize, checkAccess, mappedLevels, type Actor, type MemberDirectory } from "./accessControl.js";
import { SPECS } from "./specs.js";
import { comingNightsFor, type PageNight } from "./schedulePage.js";
import { attendanceCard, type AttendanceCard } from "./nightMarks.js";
import type { SpecRole, WowClass } from "./generated/prisma/client.js";

// The site's My character page: the person's own characters with their
// specs, and their next 4 nights on each team they're placed on (night.view),
// or on every team of a guild where they're a Freelancer, with one button each. Only their own data; attendance history is the
// officers' card. Only teams in the site's listed servers (ALLOWED_SERVER_IDS),
// so a guild in a server the site doesn't serve never shows.

export const MY_NIGHTS = 4;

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
  type: "RAIDER" | "TRIAL" | "FREE_LANCER";
  /** Their mapped role in the team's guild (Guild Leader over Officer), shown as their rank in place of Raider. */
  lead: "GUILD_LEADER" | "OFFICER" | null;
  nights: PageNight[];
  /** Officers only (attendance.manage on the team): their own attendance card. Never sent to a Raider, even about themselves. */
  attendance?: AttendanceCard;
}

export interface MePage {
  characters: MyCharacter[];
  /** Each of their classes' specs, for the editor. */
  specs: Partial<Record<WowClass, { spec: string; role: SpecRole }[]>>;
  teams: MyTeamNights[];
}

export async function mePage(
  directory: MemberDirectory,
  actor: Actor,
  options: { allowedServerIds: readonly string[]; now?: Date },
): Promise<MePage> {
  const now = options.now ?? new Date();
  const person = actingPerson(actor);
  if (!person) return { characters: [], specs: {}, teams: [] };
  await authorize(directory, actor, "character.manageOwn", { personId: person.id });
  const [characters, rostered, places] = await Promise.all([
    prisma.character.findMany({ where: { personId: person.id, removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { specs: true } }),
    prisma.rosterCharacter.findMany({ where: { endedAt: null, teamMember: { personId: person.id, endedAt: null, team: { removedAt: null } } }, select: { characterId: true, isMain: true } }),
    prisma.teamMember.findMany({
      where: { personId: person.id, endedAt: null, type: { in: ["RAIDER", "TRIAL"] }, team: { removedAt: null, guild: { serverId: { in: [...options.allowedServerIds] } } } },
      include: { team: { include: { guild: { select: { name: true, timezone: true } } } } },
      orderBy: [{ team: { createdAt: "asc" } }, { teamId: "asc" }],
    }),
  ]);
  const specs: MePage["specs"] = {};
  for (const c of characters) specs[c.class] = SPECS[c.class].map((s) => ({ spec: s.spec, role: s.role }));
  const teams: MyTeamNights[] = [];
  for (const place of places) {
    if (!(await checkAccess(directory, actor, "night.view", { teamId: place.teamId }))) continue;
    const card = (await checkAccess(directory, actor, "attendance.manage", { teamId: place.teamId })) ? await attendanceCard(place.id, now) : null;
    teams.push({
      teamId: place.teamId,
      teamName: place.team.name,
      guildName: place.team.guild.name,
      timezone: place.team.guild.timezone,
      type: place.type as "RAIDER" | "TRIAL",
      lead: (await mappedLevels(directory, place.team.guildId))(person.discordId),
      nights: await comingNightsFor(person.id, place.teamId, place.team.guildId, MY_NIGHTS, now),
      ...(card ? { attendance: card } : {}),
    });
  }
  // A Freelancer's: every team of each guild they're in with no place, to sign up for.
  const free = await prisma.guildMember.findMany({
    where: { personId: person.id, status: "APPROVED", person: { forgottenAt: null }, guild: { serverId: { in: [...options.allowedServerIds] }, teams: { none: { members: { some: { personId: person.id, endedAt: null } } } } } },
    orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
    select: { guild: { select: { id: true, name: true, timezone: true, teams: { where: { removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, name: true } } } } },
  });
  for (const { guild } of free) {
    for (const team of guild.teams) {
      if (!(await checkAccess(directory, actor, "night.view", { teamId: team.id }))) continue;
      teams.push({
        teamId: team.id,
        teamName: team.name,
        guildName: guild.name,
        timezone: guild.timezone,
        type: "FREE_LANCER",
        lead: (await mappedLevels(directory, guild.id))(person.discordId),
        nights: await comingNightsFor(person.id, team.id, guild.id, MY_NIGHTS, now),
      });
    }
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
