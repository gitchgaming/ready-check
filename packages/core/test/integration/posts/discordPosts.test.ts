// Discord posts: officers choose where the bot posts a team's schedule and
// the guild's Ask to join post; a changed channel retires the old post, the
// message's words stay out of AuditLog, and the bot's records only land
// while that channel is still the chosen one.
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import {
  dropRetiredPost,
  postsToKeep,
  recordBotJoinPost,
  recordBotSchedulePost,
  repostJoinPost,
  repostSchedulePost,
  retiredPosts,
  schedulePostsBelowJoin,
  setJoinPost,
  setSchedulePostChannel,
} from "@ready-check/core/discordPosts.js";
import { forgetSchedulePost, raidRefusal } from "@ready-check/core/raidNights.js";
import type { Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const SERVER = "111111111111111111";
const CHANNEL_A = "300000000000000001";
const CHANNEL_B = "300000000000000002";
let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let officer: Person;
let raider: Person;
const as = (person: Person): Actor => ({ kind: "person", person });
const refused = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return raidRefusal(err) ?? (err instanceof AccessDenied ? "access" : String(err));
  }
  return "passed";
};

beforeEach(async () => {
  await resetForever();
  officer = await makePerson({ discordId: "920000000000000010", displayName: "officer" });
  raider = await makePerson({ discordId: "920000000000000011", displayName: "raider" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago" });
  await makeGuildRole(guild, officer, { roleId: "502", level: "OFFICER" });
  await makeGuildMember(guild, raider);
  team = await makeForeverTeam(guild);
  directory = new FakeDirectory().join(SERVER, officer.discordId, ["502"]).join(SERVER, raider.discordId);
});

describe("the schedule post", () => {
  it("an officer picks a channel; the bot owes a post until it records one there", async () => {
    await setSchedulePostChannel(directory, as(officer), { teamId: team.id, channelId: CHANNEL_A });
    expect(await postsToKeep(guild.id)).toEqual([{ kind: "schedule", teamId: team.id, serverId: SERVER, channelId: CHANNEL_A }]);
    expect(await recordBotSchedulePost(team.id, CHANNEL_B, "400000000000000001")).toBe(false); // not the chosen channel
    expect(await recordBotSchedulePost(team.id, CHANNEL_A, "400000000000000001")).toBe(true);
    expect(await recordBotSchedulePost(team.id, CHANNEL_A, "400000000000000002")).toBe(false); // already posted
    expect(await postsToKeep(guild.id)).toEqual([]);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "team.post" } });
    expect(audit.change).toEqual({ after: { channel: "set" } });
  });

  it("a new channel retires the old post; picking the same one changes nothing", async () => {
    await setSchedulePostChannel(directory, as(officer), { teamId: team.id, channelId: CHANNEL_A });
    await recordBotSchedulePost(team.id, CHANNEL_A, "400000000000000001");
    await setSchedulePostChannel(directory, as(officer), { teamId: team.id, channelId: CHANNEL_B });
    await setSchedulePostChannel(directory, as(officer), { teamId: team.id, channelId: CHANNEL_B });
    const retired = await retiredPosts();
    expect(retired.map((r) => [r.serverId, r.channelId, r.messageId])).toEqual([[SERVER, CHANNEL_A, "400000000000000001"]]);
    expect(await prisma.team.findUniqueOrThrow({ where: { id: team.id } })).toMatchObject({ channelId: CHANNEL_B, messageId: null });
    expect(await prisma.auditLog.count({ where: { action: "team.post" } })).toBe(2);
    await dropRetiredPost(retired[0]!.id);
    expect(await retiredPosts()).toEqual([]);
  });

  it("a post deleted by hand is posted again: the channel stays chosen", async () => {
    await setSchedulePostChannel(directory, as(officer), { teamId: team.id, channelId: CHANNEL_A });
    await recordBotSchedulePost(team.id, CHANNEL_A, "400000000000000001");
    await forgetSchedulePost(team.id, "400000000000000001");
    expect(await postsToKeep(guild.id)).toHaveLength(1);
  });

  it("refuses a raider and a channel that isn't an id", async () => {
    expect(await refused(setSchedulePostChannel(directory, as(raider), { teamId: team.id, channelId: CHANNEL_A }))).toBe("access");
    expect(await refused(setSchedulePostChannel(directory, as(officer), { teamId: team.id, channelId: "general" }))).toBe("bad_input");
  });
});

