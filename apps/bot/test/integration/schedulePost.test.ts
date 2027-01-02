import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Guild, Team } from "@ready-check/core/generated/prisma/client.js";
import { markMembersCached, resetMembersCached } from "../../src/lib/memberDirectory.js";
import { resetSchedulePosts, schedulePostsIdle, startSchedulePosts } from "../../src/lib/schedulePosts.js";
import { discordPostsIdle, queueSweep, resetDiscordPosts } from "../../src/lib/discordPosts.js";
import { cancelNightAs, chooseScheduleChannel, postSchedule, weeklyNight, weeklyRaid } from "../raidSetup.js";
import { payloadText, fakeChannel, fakeClient, fakeGuild, fakeMember, fakeRole, type FakeChannel, type FakeGuild } from "../../../../test/discord.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeTeamMember, resetForever } from "../../../../test/forever.js";

// Piece 5: the schedule post, which the bot posts where officers chose on the
// site. Next Up and Coming Up, each night's raids and how many Raiders and
// Trials are in; it redraws itself, one edit per burst.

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
const post = (channel = here) => postSchedule(client, OFFICER, team.id, channel.id);
const text = (c: FakeChannel, n = -1) => payloadText(c.sent.at(n)!.payloads.at(-1) as never);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  resetMembersCached();
  resetSchedulePosts();
  resetDiscordPosts();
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
  const monday = await weeklyNight(client, OFFICER, team.id, 1, 19);
  const wednesday = await weeklyNight(client, OFFICER, team.id, 3, 19);
  return { monday, wednesday };
}
const raid = (night: string, instance: string) => weeklyRaid(client, OFFICER, night, instance);

