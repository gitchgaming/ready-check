import { claimNamesInGuild } from "@ready-check/core/characters.js";
import type { Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { freelancerWhere } from "@ready-check/core/nightRoster.js";
import { prisma } from "@ready-check/core/db.js";
import {
  makeCharacter,
  makeForeverTeam,
  makeGuild,
  makeGuildMember,
  makeGuildRole,
  makePerson,
  makeRosterCharacter,
  makeTeamMember,
  resetForever,
} from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

// Shared by the C6 ghost tests: the environments, and a guild with an
// officer, a plain member and a real raider on team A, so every test can
// check that ghosts never touch real people.

/** Staging with ghosts switched on: the only place ghosts are allowed. */
export const STAGING = { GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "staging" } as NodeJS.ProcessEnv;
/** Production as it is. */
export const PRODUCTION = { RAILWAY_ENVIRONMENT_NAME: "production" } as NodeJS.ProcessEnv;
/** The variable copied into production by mistake. */
export const PRODUCTION_WITH_FLAG = { GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "production" } as NodeJS.ProcessEnv;
/** Staging without the variable. */
export const STAGING_WITHOUT_FLAG = { RAILWAY_ENVIRONMENT_NAME: "staging" } as NodeJS.ProcessEnv;

export const NOT_ALLOWED: Record<string, NodeJS.ProcessEnv> = {
  production: PRODUCTION,
  "production with GHOSTS_ENABLED=1": PRODUCTION_WITH_FLAG,
  "staging without GHOSTS_ENABLED": STAGING_WITHOUT_FLAG,
  "no environment at all": {} as NodeJS.ProcessEnv,
};

export const SERVER = "server-1";
export const OFFICER_ROLE = "role-officer";

export interface GhostWorld {
  directory: FakeDirectory;
  guild: Guild;
  otherGuild: Guild;
  teamA: Team;
  teamB: Team;
  officer: Person;
  member: Person;
  raider: Person;
  asOfficer: Actor;
  asMember: Actor;
}

export async function buildGhostWorld(): Promise<GhostWorld> {
  await resetForever();
  const officer = await makePerson({ discordId: "100000000000000001", displayName: "Officer" });
  const member = await makePerson({ discordId: "100000000000000002", displayName: "Member" });
  const raider = await makePerson({ discordId: "100000000000000003", displayName: "Raider" });
  const guild = await makeGuild({ serverId: SERVER, name: "Guild" });
  const otherGuild = await makeGuild({ serverId: SERVER, name: "Other guild" });
  await makeGuildRole(guild, officer, { roleId: OFFICER_ROLE, level: "OFFICER" });
  for (const p of [officer, member, raider]) await makeGuildMember(guild, p);
  const teamA = await makeForeverTeam(guild, { name: "Team A" });
  const teamB = await makeForeverTeam(guild, { name: "Team B" });
  const raiderOnA = await makeTeamMember(teamA, raider, officer);
  const raiderMain = await makeCharacter(raider, { firstName: "Realtank", lastName: "Ironhide" });
  await makeRosterCharacter(raiderOnA, raiderMain);
  // The factory skips core, so claim the raider's name as core would have (E1).
  await prisma.$transaction((tx) => claimNamesInGuild(tx, raider.id, guild.id));

  const directory = new FakeDirectory();
  directory
    .join(SERVER, officer.discordId, [OFFICER_ROLE])
    .join(SERVER, member.discordId)
    .join(SERVER, raider.discordId);

  return {
    directory,
    guild,
    otherGuild,
    teamA,
    teamB,
    officer,
    member,
    raider,
    asOfficer: { kind: "person", person: officer },
    asMember: { kind: "person", person: member },
  };
}

/** Every row that belongs to a real person, to check ghost work leaves them alone. */
export async function realRows() {
  const real = { isTest: false };
  return {
    people: await prisma.person.findMany({ where: real, orderBy: { id: "asc" } }),
    members: await prisma.guildMember.findMany({ where: { person: real }, orderBy: { id: "asc" } }),
    teamMembers: await prisma.teamMember.findMany({ where: { person: real }, orderBy: { id: "asc" } }),
    characters: await prisma.character.findMany({ where: { person: real }, orderBy: { id: "asc" }, include: { specs: true } }),
    roster: await prisma.rosterCharacter.findMany({ where: { character: { person: real } }, orderBy: { id: "asc" } }),
    signUps: await prisma.signUp.findMany({ where: { member: { person: real } }, orderBy: { id: "asc" } }),
  };
}

/** Everything ghost-shaped in the database, to check a refused call wrote nothing. */
export async function ghostRowCount() {
  return {
    people: await prisma.person.count({ where: { isTest: true } }),
    audit: await prisma.auditLog.count({ where: { action: { startsWith: "ghosts." } } }),
  };
}

/** The guild's ghost Freelancers (approved, with no team), as person ids. */
export async function ghostFreelancers(guildId: string): Promise<string[]> {
  const rows = await prisma.guildMember.findMany({ where: { AND: [freelancerWhere(guildId), { person: { isTest: true } }] }, select: { personId: true } });
  return rows.map((r) => r.personId);
}

/** A ghost's characters and places, for checking what a preset made. */
export async function ghostsOn(teamId: string) {
  return prisma.teamMember.findMany({
    where: { teamId, endedAt: null, person: { isTest: true } },
    include: {
      person: true,
      characters: { where: { endedAt: null }, include: { character: { include: { specs: true } } } },
    },
    orderBy: { addedAt: "asc" },
  });
}
