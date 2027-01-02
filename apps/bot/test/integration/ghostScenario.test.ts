import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { resetJoinAttempts } from "@ready-check/core/joins.js";
import type { Guild } from "@ready-check/core/generated/prisma/client.js";
import { commandList } from "../../src/commands/index.js";
import { scenarioReply } from "../../src/commands/ghosts.js";
import { routeInteraction } from "../../src/interactions/router.js";
import { joinPostsIdle, resetJoinPosts, startJoinPosts } from "../../src/lib/joinPosts.js";
import { markMembersCached, resetMembersCached } from "../../src/lib/memberDirectory.js";
import { dmsOf, fakeChannel, fakeChatInput, fakeClient, fakeGuild, fakeMember, fakeRole, type FakeChannel, type FakeGuild } from "../../../../test/discord.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";

// /ghosts scenario on staging: a load answers with the scenario and where to
// start, posts no join requests and DMs nobody; Clear takes it away.

const STAGING = { GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "staging" };
const SERVER = "300000000000000001";
const OFFICER = "310000000000000002";
const OWNER = "310000000000000009";
const OFFICERS_CHANNEL = "330000000000000001";
const OFFICER_ROLE = fakeRole("Officers", "320000000000000001");

let server: FakeGuild;
let officers: FakeChannel;
let client: ReturnType<typeof fakeClient>;
let guild: Guild;
let stop: () => void;
const staging = () => new Map(commandList(STAGING).map((c) => [c.data.name, c]));

async function scenario(name: string) {
  const i = Object.assign(fakeChatInput({ commandName: "ghosts", subcommand: "scenario", guild: server as never, userId: OFFICER, options: { name } }), {
    client,
    member: server.members.cache.get(OFFICER) ?? null,
  });
  await routeInteraction(i as never, client as never, staging());
  await joinPostsIdle();
  return i;
}
const replyText = (i: { replies: { content?: string }[] }) => i.replies.at(-1)?.content ?? "";

beforeEach(async () => {
  for (const [k, v] of Object.entries(STAGING)) vi.stubEnv(k, v);
  await resetForever();
  resetJoinAttempts();
  resetJoinPosts();
  resetMembersCached();
  const owner = await makePerson({ discordId: OWNER, displayName: "Owner" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", alertsChannelId: OFFICERS_CHANNEL });
  await makeGuildRole(guild, owner, { roleId: OFFICER_ROLE.id, level: "OFFICER" });
  await makeGuildMember(guild, await makePerson({ discordId: OFFICER, displayName: "Kael" }));
  await makeForeverTeam(guild, { name: "Ascend" });
  server = fakeGuild({
    id: SERVER,
    ownerId: OWNER,
    roles: [OFFICER_ROLE],
    members: [fakeMember({ id: OFFICER, name: "Kael", roles: [OFFICER_ROLE] }), fakeMember({ id: OWNER, name: "Owner" })],
  });
  officers = fakeChannel(OFFICERS_CHANNEL, { guildId: SERVER });
  client = fakeClient({ guilds: [server as never], channels: [officers] });
  markMembersCached(SERVER);
  stop = startJoinPosts(client as never);
});
afterEach(() => {
  stop?.();
  vi.unstubAllEnvs();
});

describe("/ghosts scenario", { timeout: 30_000 }, () => {
  it("loads one, posts no requests, DMs nobody, and names the night", async () => {
    const i = await scenario("night-started");
    const text = replyText(i);
    expect(text).toContain("👻 **Raid night under way** is ready in **Ascend**");
    expect(text).toMatch(/Mandatory night: <t:\d+:F>/);
    expect(officers.sent).toHaveLength(0);
    expect(dmsOf(client as never).size).toBe(0);
    expect((i as unknown as { deferred: boolean }).deferred).toBe(true);
  });

  it("Clear takes the scenario away", async () => {
    await scenario("lineup-new");
    const i = await scenario("clear");
    expect(replyText(i)).toMatch(/^Removed 1 scenario night and all \d+ ghosts\. Your team, nights and settings weren't changed\.$/);
    expect(await prisma.raidNight.count({ where: { guildId: guild.id, removedAt: null } })).toBe(0);
    expect(replyText(await scenario("clear"))).toBe("Nothing to clear: no scenario nights or ghosts here.");
  });
});

describe("scenarioReply", () => {
  const result = {
    scenario: "lineup-new" as const,
    guildName: "A_b",
    teamName: "Main Raid",
    night: { id: "00000000-0000-4000-8000-000000000001", kind: "MANDATORY" as const, startsAt: new Date(Date.now() + 86_400_000) },
    ghosts: 55,
    cleared: { nights: 1, ghosts: 55 },
  };
  it("links the lineup and the night when the site is set up", () => {
    const text = scenarioReply(result, "https://rc.example/");
    expect(text).toContain("-# First removed the last setup: 1 scenario night and all 55 ghosts.");
    expect(text.indexOf("Open the lineup")).toBeLessThan(text.indexOf("Open the night"));
    expect(text).toContain("**A\\_b**");
    expect(text).toContain("[Open the lineup](https://rc.example/lineup?night=00000000-0000-4000-8000-000000000001)");
    expect(text).toContain("[Open the night](https://rc.example/night?id=00000000-0000-4000-8000-000000000001)");
  });
  it("puts the night first for a night under way", () => {
    const text = scenarioReply({ ...result, night: { ...result.night, startsAt: new Date(Date.now() - 45 * 60_000) } }, "https://rc.example/");
    expect(text.indexOf("Open the night")).toBeLessThan(text.indexOf("Open the lineup"));
  });
  it("leaves the links out without one", () => {
    expect(scenarioReply(result, undefined)).not.toContain("Open the lineup");
  });
});
