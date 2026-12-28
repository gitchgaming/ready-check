import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { resetJoinAttempts } from "@ready-check/core/joins.js";
import type { Guild } from "@ready-check/core/generated/prisma/client.js";
import { commandList } from "../../src/commands/index.js";
import { seedReply } from "../../src/commands/ghosts.js";
import { routeInteraction } from "../../src/interactions/router.js";
import { joinPostsIdle, resetJoinPosts, startJoinPosts, sweepJoinPosts } from "../../src/lib/joinPosts.js";
import { markMembersCached, resetMembersCached } from "../../src/lib/memberDirectory.js";
import { dmsOf, fakeChannel, fakeChatInput, fakeClient, fakeGuild, fakeMember, fakeRole, type FakeChannel, type FakeGuild } from "../../../../test/discord.js";
import { makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";

// E5: /ghosts seed on staging. The 6 waiting requests are the run's only
// officer posts, nobody is DMed, and the reply says what it added, where
// the requests went and how to undo it.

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

async function seedCommand(options: Record<string, unknown> = {}) {
  const i = Object.assign(fakeChatInput({ commandName: "ghosts", subcommand: "seed", guild: server as never, userId: OFFICER, options }), {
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
  guild = await makeGuild({ serverId: SERVER, name: "Ascend" });
  await makeGuildRole(guild, owner, { roleId: OFFICER_ROLE.id, level: "OFFICER" });
  await makeGuildMember(guild, await makePerson({ discordId: OFFICER, displayName: "Kael" }));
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

describe("/ghosts seed", () => {
  it("adds the pool, posts exactly the 6 waiting requests, DMs nobody, and says how to undo it", async () => {
    await prisma.guild.update({ where: { id: guild.id }, data: { alertsChannelId: OFFICERS_CHANNEL } });
    const i = await seedCommand();
    expect(replyText(i)).toBe(
      `👻 Added 62 test people to **Ascend**: 39 on Main Raid, 9 on Alt Raid, 7 Freelancers for the whole guild, 4 with no team. 6 join requests were posted in <#${OFFICERS_CHANNEL}>. \`/ghosts remove\` takes it all away.`,
    );
    expect(officers.sent).toHaveLength(6);
    expect(dmsOf(client as never).size).toBe(0);
    // A restart's sweep finds nothing more to post.
    await sweepJoinPosts(client as never, SERVER);
    await joinPostsIdle();
    expect(officers.sent).toHaveLength(6);
  });

  it("says so on a second run, and posts nothing more", async () => {
    await prisma.guild.update({ where: { id: guild.id }, data: { alertsChannelId: OFFICERS_CHANNEL } });
    await seedCommand();
    const again = await seedCommand();
    expect(replyText(again)).toBe("**Ascend** already has the test people. Nothing new to add.");
    expect(officers.sent).toHaveLength(6);
  });

  it("without an officer channel, says the requests are waiting and where to set one", async () => {
    const i = await seedCommand();
    expect(replyText(i)).toContain("6 join requests are waiting; set an officer channel on the site to get them posted.");
    expect(officers.sent).toHaveLength(0);
  });

  it("answers privately, after deferring", async () => {
    const i = await seedCommand();
    expect((i as unknown as { deferred: boolean }).deferred).toBe(true);
  });
});

describe("seedReply", () => {
  it("says one request in the singular", () => {
    expect(seedReply({ already: false, guildName: "A_b", added: 1, mainRaid: 0, altRaid: 0, freelancers: 0, noTeam: 0, pending: 1 }, "1")).toBe(
      "👻 Added 1 test people to **A\\_b**: 0 on Main Raid, 0 on Alt Raid, 0 Freelancers for the whole guild, 0 with no team. 1 join request was posted in <#1>. `/ghosts remove` takes it all away.",
    );
  });
});
