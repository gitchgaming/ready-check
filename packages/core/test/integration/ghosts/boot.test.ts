import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  GHOST_LOCK_PATH,
  GhostDataOutsideStaging,
  GhostsEnabledOutsideStaging,
  addGhosts,
  assertNoGhostsOutsideStaging,
  ghostsAllowed,
  ghostsLocked,
  removeGhosts,
} from "@ready-check/core/ghosts.js";
import { PRODUCTION, PRODUCTION_WITH_FLAG, STAGING, STAGING_WITHOUT_FLAG, buildGhostWorld, type GhostWorld } from "./setup.js";

// C6, the production lock: release builds carry a lock file, which turns
// ghosts off whatever the variables say, and boot refuses to start when
// GHOSTS_ENABLED is set anywhere ghosts can't run, or ghost data is there.

const dir = mkdtempSync(join(tmpdir(), "ghost-lock-"));
const LOCKED = join(dir, "no-ghosts");
writeFileSync(LOCKED, "");
const UNLOCKED = join(dir, "missing");

let world: GhostWorld;
beforeEach(async () => {
  world = await buildGhostWorld();
});

const addOne = () =>
  addGhosts(world.directory, world.asOfficer, { guildId: world.guild.id, teamId: world.teamA.id, preset: "full40", count: 1 }, STAGING);

describe("the build lock", () => {
  it("lives at deploy/no-ghosts", () => {
    expect(GHOST_LOCK_PATH).toBe("deploy/no-ghosts");
  });

  it("is on when the lock file exists, off when it doesn't", () => {
    expect(ghostsLocked(LOCKED)).toBe(true);
    expect(ghostsLocked(UNLOCKED)).toBe(false);
  });

  it("is off in a plain checkout, so tests and branch deploys can use ghosts", () => {
    expect(ghostsLocked()).toBe(false);
  });

  it("turns ghosts off even on staging with GHOSTS_ENABLED=1", () => {
    expect(ghostsAllowed(STAGING, LOCKED)).toBe(false);
    expect(ghostsAllowed(STAGING, UNLOCKED)).toBe(true);
  });
});

describe("boot", () => {
  it("stops when GHOSTS_ENABLED is set in production, even with no ghost data", async () => {
    await expect(assertNoGhostsOutsideStaging(PRODUCTION_WITH_FLAG, UNLOCKED)).rejects.toBeInstanceOf(GhostsEnabledOutsideStaging);
  });

  it("stops when GHOSTS_ENABLED is set at all outside staging, even to 0", async () => {
    const env = { GHOSTS_ENABLED: "0", RAILWAY_ENVIRONMENT_NAME: "production" } as NodeJS.ProcessEnv;
    await expect(assertNoGhostsOutsideStaging(env, UNLOCKED)).rejects.toBeInstanceOf(GhostsEnabledOutsideStaging);
    const noName = { GHOSTS_ENABLED: "1" } as NodeJS.ProcessEnv;
    await expect(assertNoGhostsOutsideStaging(noName, UNLOCKED)).rejects.toBeInstanceOf(GhostsEnabledOutsideStaging);
  });

  it("stops when GHOSTS_ENABLED is set on a locked (release) build, even on staging", async () => {
    await expect(assertNoGhostsOutsideStaging(STAGING, LOCKED)).rejects.toBeInstanceOf(GhostsEnabledOutsideStaging);
  });

  it("names the variable before the data when both are wrong", async () => {
    await addOne();
    await expect(assertNoGhostsOutsideStaging(PRODUCTION_WITH_FLAG, UNLOCKED)).rejects.toBeInstanceOf(GhostsEnabledOutsideStaging);
  });

  it.each([
    ["production", PRODUCTION, UNLOCKED],
    ["production, locked", PRODUCTION, LOCKED],
    ["staging without the variable", STAGING_WITHOUT_FLAG, UNLOCKED],
    ["staging with the variable, locked", STAGING, LOCKED],
  ])("stops in %s when there is ghost data", async (_name, env, lock) => {
    await addOne();
    const error = await assertNoGhostsOutsideStaging(env, lock).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error instanceof GhostDataOutsideStaging || error instanceof GhostsEnabledOutsideStaging).toBe(true);
    if (!env.GHOSTS_ENABLED) expect(error).toBeInstanceOf(GhostDataOutsideStaging);
  });

  it("stops for ghosts that were removed too, since their rows are still there", async () => {
    await addOne();
    await removeGhosts(world.directory, world.asOfficer, { guildId: world.guild.id }, STAGING);
    await expect(assertNoGhostsOutsideStaging(PRODUCTION, UNLOCKED)).rejects.toBeInstanceOf(GhostDataOutsideStaging);
  });

  it.each([
    ["production", PRODUCTION, UNLOCKED],
    ["production, locked", PRODUCTION, LOCKED],
    ["staging without the variable, locked", STAGING_WITHOUT_FLAG, LOCKED],
    ["no environment at all", {} as NodeJS.ProcessEnv, UNLOCKED],
  ])("goes on in %s with no variable and no ghost data", async (_name, env, lock) => {
    await expect(assertNoGhostsOutsideStaging(env, lock)).resolves.toBeUndefined();
  });

  it("goes on with ghost data on unlocked staging with the variable", async () => {
    await addOne();
    await expect(assertNoGhostsOutsideStaging(STAGING, UNLOCKED)).resolves.toBeUndefined();
  });
});
