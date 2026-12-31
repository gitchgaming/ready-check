// Piece 5: the schedule post's read (schedulePostState), its counts and its
// nights, and how night times land on a clock change (the coordinator's
// defaults: a time that doesn't exist moves forward an hour, one that
// happens twice uses the first).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { setFeatures } from "@ready-check/core/features.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { addOneOffNight, addWeeklyNight, addWeeklyRaid, cancelRaid, nightStart, recordSchedulePost, schedulePostState, syncTeam } from "@ready-check/core/raidNights.js";
import type { Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeTeamMember, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const SERVER = "111111111111111111";
const NOW = new Date("2027-01-04T15:00:00Z"); // Monday 9:00 AM Central
let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let officer: Person;
const as = (person: Person): Actor => ({ kind: "person", person });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  officer = await makePerson({ discordId: "920000000000000010", displayName: "officer" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago" });
  await makeGuildRole(guild, officer, { roleId: "502", level: "OFFICER" });
  team = await makeForeverTeam(guild);
  directory = new FakeDirectory().join(SERVER, officer.discordId, ["502"]);
});
afterEach(() => vi.useRealTimers());

describe("night times on a clock change", () => {
  it("moves a time that doesn't exist forward an hour", () => {
    // 2027-03-14 2:30 AM doesn't happen in Chicago: clocks go from 2:00 to 3:00.
    expect(nightStart("America/Chicago", "2027-03-14", 2, 30).toISOString()).toBe("2027-03-14T08:30:00.000Z"); // 3:30 AM CDT
  });

  it("uses the first of a time that happens twice", () => {
    // 2027-11-07 1:30 AM happens twice: first in CDT (-5), then CST (-6).
    expect(nightStart("America/Chicago", "2027-11-07", 1, 30).toISOString()).toBe("2027-11-07T06:30:00.000Z");
  });

  it("does both for a one-off night and a weekly night's dated nights", async () => {
    vi.setSystemTime(new Date("2027-03-08T15:00:00Z"));
    const once = await addOneOffNight(directory, as(officer), { teamId: team.id, date: "2027-03-14", hour: 2, minute: 30 });
    expect(once.startsAt.toISOString()).toBe("2027-03-14T08:30:00.000Z");
    vi.setSystemTime(new Date("2027-11-01T15:00:00Z"));
    await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 7, hour: 1, minute: 30 });
    const nights = await prisma.raidNight.findMany({ where: { teamId: team.id, teamNightId: { not: null } }, orderBy: { startsAt: "asc" } });
    expect(nights.map((n) => n.startsAt.toISOString())).toContain("2027-11-07T06:30:00.000Z");
  });
});

describe("schedulePostState", () => {
  it("counts only approved, unforgotten Raiders and Trials with an active place", async () => {
    const add = async (n: number, over: Parameters<typeof makeTeamMember>[3] = {}, member: Parameters<typeof makeGuildMember>[2] = {}, person: Parameters<typeof makePerson>[0] = {}) => {
      const p = await makePerson({ discordId: `93000000000000000${n}`, displayName: `p${n}`, ...person });
      await makeGuildMember(guild, p, member);
      await makeTeamMember(team, p, p, over);
    };
    await add(1);
    await add(2);
    await add(3, { type: "TRIAL" });
    await add(4, { endedAt: new Date() });
    await add(5, {}, { status: "LEFT" });
    await add(6, {}, {}, { forgottenAt: new Date() });
    const s = (await schedulePostState(team.id))!;
    expect([s.raiders, s.trials]).toEqual([2, 1]);
  });

  it("links to the site only where the deployment and the guild both let raiders sign in", async () => {
    const linked = async () => (await schedulePostState(team.id))!.raidersSignIn;
    setFeatures({ raidersOnSite: true });
    try {
      expect(await linked()).toBe(false);
      await prisma.guild.update({ where: { id: guild.id }, data: { raidersSignIn: true } });
      expect(await linked()).toBe(true);
      setFeatures({ raidersOnSite: false });
      expect(await linked()).toBe(false);
    } finally {
      setFeatures();
    }
  });

  it("keeps tonight as Next Up while it runs, then moves on", async () => {
    const monday = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 1, hour: 19, minute: 0 });
    const tonight = new Date("2027-01-05T01:00:00Z");
    vi.setSystemTime(new Date(tonight.getTime() + (180 - 60) * 60_000));
    expect((await schedulePostState(team.id))!.next!.startsAt).toEqual(tonight);
    vi.setSystemTime(new Date(tonight.getTime() + (180 + 1) * 60_000));
    await syncTeam(team.id);
    const s = (await schedulePostState(team.id))!;
    expect(s.next!.startsAt).toEqual(new Date("2027-01-12T01:00:00Z"));
    expect(s.next!.weekly).toBe(true);
    expect(monday.id).toBeTruthy();
  });

  it("lists each night's raids biggest first, with cancelled ones marked", async () => {
    const monday = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 1, hour: 19, minute: 0 });
    await addWeeklyRaid(directory, as(officer), { teamNightId: monday.id, instance: "BARROW", size: 10 });
    await addWeeklyRaid(directory, as(officer), { teamNightId: monday.id, instance: "ONY", size: 40 });
    const s0 = (await schedulePostState(team.id))!;
    const ony = await prisma.raid.findFirstOrThrow({ where: { raidNightId: s0.next!.id, instance: "BARROW" } });
    await cancelRaid(directory, as(officer), ony.id);
    const s = (await schedulePostState(team.id))!;
    expect(s.next!.raids).toEqual([
      { instance: "ONY", size: 40, title: null, number: null, cancelled: false },
      { instance: "BARROW", size: 10, title: null, number: null, cancelled: true },
    ]);
  });

  it("is undefined for a removed team, and only an officer records a post", async () => {
    const raider = await makePerson({ discordId: "920000000000000011", displayName: "raider" });
    await makeGuildMember(guild, raider);
    directory.join(SERVER, raider.discordId);
    await expect(recordSchedulePost(directory, as(raider), { teamId: team.id, channelId: "1", messageId: "2" })).rejects.toThrow();
    expect(await recordSchedulePost(directory, as(officer), { teamId: team.id, channelId: "1", messageId: "2" })).toEqual({ channelId: null, messageId: null });
    expect(await recordSchedulePost(directory, as(officer), { teamId: team.id, channelId: "3", messageId: "4" })).toEqual({ channelId: "1", messageId: "2" });
    await prisma.team.update({ where: { id: team.id }, data: { removedAt: new Date() } });
    expect(await schedulePostState(team.id)).toBeUndefined();
  });
});
