import { expect } from "vitest";
/**
 * Factories for the Forever raiding tables (C1). Each takes the rows it hangs
 * off and any overrides, fills the rest with plain defaults, and gives the row
 * a fixed id (`fixedId`), so snapshots and assertions stay stable.
 */
import { prisma } from "@ready-check/core/db.js";
import { characterNameKey } from "@ready-check/core/characters.js";
import { guildNameKey } from "@ready-check/core/guilds.js";
import { ownerSql } from "./testDatabase.js";
import type {
  AuditLog,
  AuditText,
  Character,
  CharacterSpec,
  Guild,
  GuildCharacterNote,
  GuildMember,
  GuildRole,
  Person,
  Prisma,
  RosterCharacter,
  Session,
  Team,
  TeamMember,
} from "@ready-check/core/generated/prisma/client.js";

const TABLES = [
  "Person",
  "Session",
  "Guild",
  "GuildRole",
  "GuildMember",
  "Team",
  "TeamMember",
  "RosterCharacter",
  "Character",
  "CharacterSpec",
  "AuditLog",
  "AuditText",
] as const;
type Table = (typeof TABLES)[number];

const counters = new Map<Table, number>();

/**
 * A fixed, valid UUID for the nth row a factory makes in a table:
 * `fixedId("Person", 1)` is `00000000-0000-4000-8001-000000000001` (the
 * fourth group names the table, the last counts rows).
 */
export function fixedId(table: Table, n: number): string {
  const tableNo = (TABLES.indexOf(table) + 1).toString(16).padStart(3, "0");
  return `00000000-0000-4000-8${tableNo}-${n.toString(16).padStart(12, "0")}`;
}

function nextId(table: Table): string {
  const n = (counters.get(table) ?? 0) + 1;
  counters.set(table, n);
  return fixedId(table, n);
}

/** Empties the Forever tables, children first, and restarts the fixed ids. */
export async function resetForever(): Promise<void> {
  counters.clear();
  // The app user can't delete audit rows; the owner empties them.
  await ownerSql('TRUNCATE "AuditText", "AuditLog"');
  await prisma.guildCharacterNote.deleteMany();
  await prisma.rosterCharacter.deleteMany();
  await prisma.characterSpec.deleteMany();
  await prisma.teamMember.deleteMany();
  await prisma.character.deleteMany();
  await prisma.session.deleteMany();
  await prisma.guildMember.deleteMany();
  await prisma.guildRole.deleteMany();
  await prisma.team.deleteMany();
  await prisma.guild.deleteMany();
  await prisma.person.deleteMany();
}

export const DISCORD_SERVER_ID = "server-1";

type Over<T> = Partial<T>;

export async function makePerson(over: Over<Person> = {}): Promise<Person> {
  const id = over.id ?? nextId("Person");
  return prisma.person.create({
    data: { id, discordId: `user-${id.slice(-4)}`, displayName: "Thrallgrim", ...over },
  });
}

export async function makeSession(person: Person, over: Over<Session> = {}): Promise<Session> {
  const id = over.id ?? nextId("Session");
  const createdAt = over.createdAt ?? new Date();
  return prisma.session.create({
    data: {
      id,
      personId: person.id,
      tokenHash: `hash-${id}`,
      createdAt,
      lastUsedAt: createdAt,
      expiresAt: new Date(createdAt.getTime() + 30 * 24 * 3600 * 1000),
      ...over,
    },
  });
}

export async function makeGuild(over: Over<Guild> = {}): Promise<Guild> {
  const id = over.id ?? nextId("Guild");
  return prisma.guild.create({
    data: { id, serverId: DISCORD_SERVER_ID, name: "Forever", timezone: "America/Chicago", ...over },
  });
}

export async function makeGuildRole(guild: Guild, mappedBy: Person, over: Over<GuildRole> = {}): Promise<GuildRole> {
  const id = over.id ?? nextId("GuildRole");
  return prisma.guildRole.create({
    data: { id, guildId: guild.id, mappedById: mappedBy.id, roleId: "role-officer", level: "OFFICER", ...over },
  });
}

