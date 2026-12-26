import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { actingAs, startActing, stopActing } from "../../src/lib/actingAs.js";
import { personFor, realPersonFor } from "../../src/lib/people.js";
import { makePerson, resetForever } from "../../../../test/forever.js";

// QA for PR 73: what personFor gives someone acting as a ghost, whatever
// the in-memory map holds.

const STAGING = { GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "staging" };
const ME = { id: "410000000000000001", username: "me" };

const ghost = (extra: { forgottenAt?: Date } = {}) =>
  prisma.person.create({ data: { discordId: `ghost:${randomUUID()}`, displayName: "Boo", isTest: true, ...extra } });

beforeEach(async () => {
  for (const [k, v] of Object.entries(STAGING)) vi.stubEnv(k, v);
  await resetForever();
  stopActing(ME.id);
});
afterEach(() => {
  stopActing(ME.id);
  vi.unstubAllEnvs();
});

describe("QA: acting as a ghost", () => {
  it("never hands out a real person, even if the map names one", async () => {
    const other = await makePerson({ discordId: "410000000000000002", displayName: "Someone" });
    startActing(ME.id, other.id);
    const me = await personFor(ME);
    expect(me.id).not.toBe(other.id);
    expect(me.discordId).toBe(ME.id);
    expect(actingAs(ME.id)).toBeUndefined();
  });

  it("an id that doesn't exist puts them back to themselves", async () => {
    startActing(ME.id, randomUUID());
    expect((await personFor(ME)).discordId).toBe(ME.id);
    expect(actingAs(ME.id)).toBeUndefined();
  });

  it("a forgotten ghost puts them back to themselves", async () => {
    const g = await ghost({ forgottenAt: new Date() });
    startActing(ME.id, g.id);
    expect((await personFor(ME)).discordId).toBe(ME.id);
  });

  it("realPersonFor ignores the ghost", async () => {
    const g = await ghost();
    startActing(ME.id, g.id);
    expect((await personFor(ME)).id).toBe(g.id);
    expect((await realPersonFor(ME)).discordId).toBe(ME.id);
  });

  it("stops applying the moment ghosts stop being allowed", async () => {
    const g = await ghost();
    startActing(ME.id, g.id);
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production");
    expect((await personFor(ME)).discordId).toBe(ME.id);
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "staging");
    vi.stubEnv("GHOSTS_ENABLED", "");
    expect((await personFor(ME)).discordId).toBe(ME.id);
  });

  it("can't be started outside staging", async () => {
    const g = await ghost();
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production");
    startActing(ME.id, g.id);
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "staging");
    expect(actingAs(ME.id)).toBeUndefined();
  });

  it("is per Discord user", async () => {
    const g = await ghost();
    startActing(ME.id, g.id);
    expect((await personFor({ id: "410000000000000003", username: "you" })).id).not.toBe(g.id);
  });
});