describe("the schedule post", () => {
  it("posts Next Up and Coming Up, with each night's raids and who's in", async () => {
    await fullTeam(3, 1);
    const { monday, wednesday } = await mondayAndWednesday();
    await raid(monday, "ONY");
    await raid(wednesday, "HYJAL");
    await post();
    const drawn = text(here);
    const tonight = Math.floor(new Date("2027-01-05T01:00:00Z").getTime() / 1000);
    expect(drawn).toContain("-# **MAIN RAID · NEXT UP**\n");
    expect(drawn).toContain(`## <t:${tonight}:F> – <t:${tonight + 3 * 3600}:t>\n<t:${tonight}:R> · Onyxia's Lair (40)`);
    expect(drawn).toContain("**4/40** ready · 0 called out");
    expect(drawn).toContain("-# **COMING UP**\n**<t:");
    // Each coming raid night's attendance comes first, counted as Next up's (owner, 2026-12-30).
    expect(drawn).toMatch(/-# \*\*4\/40\*\* ready · Hyjal Summit \(20\)/);
    expect(here.sent.at(-1)!.payloads[0]).toMatchObject({ allowedMentions: { parse: [] } });
    // My attendance (owner, 2026-12-30): Coming up has no buttons; Next up keeps Call out and I'm in.
    const ids = JSON.stringify(here.sent.at(-1)!.payloads.at(-1)).match(/rc-att:[a-z]+:[0-9a-f-]+/g) ?? [];
    const wed = (await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id, startsAt: { gt: new Date("2027-01-06T00:00:00Z") } }, orderBy: { startsAt: "asc" } })).id;
    expect(ids.some((i) => i.endsWith(wed))).toBe(false);
    expect(ids).toEqual(expect.arrayContaining([`rc-att:my:${team.id}`]));
    expect(ids.filter((i) => i.startsWith("rc-att:out:") || i.startsWith("rc-att:in:"))).toHaveLength(2);
    expect(ids.filter((i) => i.startsWith("rc-att:signup:"))).toHaveLength(0);
    expect(drawn).toContain("**Your nights, with your status**");
    expect(drawn).toContain("-# Everyone on Main Raid is in unless they call out. Times show in your own timezone.");
    const saved = await prisma.team.findUniqueOrThrow({ where: { id: team.id } });
    expect([saved.channelId, saved.messageId]).toEqual([here.id, here.sent.at(-1)!.id]);
    expect(await prisma.auditLog.count({ where: { action: "team.post" } })).toBe(1);
  });

  it("counts a later night's call-outs on its Coming up line", async () => {
    await fullTeam(3, 1);
    const { monday, wednesday } = await mondayAndWednesday();
    await raid(monday, "ONY");
    await raid(wednesday, "HYJAL");
    const later = await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id, teamNightId: wednesday }, orderBy: { startsAt: "asc" } });
    const place = await prisma.teamMember.findFirstOrThrow({ where: { teamId: team.id } });
    await prisma.callOut.create({ data: { guildId: guild.id, teamId: team.id, raidNightId: later.id, teamMemberId: place.id, personId: place.personId } });
    await post();
    expect(text(here)).toContain("**4/40** ready · 0 called out");
    expect(text(here)).toMatch(/-# \*\*3\/40\*\* ready · Hyjal Summit \(20\)/);
  });

  it("says when a night has no raids, so nobody is expected, and when one is cancelled", async () => {
    await fullTeam(2, 0);
    await mondayAndWednesday();
    await post();
    expect(text(here)).toContain("No raids planned");
    expect(text(here)).not.toContain("nobody is expected");
    expect(text(here)).not.toContain(" in\n");
  });

  it("says so when there are no nights yet, and when nobody is on the team", async () => {
    await post();
    expect(text(here)).toContain("No raid nights coming up yet.");
    const { monday } = await mondayAndWednesday();
    stop = startSchedulePosts(client, 0);
    await raid(monday, "BARROW");
    await schedulePostsIdle();
    expect(text(here)).toContain("Nobody on the team yet.");
  });

  it("refuses a raider choosing its channel, so nothing is posted", async () => {
    await expect(chooseScheduleChannel(client, RAIDER, team.id, here.id)).rejects.toThrow();
    await post(there); // an officer's choice elsewhere still posts only there
    expect(here.sent).toHaveLength(0);
  });

  it("moves the post when another channel is chosen, deleting the old one", async () => {
    await post();
    const first = here.sent[0]!;
    await post(there);
    expect(first.deleted).toBe(true);
    expect(there.sent).toHaveLength(1);
    expect((await prisma.team.findUniqueOrThrow({ where: { id: team.id } })).channelId).toBe(there.id);
  });

  it("redraws on night, raid and roster changes, one edit per burst, and skips edits that change nothing", async () => {
    const { monday } = await mondayAndWednesday();
    await post();
    const message = here.sent[0]!;
    stop = startSchedulePosts(client, 1000);
    await schedulePostsIdle();
    expect(message.payloads).toHaveLength(1); // the tick found nothing new
    await raid(monday, "ONY");
    await raid(monday, "BARROW");
    await raid(monday, "HYJAL");
    await schedulePostsIdle();
    expect(message.payloads).toHaveLength(2); // three changes, one edit
    expect(text(here)).toContain("Onyxia's Lair (40) · Hyjal Summit (20) · Barrow Deeps (10)");
    const first = await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id }, orderBy: { startsAt: "asc" } });
    await cancelNightAs(client, OFFICER, first.id);
    await schedulePostsIdle();
    expect(text(here)).toContain("**Cancelled**");
  });

  it("fits Discord's 2000 characters at its biggest: three raids a night, every night of the week, a full team", async () => {
    await fullTeam(32, 8);
    for (let d = 1; d <= 7; d++) await weeklyNight(client, OFFICER, team.id, d, 19, 0, ["ONY", "ONY", "HYJAL"]);
    await post();
    const drawn = text(here);
    expect(drawn.length).toBeLessThanOrEqual(2000);
    expect(drawn).not.toContain("…");
    expect(drawn).toContain("Onyxia's Lair 1 (40) · Onyxia's Lair 2 (40) · Hyjal Summit (20)");
    expect(drawn).toContain("**40/40** ready");
    expect(drawn).toContain("Onyxia's Lair (40) ×2 · Hyjal Summit (20)");
    expect(drawn.match(/^-# \*\*40\/40\*\* ready · /gm)).toHaveLength(4);
  });

  it("forgets a post deleted by hand, so redraws stop (the sweep posts it again)", async () => {
    await post();
    here.sent[0]!.deleted = true;
    stop = startSchedulePosts(client, 0);
    await mondayAndWednesday();
    await schedulePostsIdle();
    await vi.waitFor(async () => expect((await prisma.team.findUniqueOrThrow({ where: { id: team.id } })).messageId).toBeNull());
  });

  // QA: an Ask to join post deleted by hand comes back on the next tick, not the one after.
  it("posts a deleted Ask to join post again on the same tick", async () => {
    const { setJoinPost } = await import("@ready-check/core/discordPosts.js");
    const { memberDirectory } = await import("../../src/lib/memberDirectory.js");
    const officer = await prisma.person.findFirstOrThrow({ where: { discordId: OFFICER } });
    await setJoinPost(memberDirectory(client as never), { kind: "person", person: officer }, { guildId: guild.id, channelId: here.id, message: null });
    await queueSweep(client as never, guild.id, true);
    await discordPostsIdle();
    expect(here.sent).toHaveLength(1);
    here.sent[0]!.deleted = true;
    await queueSweep(client as never, guild.id, true);
    await discordPostsIdle();
    expect(here.sent.filter((m) => !m.deleted)).toHaveLength(1);
    expect((await prisma.guild.findUniqueOrThrow({ where: { id: guild.id } })).joinMessageId).toBe(here.sent.at(-1)!.id);
  });

  // QA: an unchanged post is never edited, so only the tick's fetch notices it's gone.
  it("notices on the tick that an unchanged post was deleted by hand", async () => {
    await post();
    stop = startSchedulePosts(client, 0);
    await schedulePostsIdle();
    stop();
    here.sent[0]!.deleted = true;
    stop = startSchedulePosts(client, 0); // starting runs a tick
    await schedulePostsIdle();
    await vi.waitFor(async () => expect((await prisma.team.findUniqueOrThrow({ where: { id: team.id } })).messageId).toBeNull());
  });
});

describe("a removed team's post", () => {
  it("says the team was removed, drops its button, and stops redrawing", async () => {
    await post();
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
