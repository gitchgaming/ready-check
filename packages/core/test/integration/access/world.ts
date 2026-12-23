import type { Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { prisma } from "@ready-check/core/db.js";
import {
  makeForeverTeam,
  makeGuild,
  makeGuildMember,
  makeGuildRole,
  makePerson,
  makeTeamMember,
  resetForever,
} from "../../../../../test/forever.js";
import { FakeDirectory } from "./directory.js";

// The people the access matrix runs over, each standing (or edge of one) in
// guild A, plus guild B on the same Discord server and guild C on another.

export const SERVER = "server-1";
export const OTHER_SERVER = "server-2";

export const ROLE = {
  aOfficer: "role-a-officer",
  aRaidLead: "role-a-raid-lead",
  aLeader: "role-a-leader",
  bOfficer: "role-b-officer",
  bLeader: "role-b-leader",
} as const;

export const PERSONAS = [
  "outsider", // not in the server
  "visitor", // in the server, no membership row
  "declined",
  "left",
  "pending",
  "member", // approved, on no team
  "teamMember", // approved, active on team A1
  "endedTeamMember", // approved, their A1 row has ended
  "officer", // approved, holds guild A's officer role
  "raidLead", // approved, holds guild A's second officer role
  "officerNoRow", // holds guild A's officer role, no membership row
  "pendingOfficer", // asked to join and holds the officer role
  "leader", // approved, holds guild A's guild leader role
  "owner", // the server's owner, no role, no row
  "bOfficer", // holds guild B's officer role (same server), nothing in guild A
  "bLeader", // holds guild B's guild leader role
] as const;
export type Persona = (typeof PERSONAS)[number];

export interface World {
  directory: FakeDirectory;
  guildA: Guild;
  guildB: Guild;
  guildC: Guild;
  teamA1: Team;
  teamA2: Team;
  teamB1: Team;
  people: Record<Persona, Person>;
}

export async function buildWorld(): Promise<World> {
  await resetForever();
  const directory = new FakeDirectory();

  const people = {} as Record<Persona, Person>;
  for (const [i, persona] of PERSONAS.entries()) {
    people[persona] = await makePerson({ discordId: `9${String(i).padStart(17, "0")}`, displayName: `Persona ${persona}` });
  }
  const mapper = people.leader;

  const guildA = await makeGuild({ serverId: SERVER, name: "Guild A" });
  const guildB = await makeGuild({ serverId: SERVER, name: "Guild B" });
  const guildC = await makeGuild({ serverId: OTHER_SERVER, name: "Guild C" });
  await makeGuildRole(guildA, mapper, { roleId: ROLE.aOfficer, level: "OFFICER" });
  await makeGuildRole(guildA, mapper, { roleId: ROLE.aRaidLead, level: "OFFICER" });
  await makeGuildRole(guildA, mapper, { roleId: ROLE.aLeader, level: "GUILD_LEADER" });
  await makeGuildRole(guildB, mapper, { roleId: ROLE.bOfficer, level: "OFFICER" });
  await makeGuildRole(guildB, mapper, { roleId: ROLE.bLeader, level: "GUILD_LEADER" });
  // Guild C, on another server, maps the same role id as guild A's officer role.
  await makeGuildRole(guildC, mapper, { roleId: ROLE.aOfficer, level: "OFFICER" });

  const teamA1 = await makeForeverTeam(guildA, { name: "A1" });
  const teamA2 = await makeForeverTeam(guildA, { name: "A2" });
  const teamB1 = await makeForeverTeam(guildB, { name: "B1" });

  const rows: Partial<Record<Persona, "PENDING" | "APPROVED" | "DECLINED" | "LEFT">> = {
    declined: "DECLINED",
    left: "LEFT",
    pending: "PENDING",
    member: "APPROVED",
    teamMember: "APPROVED",
    endedTeamMember: "APPROVED",
    officer: "APPROVED",
    raidLead: "APPROVED",
    pendingOfficer: "PENDING",
    leader: "APPROVED",
  };
  for (const [persona, status] of Object.entries(rows) as [Persona, (typeof rows)[Persona]][]) {
    await makeGuildMember(guildA, people[persona], { status });
  }
  await makeTeamMember(teamA1, people.teamMember, mapper);
  await makeTeamMember(teamA1, people.endedTeamMember, mapper, { endedAt: new Date("2026-12-01T00:00:00Z") });

  const roles: Partial<Record<Persona, string[]>> = {
    officer: [ROLE.aOfficer],
    raidLead: [ROLE.aRaidLead],
    officerNoRow: [ROLE.aOfficer],
    pendingOfficer: [ROLE.aOfficer],
    leader: [ROLE.aLeader],
    bOfficer: [ROLE.bOfficer],
    bLeader: [ROLE.bLeader],
  };
  for (const persona of PERSONAS) {
    if (persona === "outsider") continue;
    directory.join(SERVER, people[persona].discordId, roles[persona] ?? []);
  }
  directory.setOwner(SERVER, people.owner.discordId);
  directory.server(OTHER_SERVER);

  return { directory, guildA, guildB, guildC, teamA1, teamA2, teamB1, people };
}

export async function setGuild(guild: Guild, data: { leaderConfirmsOfficers?: boolean; membersSeeAuditLog?: boolean }) {
  return prisma.guild.update({ where: { id: guild.id }, data });
}
