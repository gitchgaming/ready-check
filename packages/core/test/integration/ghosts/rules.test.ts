import { describe, expect, it } from "vitest";
import { GHOST_PREFIX, ghostsAllowed, isGhostId } from "@ready-check/core/ghosts.js";
import { prisma } from "@ready-check/core/db.js";
import { makePerson, resetForever } from "../../../../../test/forever.js";
import { CHECK, expectRefused } from "../schema/rules.js";
import { NOT_ALLOWED, STAGING } from "./setup.js";

// C6: ghosts are allowed only on staging with the variable set (failing
// closed), and a person is a test player exactly when their id is ghost:….

describe("ghostsAllowed", () => {
  it("is true only with GHOSTS_ENABLED=1 and the staging environment", () => {
    expect(ghostsAllowed(STAGING)).toBe(true);
  });

  it.each(Object.entries(NOT_ALLOWED))("is false for %s", (_name, env) => {
    expect(ghostsAllowed(env)).toBe(false);
  });

  it.each([
    ["GHOSTS_ENABLED=true", { GHOSTS_ENABLED: "true", RAILWAY_ENVIRONMENT_NAME: "staging" }],
    ["GHOSTS_ENABLED=yes", { GHOSTS_ENABLED: "yes", RAILWAY_ENVIRONMENT_NAME: "staging" }],
    ["GHOSTS_ENABLED= 1", { GHOSTS_ENABLED: " 1", RAILWAY_ENVIRONMENT_NAME: "staging" }],
    ["an environment named Staging", { GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "Staging" }],
    ["an environment named staging-old", { GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "staging-old" }],
    ["an empty environment name", { GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "" }],
  ])("is false for near misses: %s", (_name, env) => {
    expect(ghostsAllowed(env as NodeJS.ProcessEnv)).toBe(false);
  });

  it("reads process.env by default, which the tests leave without the variable", () => {
    expect(process.env.GHOSTS_ENABLED).toBeUndefined();
    expect(ghostsAllowed()).toBe(false);
  });
});

describe("isGhostId", () => {
  it.each([
    ["ghost:5f1d2c3e-0000-4000-8000-000000000001", true],
    [`${GHOST_PREFIX}x`, true],
    ["123456789012345678", false],
    ["", false],
    ["xghost:1", false],
    ["Ghost:1", false],
    [" ghost:1", false],
  ])("%s → %s", (id, expected) => {
    expect(isGhostId(id)).toBe(expected);
  });
});

describe("Rule person_test_id", () => {
  it("lets a test player have a ghost: id and a real person a digit id", async () => {
    await resetForever();
    await prisma.person.create({ data: { discordId: "ghost:a", displayName: "Ghost", isTest: true } });
    await prisma.person.create({ data: { discordId: "200000000000000001", displayName: "Real", isTest: false } });
    expect(await prisma.person.count()).toBe(2);
  });

  it("refuses a test player with a real-looking id", async () => {
    await resetForever();
    await expectRefused(prisma.person.create({ data: { discordId: "200000000000000002", displayName: "G", isTest: true } }), CHECK);
  });

  it("refuses a real person with a ghost: id", async () => {
    await resetForever();
    await expectRefused(prisma.person.create({ data: { discordId: "ghost:b", displayName: "R" } }), CHECK);
  });

  it("refuses turning a real person into a test player, or the other way round", async () => {
    await resetForever();
    const real = await makePerson({ discordId: "200000000000000003" });
    await expectRefused(prisma.person.update({ where: { id: real.id }, data: { isTest: true } }), CHECK);
    const ghost = await prisma.person.create({ data: { discordId: "ghost:c", displayName: "G", isTest: true } });
    await expectRefused(prisma.person.update({ where: { id: ghost.id }, data: { isTest: false } }), CHECK);
    await expectRefused(prisma.person.update({ where: { id: ghost.id }, data: { discordId: "200000000000000004" } }), CHECK);
  });

  it("makes isTest default to false, so ordinary code paths create real people", async () => {
    await resetForever();
    expect((await makePerson({ discordId: "200000000000000005" })).isTest).toBe(false);
  });
});
