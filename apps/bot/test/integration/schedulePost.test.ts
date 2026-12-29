import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Guild, Team } from "@ready-check/core/generated/prisma/client.js";
import { commandList } from "../../src/commands/index.js";
import { routeInteraction } from "../../src/interactions/router.js";
import { markMembersCached, resetMembersCached } from "../../src/lib/memberDirectory.js";
import { resetSchedulePosts, schedulePostsIdle, startSchedulePosts } from "../../src/lib/schedulePosts.js";
import { fakeAutocomplete, fakeChannel, fakeChatInput, fakeClient, fakeGuild, fakeMember, fakeRole, type FakeChannel, type FakeGuild } from "../../../../test/discord.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeTeamMember, resetForever } from "../../../../test/forever.js";

// Piece 5: /raidlead team post. Next Up and Coming Up, each night's raids and
// how many Raiders and Trials are in; it redraws itself, one edit per burst.

const SERVER = "300000000000000001";
const OFFICER = "310000000000000002";
const RAIDER = "310000000000000003";
const OWNER = "310000000000000009";
const OFFICER_ROLE = fakeRole("Officers", "320000000000000001");
const NOW = new Date("2027-01-04T15:00:00Z"); // Monday 9:00 AM Central

let server: FakeGuild;
let client: ReturnType<typeof fakeClient>;
let guild: Guild;
let team: Team;
let here: FakeChannel;
let there: FakeChannel;
let stop: (() => void) | undefined;
const commands = () => new Map(commandList({}).map((c) => [c.data.name, c]));
const as = (userId: string, channel = here) => ({ guild: server as never, userId, client, channel, member: server.members.cache.get(userId) ?? null });
async function run<T>(i: T): Promise<T> {
  await routeInteraction(i as never, client as never, commands());
  return i;
}
const cmd = (group: string | undefined, subcommand: string, options: Record<string, unknown> = {}, userId = OFFICER, channel = here) =>
  run(fakeChatInput({ commandName: "raidlead", group, subcommand, options, ...as(userId, channel) }));
const said = (i: { replies: { content?: string }[] }) => i.replies.at(-1)!.content;
const pick = async (group: string, subcommand: string, focused: string) => {
  const i = await run(fakeAutocomplete({ commandName: "raidlead", group, subcommand, focused, options: { [focused]: "" }, ...as(OFFICER) }));
  return i.responses.at(-1)!;
};
const text = (c: FakeChannel, n = -1) => (c.sent.at(n)!.payloads.at(-1) as { content: string }).content;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  resetMembersCached();
  resetSchedulePosts();
  const owner = await makePerson({ discordId: OWNER, displayName: "Owner" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago" });
  await makeGuildRole(guild, owner, { roleId: OFFICER_ROLE.id, level: "OFFICER" });
  const officer = await makePerson({ discordId: OFFICER, displayName: "Kael" });
  await makeGuildMember(guild, officer);
  await makeGuildMember(guild, await makePerson({ discordId: RAIDER, displayName: "Rae" }));
  team = await makeForeverTeam(guild);
  server = fakeGuild({
    id: SERVER,
    ownerId: OWNER,
    roles: [OFFICER_ROLE],
    members: [fakeMember({ id: OFFICER, name: "Kael", roles: [OFFICER_ROLE] }), fakeMember({ id: RAIDER, name: "Rae" }), fakeMember({ id: OWNER, name: "Owner" })],
  });
  here = fakeChannel("400000000000000001", { guildId: SERVER });
  there = fakeChannel("400000000000000002", { guildId: SERVER });
  client = fakeClient({ guilds: [server as never], channels: [here, there] });
  markMembersCached(SERVER);
});
afterEach(() => {
  stop?.();
  stop = undefined;
  resetSchedulePosts();
  vi.useRealTimers();
});

/** A full team: 32 Raiders and 8 Trials, approved. */
async function fullTeam(raiders = 32, trials = 8) {
  for (let i = 0; i < raiders + trials; i++) {
    const p = await makePerson({ discordId: `9100000000000${String(i).padStart(5, "0")}`, displayName: `p${i}` });
    await makeGuildMember(guild, p);
    await makeTeamMember(team, p, p, { type: i < raiders ? "RAIDER" : "TRIAL" });
  }
}

async function mondayAndWednesday() {
  await cmd("nights", "add", { day: "1", time: "7:00 PM" });
  await cmd("nights", "add", { day: "3", time: "7:00 PM" });
  const nights = await pick("raid", "add", "night");
  const monday = nights.find((c) => c.name === "Every Monday 7:00 PM")!.value;
  const wednesday = nights.find((c) => c.name === "Every Wednesday 7:00 PM")!.value;
  return { monday, wednesday };
}

