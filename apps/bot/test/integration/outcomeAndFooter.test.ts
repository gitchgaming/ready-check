import { randomUUID } from "node:crypto";
// QA (E4 with PR 73): the outcome notice and the "Acting as" footer on one private reply.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SlashCommandBuilder } from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import type { Command } from "../../src/commands/index.js";
import { routeInteraction } from "../../src/interactions/router.js";
import { startActing, stopActing } from "../../src/lib/actingAs.js";
import { fakeChatInput, fakeClient, payloadText } from "../../../../test/discord.js";
import { makeGuild, makePerson, resetForever } from "../../../../test/forever.js";

const ME = "410000000000000001";
beforeEach(async () => {
  vi.stubEnv("GHOSTS_ENABLED", "1"); vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "staging");
  await resetForever();
});
afterEach(() => { stopActing(ME); vi.unstubAllEnvs(); });

it("outcome notice and acting footer on one private reply", async () => {
  const me = await makePerson({ discordId: ME, displayName: "Me" });
  const g = await makeGuild({ serverId: "1", name: "Ascend" });
  void me;
  const ghost = await prisma.person.create({ data: { discordId: `ghost:${randomUUID()}`, displayName: "Boo", isTest: true } });
  // While acting, the ghost's outcome is the one shown.
  await prisma.guildMember.create({ data: { guildId: g.id, personId: ghost.id, status: "DECLINED", commitment: "EVERY_RAID", requestedAt: new Date(Date.now() - 1000), decidedAt: new Date(), outcomeUnseen: true } });
  startActing(ME, ghost.id);
  const cmds = new Map<string, Command>([["p", { data: new SlashCommandBuilder().setName("p").setDescription("p"), execute: async (i) => void (await i.reply({ content: "Hello", flags: 64 })) }]]);
  const i = fakeChatInput({ commandName: "p", userId: ME });
  await routeInteraction(i, fakeClient(), cmds);
  const t = payloadText(i.replies[0]);
  expect(t.indexOf("declined")).toBeGreaterThanOrEqual(0);
  expect(t.indexOf("Hello")).toBeGreaterThan(t.indexOf("declined"));
  expect(t.indexOf("Acting as")).toBeGreaterThan(t.indexOf("Hello"));
});

it("while acting as a ghost, the ghost's outcome shows (staging), not their own", async () => {
  const me = await makePerson({ discordId: ME, displayName: "Me" });
  const g = await makeGuild({ serverId: "1", name: "Ascend" });
  const ghost = await prisma.person.create({ data: { discordId: `ghost:${randomUUID()}`, displayName: "Boo", isTest: true } });
  await prisma.guildMember.create({ data: { guildId: g.id, personId: ghost.id, status: "APPROVED", commitment: "EVERY_RAID", decidedType: "TRIAL", requestedAt: new Date(Date.now() - 1000), decidedAt: new Date(), outcomeUnseen: true } });
  void me;
  startActing(ME, ghost.id);
  const cmds = new Map<string, Command>([["p", { data: new SlashCommandBuilder().setName("p").setDescription("p"), execute: async (i) => void (await i.reply({ content: "Hello", flags: 64 })) }]]);
  const i = fakeChatInput({ commandName: "p", userId: ME });
  await routeInteraction(i, fakeClient(), cmds);
  expect(payloadText(i.replies[0])).toContain("You're in **Ascend** as a Trial.");
  expect((await prisma.guildMember.findFirstOrThrow({ where: { personId: ghost.id } })).outcomeUnseen).toBe(false);
});
