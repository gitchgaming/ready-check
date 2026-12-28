import { expect } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { characterNameKey } from "@ready-check/core/characters.js";
import { guildNameKey } from "@ready-check/core/guilds.js";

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
//   Character.firstName, lastName, nameKey, class (DRUID | …)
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

/** Empties every table. */
export { resetForever as resetC1 } from "../../../../../test/forever.js";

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
  return prisma.guild.create({ data: { serverId: data.serverId ?? "server-1", name: data.name ?? `Guild ${n}`, timezone: "America/Chicago" } });
}

export function makeTeam(guildId: string, name = `Team ${next()}`) {
  return prisma.team.create({ data: { guildId, name, nameKey: guildNameKey(name) } });
}

export function makeCharacter(
  personId: string,
  data: { firstName?: string; lastName?: string } = {},
) {
  // Names are letters only (a core rule), so the default spells the serial out in letters.
  const letters = (n: number) => [...String(n)].map((d) => "abcdefghij"[Number(d)]).join("");
  const firstName = data.firstName ?? `Char${letters(next())}`;
  const lastName = data.lastName ?? "Stormborn";
  return prisma.character.create({
    data: {
      personId,
      firstName,
      lastName,
      nameKey: characterNameKey(firstName, lastName),
      class: "DRUID",
    },
  });
}

export function makeTeamMember(teamId: string, personId: string, data: { endedAt?: Date } = {}) {
  return prisma.teamMember.create({ data: { teamId, personId, addedById: personId, type: "RAIDER", endedAt: data.endedAt } });
}

/** One of a team member's characters on the team's roster. */
export async function addToRoster(
  member: { id: string; teamId: string; personId: string },
  characterId: string,
  data: { isMain?: boolean; endedAt?: Date } = {},
) {
  const team = await prisma.team.findUniqueOrThrow({ where: { id: member.teamId }, select: { guildId: true } });
  return prisma.rosterCharacter.create({
    data: {
      teamMemberId: member.id,
      teamId: member.teamId,
      guildId: team.guildId,
      personId: member.personId,
      characterId,
      isMain: data.isMain ?? false,
      endedAt: data.endedAt,
    },
  });
}