describe("the Ask to join post", () => {
  it("keeps its message in AuditText only, and a new message alone keeps the post", async () => {
    await setJoinPost(directory, as(officer), { guildId: guild.id, channelId: CHANNEL_A, message: "  Raids **Wed** at 8.\nBe nice. " });
    expect(await recordBotJoinPost(guild.id, CHANNEL_A, "400000000000000009")).toBe(true);
    await setJoinPost(directory, as(officer), { guildId: guild.id, channelId: CHANNEL_A, message: "Raids Thursdays." });
    const saved = await prisma.guild.findUniqueOrThrow({ where: { id: guild.id } });
    expect(saved).toMatchObject({ joinChannelId: CHANNEL_A, joinMessage: "Raids Thursdays.", joinMessageId: "400000000000000009" });
    expect(await retiredPosts()).toEqual([]);
    const rows = await prisma.auditLog.findMany({ where: { action: "guild.joinPost" }, include: { texts: true } });
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows.map((r) => r.change))).not.toMatch(/Raids/);
    expect(rows.flatMap((r) => r.texts.map((t) => t.text))).toEqual(expect.arrayContaining(["Raids **Wed** at 8.\nBe nice.", "Raids Thursdays."]));
    expect(await postsToKeep(guild.id)).toEqual([
      { kind: "join", guildId: guild.id, guildName: "Ascend", serverId: SERVER, channelId: CHANNEL_A, messageId: "400000000000000009", message: "Raids Thursdays." },
    ]);
  });

  it("moving it retires the old post; none stops it", async () => {
    await setJoinPost(directory, as(officer), { guildId: guild.id, channelId: CHANNEL_A, message: null });
    await recordBotJoinPost(guild.id, CHANNEL_A, "400000000000000009");
    await setJoinPost(directory, as(officer), { guildId: guild.id, channelId: null, message: null });
    expect((await retiredPosts()).map((r) => r.messageId)).toEqual(["400000000000000009"]);
    expect(await postsToKeep(guild.id)).toEqual([]);
  });

  it("refuses a raider and a message too long", async () => {
    expect(await refused(setJoinPost(directory, as(raider), { guildId: guild.id, channelId: CHANNEL_A, message: null }))).toBe("access");
    expect(await refused(setJoinPost(directory, as(officer), { guildId: guild.id, channelId: CHANNEL_A, message: "x".repeat(1001) }))).toBe("bad_input");
  });
});

