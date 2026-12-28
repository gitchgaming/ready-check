import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { SEED_PLAN } from "@ready-check/core/seedPool.js";
import { SeedNameTaken, SeedNotAllowed, seedGhostId, seedGuild, seedMemberInTx } from "@ready-check/core/seed.js";
import { isTestDatabaseName } from "@ready-check/core/testDatabase.js";
import { characterNameKey, claimNamesInGuild } from "@ready-check/core/characters.js";
import { makeCharacter } from "../../../../../test/forever.js";
import { PRODUCTION, SERVER, STAGING, buildGhostWorld, type GhostWorld } from "../ghosts/setup.js";

// E5: the browser tests' way in (ordinary people, on a local test database
// under NODE_ENV=test) and the step's own runtime check.

const TEST_DB = { NODE_ENV: "test", DATABASE_URL: "postgresql://app@localhost:5432/ready_check_e2e" } as NodeJS.ProcessEnv;
const idFor = (key: string) => `92${"0".repeat(14)}${key.slice(-2)}`;

let world: GhostWorld;
beforeEach(async () => {
  world = await buildGhostWorld();
});

describe("the browser tests' way in", () => {
  it("seeds ordinary people with the given ids on a local test database", async () => {
    const plan = SEED_PLAN.filter((p) => p.status !== "PENDING");
    for (const p of plan) world.directory.join(SERVER, idFor(p.key));
    for (const p of SEED_PLAN.filter((p) => p.status === "PENDING")) world.directory.join(SERVER, idFor(p.key));
    const result = await seedGuild(world.directory, world.asOfficer, { guildId: world.guild.id, serverId: SERVER, mode: { kind: "testWorld", discordIdFor: idFor } }, TEST_DB);
    expect(result).toMatchObject({ already: false, added: 62, mainRaid: 39, altRaid: 9, freelancers: 7, noTeam: 4, pending: 6 });
    expect(await prisma.person.count({ where: { isTest: true } })).toBe(0);
    expect(await prisma.person.count({ where: { discordId: { startsWith: "9200000000000000" } } })).toBe(62);
  });

  it("refuses anywhere that isn't a local test database under NODE_ENV=test, before any row", async () => {
    const before = await prisma.person.count();
    for (const env of [STAGING, PRODUCTION, { ...TEST_DB, NODE_ENV: "production" }, { ...TEST_DB, DATABASE_URL: "postgresql://app@db.internal:5432/ready_check_e2e" }, { ...TEST_DB, DATABASE_URL: "postgresql://app@localhost:5432/railway" }]) {
      await expect(
        seedGuild(world.directory, world.asOfficer, { guildId: world.guild.id, serverId: SERVER, mode: { kind: "testWorld", discordIdFor: idFor } }, env as NodeJS.ProcessEnv),
      ).rejects.toThrow(SeedNotAllowed);
    }
    expect(await prisma.person.count()).toBe(before);
  });
});

describe("seedMemberInTx's own check", () => {
  const teams = { "Main Raid": "00000000-0000-0000-0000-000000000000", "Alt Raid": "00000000-0000-0000-0000-000000000000" };
  const step = (discordId: string, env: NodeJS.ProcessEnv) =>
    prisma.$transaction((tx) => seedMemberInTx(tx, world.asOfficer, { guildId: world.guild.id, discordId, plan: SEED_PLAN[60]!, teams }, env));

  it("refuses a ghost outside staging, and a real id on staging or production", async () => {
    const before = await prisma.person.count();
    await expect(step(seedGhostId(world.guild.id, "seed:61"), PRODUCTION)).rejects.toThrow(SeedNotAllowed);
    await expect(step("920000000000000061", STAGING)).rejects.toThrow(SeedNotAllowed);
    await expect(step("920000000000000061", PRODUCTION)).rejects.toThrow(SeedNotAllowed);
    expect(await prisma.person.count()).toBe(before);
  });

  it("refuses an agent", async () => {
    await expect(
      prisma.$transaction((tx) =>
        seedMemberInTx(tx, { kind: "agent", officer: world.officer } as never, { guildId: world.guild.id, discordId: seedGhostId(world.guild.id, "seed:61"), plan: SEED_PLAN[60]!, teams }, STAGING),
      ),
    ).rejects.toThrow(SeedNotAllowed);
  });

  it("gives each guild and key its own ghost id, the same every time", () => {
    expect(seedGhostId(world.guild.id, "seed:01")).toBe(seedGhostId(world.guild.id, "seed:01"));
    expect(seedGhostId(world.guild.id, "seed:01")).not.toBe(seedGhostId(world.guild.id, "seed:02"));
    expect(seedGhostId(world.guild.id, "seed:01")).not.toBe(seedGhostId(world.otherGuild.id, "seed:01"));
    expect(seedGhostId(world.guild.id, "seed:01")).toMatch(/^ghost:[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe("review fixes", () => {
  const run = () => seedGuild(world.directory, world.asOfficer, { guildId: world.guild.id, serverId: SERVER }, STAGING);

  it("a rerun asks for a planned person who was made but never asked", async () => {
    await run();
    const pending = SEED_PLAN.find((p) => p.status === "PENDING")!;
    const person = await prisma.person.findUniqueOrThrow({ where: { discordId: seedGhostId(world.guild.id, pending.key) } });
    // As if the first run had stopped between making them and their asking.
    await prisma.characterNameClaim.deleteMany({ where: { guildId: world.guild.id, character: { personId: person.id } } });
    await prisma.guildMember.delete({ where: { guildId_personId: { guildId: world.guild.id, personId: person.id } } });
    const again = await run();
    expect(again).toMatchObject({ already: false, added: 0, pending: 6 });
    expect(await prisma.guildMember.findUnique({ where: { guildId_personId: { guildId: world.guild.id, personId: person.id } } })).toMatchObject({ status: "PENDING" });
  });

  it("a planned name a real member has stops the run with that name", async () => {
    await makeCharacter(world.member, { firstName: "Eldra", lastName: "Sunfall", nameKey: characterNameKey("Eldra", "Sunfall") });
    await prisma.$transaction((tx) => claimNamesInGuild(tx, world.member.id, world.guild.id));
    const err = await run().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SeedNameTaken);
    expect((err as SeedNameTaken).message).toContain("Eldra Sunfall");
  });

  it("knows a test database by the name it really has", async () => {
    const [row] = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS "name"`;
    expect(isTestDatabaseName(row!.name)).toBe(true);
    for (const name of ["railway", "ready_check", "ready_check_test_x", "postgres"]) expect(isTestDatabaseName(name)).toBe(false);
    for (const name of ["ready_check_e2e", "ready_check_test", "ready_check_test_f_abc"]) expect(isTestDatabaseName(name)).toBe(true);
  });
});
