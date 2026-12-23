import { expect } from "vitest";
import { prisma } from "@ready-check/core/db.js";

// Shared by the C1 schema rule tests (one passing and one refused write per
// rule, as the C1 outline's step 4 asks). Rows are made with plain
// prisma.<model>.create calls; the table and column names follow the outline,
// which is the contract with the schema build.
//
// Names these tests assume where the outline gives only prose (rename here and
// in the tests if the schema differs):
//   Person.discordId · Session.tokenHash, expiresAt, cascade on Person delete
//   Guild.serverId, name · GuildRole.roleId, level (GUILD_LEADER | OFFICER)
//   GuildMember.status (PENDING | DECLINED | …) · Team.name
//   TeamMember.type (RAIDER | …), endedAt
//   RosterCharacter.teamMemberId + teamId + personId (one combined link to
//     TeamMember) and characterId + personId (one combined link to Character),
//     isMain, endedAt
//   Character.name, realm, class (DRUID | …), released
//   CharacterSpec.spec, role (TANK | HEALER | DAMAGE), slot (MAIN | OFF)
//   GuildCharacterNote.guildId, characterId, officerNote
// The audit tables' append-only rights are C3's, so they're tested there.

export { prisma };

/** Postgres error codes the rules raise. */
export const UNIQUE = "23505";
export const CHECK = "23514";
export const FOREIGN_KEY = "23503";

/** The Postgres error code under a Prisma error from the pg driver adapter, if any. */
export function postgresCode(error: unknown): string | undefined {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: string } } } })?.meta
    ?.driverAdapterError?.cause;
  return cause?.originalCode;
}

/** Asserts that a write is refused by the database with this Postgres error code. */
export async function expectRefused(write: Promise<unknown>, code: string): Promise<void> {
  const error = await write.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, "the write should have been refused").toBeDefined();
  expect(postgresCode(error), String(error)).toBe(code);
}

/** Empties the C1 tables, children first. */
export async function resetC1(): Promise<void> {
  await prisma.rosterCharacter.deleteMany();
  await prisma.teamMember.deleteMany();
  await prisma.guildCharacterNote.deleteMany();
  await prisma.characterSpec.deleteMany();
  await prisma.character.deleteMany();
  await prisma.team.deleteMany();
  await prisma.guildMember.deleteMany();
  await prisma.guildRole.deleteMany();
  await prisma.guild.deleteMany();
  await prisma.session.deleteMany();
  await prisma.person.deleteMany();
}

let serial = 0;
const next = () => ++serial;

export function makePerson(data: { discordId?: string; displayName?: string } = {}) {
  const n = next();
  return prisma.person.create({
    data: { discordId: data.discordId ?? `1000000000000000${n}`, displayName: data.displayName ?? `Player ${n}` },
  });
}

export function makeGuild(data: { serverId?: string; name?: string } = {}) {
  const n = next();
  return prisma.guild.create({ data: { serverId: data.serverId ?? "server-1", name: data.name ?? `Guild ${n}` } });
}

export function makeTeam(guildId: string, name = `Team ${next()}`) {
  return prisma.team.create({ data: { guildId, name } });
}

export function makeCharacter(
  personId: string,
  data: { name?: string; realm?: string; released?: boolean } = {},
) {
  // Names are letters only (a core rule), so the default spells the serial out in letters.
  const letters = (n: number) => [...String(n)].map((d) => "abcdefghij"[Number(d)]).join("");
  return prisma.character.create({
    data: {
      personId,
      name: data.name ?? `Char${letters(next())}`,
      realm: data.realm ?? "Forever",
      class: "DRUID",
      released: data.released ?? false,
    },
  });
}

export function makeTeamMember(teamId: string, personId: string, data: { endedAt?: Date } = {}) {
  return prisma.teamMember.create({ data: { teamId, personId, type: "RAIDER", endedAt: data.endedAt } });
}

/** One of a team member's characters on the team's roster. */
export function addToRoster(
  member: { id: string; teamId: string; personId: string },
  characterId: string,
  data: { isMain?: boolean; endedAt?: Date } = {},
) {
  return prisma.rosterCharacter.create({
    data: {
      teamMemberId: member.id,
      teamId: member.teamId,
      personId: member.personId,
      characterId,
      isMain: data.isMain ?? false,
      endedAt: data.endedAt,
    },
  });
}