// Settings: Last posted and Repost (owner feedback, staging).
describe("Repost", () => {
  it("a schedule post records when it was posted; Repost retires it, so the bot posts a new one", async () => {
    await setSchedulePostChannel(directory, as(officer), { teamId: team.id, channelId: CHANNEL_A });
    // Nothing posted yet: nothing to repost.
    await repostSchedulePost(directory, as(officer), { teamId: team.id });
    expect(await prisma.auditLog.count({ where: { action: "team.repost" } })).toBe(0);
    expect(await recordBotSchedulePost(team.id, CHANNEL_A, "400000000000000001")).toBe(true);
    expect((await prisma.team.findUniqueOrThrow({ where: { id: team.id } })).postedAt).toBeInstanceOf(Date);
    expect(await refused(repostSchedulePost(directory, as(raider), { teamId: team.id }))).toBe("access");
    await repostSchedulePost(directory, as(officer), { teamId: team.id });
    const after = await prisma.team.findUniqueOrThrow({ where: { id: team.id } });
    expect([after.channelId, after.messageId, after.postedAt]).toEqual([CHANNEL_A, null, null]);
    expect((await retiredPosts()).map((r) => r.messageId)).toContain("400000000000000001");
    expect(await postsToKeep(guild.id)).toEqual([{ kind: "schedule", teamId: team.id, serverId: SERVER, channelId: CHANNEL_A }]);
    expect(await prisma.auditLog.count({ where: { action: "team.repost" } })).toBe(1);
  });

  it("the Ask to join post the same way", async () => {
    await setJoinPost(directory, as(officer), { guildId: guild.id, channelId: CHANNEL_B, message: null });
    expect(await recordBotJoinPost(guild.id, CHANNEL_B, "400000000000000009")).toBe(true);
    expect((await prisma.guild.findUniqueOrThrow({ where: { id: guild.id } })).joinPostedAt).toBeInstanceOf(Date);
    expect(await refused(repostJoinPost(directory, as(raider), { guildId: guild.id }))).toBe("access");
    await repostJoinPost(directory, as(officer), { guildId: guild.id });
    const after = await prisma.guild.findUniqueOrThrow({ where: { id: guild.id } });
    expect([after.joinChannelId, after.joinMessageId, after.joinPostedAt]).toEqual([CHANNEL_B, null, null]);
    expect((await retiredPosts()).map((r) => r.messageId)).toContain("400000000000000009");
    expect(await prisma.auditLog.count({ where: { action: "guild.joinRepost" } })).toBe(1);
  });
});

// The Ask to join post sits above the schedule posts in a shared channel (owner, 2026-12-30).
describe("schedulePostsBelowJoin", () => {
  it("retires a schedule post older than the Join post in its channel, once, so the bot posts it again below", async () => {
    await setSchedulePostChannel(directory, as(officer), { teamId: team.id, channelId: CHANNEL_A });
    expect(await recordBotSchedulePost(team.id, CHANNEL_A, "400000000000000001")).toBe(true);
    await setJoinPost(directory, as(officer), { guildId: guild.id, channelId: CHANNEL_A, message: null });
    // Join posts come first in the bot's list.
    expect((await postsToKeep(guild.id)).map((p) => p.kind)[0]).toBe("join");
    expect(await recordBotJoinPost(guild.id, CHANNEL_A, "400000000000000002")).toBe(true);
    expect(await schedulePostsBelowJoin(guild.id)).toBe(1);
    expect(await prisma.team.findUniqueOrThrow({ where: { id: team.id } })).toMatchObject({ messageId: null, postedAt: null });
    expect((await retiredPosts()).map((r) => r.messageId)).toContain("400000000000000001");
    // Posted again below: the order is right, so nothing moves.
    expect(await recordBotSchedulePost(team.id, CHANNEL_A, "400000000000000003")).toBe(true);
    expect(await schedulePostsBelowJoin(guild.id)).toBe(0);
  });

  it("leaves a schedule post alone in another channel, or already below", async () => {
    await setJoinPost(directory, as(officer), { guildId: guild.id, channelId: CHANNEL_A, message: null });
    expect(await recordBotJoinPost(guild.id, CHANNEL_A, "400000000000000005")).toBe(true);
    await setSchedulePostChannel(directory, as(officer), { teamId: team.id, channelId: CHANNEL_B });
    expect(await recordBotSchedulePost(team.id, CHANNEL_B, "400000000000000001")).toBe(true);
    expect(await schedulePostsBelowJoin(guild.id)).toBe(0);
    await setSchedulePostChannel(directory, as(officer), { teamId: team.id, channelId: CHANNEL_A });
    expect(await recordBotSchedulePost(team.id, CHANNEL_A, "400000000000000009")).toBe(true);
    expect(await schedulePostsBelowJoin(guild.id)).toBe(0);
  });
});