export async function makeGuildMember(guild: Guild, person: Person, over: Over<GuildMember> = {}): Promise<GuildMember> {
  const id = over.id ?? nextId("GuildMember");
  return prisma.guildMember.create({
    data: { id, guildId: guild.id, personId: person.id, status: "APPROVED", commitment: "EVERY_RAID", ...over },
  });
}

export async function makeForeverTeam(guild: Guild, over: Over<Team> = {}): Promise<Team> {
  const id = over.id ?? nextId("Team");
  const name = over.name ?? "Main Raid";
  return prisma.team.create({ data: { id, guildId: guild.id, name, nameKey: guildNameKey(name), ...over } });
}

export async function makeTeamMember(
  team: Team,
  person: Person,
  addedBy: Person = person,
  over: Over<TeamMember> = {},
): Promise<TeamMember> {
  const id = over.id ?? nextId("TeamMember");
  return prisma.teamMember.create({
    data: { id, teamId: team.id, personId: person.id, addedById: addedBy.id, type: "RAIDER", ...over },
  });
}

/** A character with a main spec, saved together as core will save them. */
export async function makeCharacter(
  person: Person,
  over: Over<Character> = {},
  mainSpec: { spec: string; role: CharacterSpec["role"] } = { spec: "Protection", role: "TANK" },
): Promise<Character> {
  const id = over.id ?? nextId("Character");
  const specId = nextId("CharacterSpec");
  const firstName = over.firstName ?? "Thrallgrim";
  const lastName = over.lastName ?? "Stormborn";
  return prisma.character.create({
    data: {
      id,
      personId: person.id,
      firstName,
      lastName,
      nameKey: characterNameKey(firstName, lastName),
      class: "WARRIOR",
      ...over,
      specs: { create: { id: specId, slot: "MAIN", ...mainSpec } },
    },
  });
}

export async function makeSpec(
  character: Character,
  over: Over<CharacterSpec> & Pick<CharacterSpec, "spec" | "role">,
): Promise<CharacterSpec> {
  const id = over.id ?? nextId("CharacterSpec");
  return prisma.characterSpec.create({ data: { id, characterId: character.id, slot: "OFF", ...over } });
}

export async function makeRosterCharacter(
  member: TeamMember,
  character: Character,
  over: Over<RosterCharacter> = {},
): Promise<RosterCharacter> {
  const id = over.id ?? nextId("RosterCharacter");
  const team = await prisma.team.findUniqueOrThrow({ where: { id: member.teamId }, select: { guildId: true } });
  return prisma.rosterCharacter.create({
    data: {
      id,
      teamMemberId: member.id,
      teamId: member.teamId,
      personId: member.personId,
      guildId: team.guildId,
      characterId: character.id,
      isMain: true,
      ...over,
    },
  });
}

export async function makeCharacterNote(
  guild: Guild,
  character: Character,
  officerNote = "Reliable on progression.",
): Promise<GuildCharacterNote> {
  return prisma.guildCharacterNote.create({
    data: { guildId: guild.id, characterId: character.id, officerNote },
  });
}

export async function makeAuditLog(over: Partial<Prisma.AuditLogUncheckedCreateInput> = {}): Promise<AuditLog> {
  const id = over.id ?? nextId("AuditLog");
  return prisma.auditLog.create({ data: { id, actor: "SYSTEM", action: "test.action", ...over } });
}

export async function makeAuditText(entry: AuditLog, over: Over<AuditText> = {}): Promise<AuditText> {
  const id = over.id ?? nextId("AuditText");
  return prisma.auditText.create({ data: { id, auditLogId: entry.id, kind: "reason", text: "Swapped for the fight.", ...over } });
}

/** Every live character of every pending, approved or archived member has a claim there, and nothing else has one. */
export async function expectClaimsMatchMemberships(): Promise<void> {
  const members = await prisma.guildMember.findMany({ where: { status: { in: ["PENDING", "APPROVED", "ARCHIVED"] } } });
  const want = new Set<string>();
  for (const m of members) {
    const characters = await prisma.character.findMany({ where: { personId: m.personId, removedAt: null } });
    for (const ch of characters) want.add(`${m.guildId}|${ch.id}|${ch.nameKey}`);
  }
  const claims = await prisma.characterNameClaim.findMany();
  expect(new Set(claims.map((c) => `${c.guildId}|${c.characterId}|${c.nameKey}`))).toEqual(want);
}