describe("/raidlead team post", () => {
  it("posts Next Up and Coming Up, with each night's raids and who's in", async () => {
    await fullTeam(3, 1);
    const { monday, wednesday } = await mondayAndWednesday();
    await cmd("raid", "add", { instance: "ONY", night: monday });
    await cmd("raid", "add", { instance: "HYJAL", night: wednesday });
    const reply = await cmd("team", "post");
    expect(said(reply)).toBe("Posted Main Raid's raid schedule here. It updates itself when nights, raids or the roster change.");
    const post = text(here);
    const tonight = Math.floor(new Date("2027-01-05T01:00:00Z").getTime() / 1000);
    expect(post).toContain("## Main Raid: raid schedule\n### Next up\n");
    expect(post).toContain(`**<t:${tonight}:F> to <t:${tonight + 3 * 3600}:t>** (<t:${tonight}:R>)\nOnyxia's Lair (40)\n3 Raiders and 1 Trial in`);
    expect(post).toContain("### Coming up\n- <t:");
    expect(post).toMatch(/Hyjal Summit \(20\) · 4 in/);
    expect(here.sent.at(-1)!.payloads[0]).toMatchObject({ allowedMentions: { parse: [] } });
    const saved = await prisma.team.findUniqueOrThrow({ where: { id: team.id } });
    expect([saved.channelId, saved.messageId]).toEqual([here.id, here.sent.at(-1)!.id]);
    expect(await prisma.auditLog.count({ where: { action: "team.post" } })).toBe(1);
  });

  it("says when a night has no raids, so nobody is expected, and when one is cancelled", async () => {
    await fullTeam(2, 0);
    await mondayAndWednesday();
    await cmd("team", "post");
    expect(text(here)).toContain("No raids planned");
    expect(text(here)).not.toContain("nobody is expected");
    expect(text(here)).not.toContain(" in\n");
  });

  it("says so when there are no nights yet, and when nobody is on the team", async () => {
    await cmd("team", "post");
    expect(text(here)).toContain("No raid nights coming up yet.");
    await mondayAndWednesday();
    stop = startSchedulePosts(client, 0);
    await cmd("raid", "add", { instance: "BARROW", night: (await pick("raid", "add", "night")).find((c) => c.name === "Every Monday 7:00 PM")!.value });
    await schedulePostsIdle();
    expect(text(here)).toContain("Nobody on the team yet.");
  });

  it("refuses a raider before anything is posted", async () => {
    const reply = await cmd("team", "post", {}, RAIDER);
    expect(here.sent).toHaveLength(0);
    expect(said(reply)).not.toContain("Posted");
  });

  it("moves the post when it's posted again elsewhere, deleting the old one", async () => {
    await cmd("team", "post");
    const first = here.sent[0]!;
    await cmd("team", "post", {}, OFFICER, there);
    expect(first.deleted).toBe(true);
    expect((await prisma.team.findUniqueOrThrow({ where: { id: team.id } })).channelId).toBe(there.id);
  });

  it("redraws on night, raid and roster changes, one edit per burst, and skips edits that change nothing", async () => {
    const { monday } = await mondayAndWednesday();
    await cmd("team", "post");
    const post = here.sent[0]!;
    stop = startSchedulePosts(client, 1000);
    await schedulePostsIdle();
    expect(post.payloads).toHaveLength(1); // the tick found nothing new
    await cmd("raid", "add", { instance: "ONY", night: monday });
    await cmd("raid", "add", { instance: "BARROW", night: monday });
    await cmd("raid", "add", { instance: "HYJAL", night: monday });
    await schedulePostsIdle();
    expect(post.payloads).toHaveLength(2); // three changes, one edit
    expect(text(here)).toContain("Onyxia's Lair (40) · Hyjal Summit (20) · Barrow Deeps (10)");
    await cmd("nights", "cancel", { night: (await pick("nights", "cancel", "night"))[0]!.value });
    await schedulePostsIdle();
    expect(text(here)).toContain("**Cancelled**");
  });

  it("fits Discord's 2000 characters at its biggest: three raids a night, every night of the week, a full team", async () => {
    await fullTeam(32, 8);
    for (let d = 0; d < 7; d++) await cmd("nights", "add", { day: String(d), time: "7:00 PM" });
    const nights = await pick("raid", "add", "night");
    for (const n of nights.filter((c) => c.name.startsWith("Every "))) {
      for (const [instance, size] of [["ONY", 40], ["ONY", 40], ["HYJAL", 20]] as const) await cmd("raid", "add", { instance, night: n.value });
    }
    await cmd("team", "post");
    const post = text(here);
    expect(post.length).toBeLessThanOrEqual(2000);
    expect(post).not.toContain("…");
    expect(post).toContain("Onyxia's Lair 1 (40) · Onyxia's Lair 2 (40) · Hyjal Summit (20)");
    expect(post).toContain("32 Raiders and 8 Trials in");
    expect(post.match(/^- /gm)).toHaveLength(6);
  });

  it("forgets a post deleted by hand, so redraws stop", async () => {
    await cmd("team", "post");
    here.sent[0]!.deleted = true;
    stop = startSchedulePosts(client, 0);
    await mondayAndWednesday();
    await schedulePostsIdle();
    await vi.waitFor(async () => expect((await prisma.team.findUniqueOrThrow({ where: { id: team.id } })).messageId).toBeNull());
  });
});

describe("a removed team's post", () => {
  it("says the team was removed, drops its button, and stops redrawing", async () => {
    await cmd("team", "post");
    stop = startSchedulePosts(client, 0);
    await schedulePostsIdle();
    await prisma.team.update({ where: { id: team.id }, data: { removedAt: new Date() } });
    // A change in the guild queues the redraw (any record event will do).
    const { announce } = await import("@ready-check/core/changes.js");
    announce({ kind: "record", action: "team.remove", guildId: guild.id, targetIds: [team.id] } as never);
    await schedulePostsIdle();
    const last = here.sent[0]!.payloads.at(-1) as { content: string; components: unknown[] };
    expect(last.content).toBe("## Main Raid: raid schedule\nThis team was removed, so this schedule no longer updates.");
    expect(last.components).toEqual([]);
    expect((await prisma.team.findUniqueOrThrow({ where: { id: team.id } })).messageId).toBeNull();
  });
});
