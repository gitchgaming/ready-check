import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { actingAs, startActing, stopActing } from "../../src/lib/actingAs.js";
import { personFor, realPersonFor } from "../../src/lib/people.js";
import { SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";
import type { Command } from "../../src/commands/index.js";
import { routeInteraction, withFooter } from "../../src/interactions/router.js";
import { fakeChatInput, fakeClient, payloadText } from "../../../../test/discord.js";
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

// ---------------------------------------------------------------- the footer

const cmd = (name: string, run: (i: ChatInputCommandInteraction) => Promise<unknown>): [string, Command] => [
  name,
  { data: new SlashCommandBuilder().setName(name).setDescription("qa"), execute: async (i) => void (await run(i)) },
];
const COMMANDS = new Map<string, Command>([
  cmd("private", (i) => i.reply({ content: "Hello", flags: 64 })),
  cmd("publicly", (i) => i.reply({ content: "Hello all" })),
  cmd("ghosts", (i) => i.reply({ content: "Ghosts", flags: 64 })),
]);
const client = fakeClient();
async function run(name: string) {
  const i = fakeChatInput({ commandName: name, userId: ME.id });
  await routeInteraction(i, client, COMMANDS);
  return i;
}
const FOOTER = "Acting as";

describe("QA: the acting footer", () => {
  beforeEach(async () => {
    const g = await ghost();
    startActing(ME.id, g.id);
  });

  it("ends private replies, never public ones or /ghosts's", async () => {
    expect((await run("private")).replies[0].content).toContain(FOOTER);
    expect((await run("publicly")).replies[0].content).not.toContain(FOOTER);
    expect((await run("ghosts")).replies[0].content).not.toContain(FOOTER);
  });

  it("goes away after be-me", async () => {
    stopActing(ME.id);
    expect((await run("private")).replies[0].content).not.toContain(FOOTER);
  });

  it("escapes the ghost's name and keeps it one line", async () => {
    const g = await prisma.person.create({ data: { discordId: `ghost:${randomUUID()}`, displayName: "*Boo*", isTest: true } });
    startActing(ME.id, g.id);
    const text = (await run("private")).replies[0].content as string;
    expect(text).toContain("\\*Boo\\*");
  });

  it("withFooter: a V2 payload gets a text block, a plain one a line under its content", () => {
    const v2 = withFooter({ components: [], flags: 32768 | 64 }, "-# f") as { components: unknown[] };
    expect(payloadText(v2 as never)).toContain("-# f");
    expect(withFooter({ content: "a", flags: 64 }, "-# f")).toMatchObject({ content: "a\n-# f" });
    expect(withFooter("a", "-# f")).toMatchObject({ content: "a\n-# f" });
  });
});
