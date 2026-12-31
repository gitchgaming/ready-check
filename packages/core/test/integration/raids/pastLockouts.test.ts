// Lockout planning, step 4: the lockouts gone by, with who was on the team
// then, and moving a weekly raid's usual night from the next lockout on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { addRaid, addWeeklyNight, addWeeklyRaid, cancelNight, moveWeeklyRaid, raidRefusal, removeWeeklyNight, removeWeeklyRaid, syncTeam } from "@ready-check/core/raidNights.js";
import { moveRaid } from "@ready-check/core/raidMoves.js";
import { setRaidResult } from "@ready-check/core/raidResults.js";
import { comingNightsFor, nightPage, pastLockouts, schedulePage } from "@ready-check/core/schedulePage.js";
import type { Guild, Person, RaidNight, Team, TeamNight, TeamRaid } from "@ready-check/core/generated/prisma/client.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeTeamMember, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const SERVER = "111111111111111111";
const WEEK = 7 * 86_400_000;
const NOW = new Date("2027-01-05T16:00:00Z"); // Tuesday 10:00 AM Central, an hour into the lockout
const after = (weeks: number, ms = 0) => vi.setSystemTime(new Date(NOW.getTime() + weeks * WEEK + ms));
let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let officer: Actor;
let outsider: Actor;
let wed: TeamNight;
let mon: TeamNight;
let hyjal: TeamRaid;

const past = (before?: string) => pastLockouts(directory, officer, { teamId: team.id, before });
const nights = (weekly: TeamNight) => prisma.raidNight.findMany({ where: { teamNightId: weekly.id }, orderBy: { startsAt: "asc" } });
const raids = (weekly: TeamRaid) => prisma.raid.findMany({ where: { teamRaidId: weekly.id, removedAt: null }, orderBy: { weekStart: "asc" }, include: { night: true } });
const refused = async (p: Promise<unknown>) => p.then(() => "passed", (err) => raidRefusal(err) ?? (err instanceof AccessDenied ? "access" : String(err)));

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  const person: Person = await makePerson({ discordId: "920000000000000010", displayName: "officer" });
  const other: Person = await makePerson({ discordId: "920000000000000019", displayName: "other" });
  officer = { kind: "person", person };
  outsider = { kind: "person", person: other };
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago" });
  await makeGuildRole(guild, person, { roleId: "501", level: "GUILD_LEADER" });
  team = await makeForeverTeam(guild);
  directory = new FakeDirectory().join(SERVER, person.discordId, ["501"]).join(SERVER, other.discordId);
  wed = await addWeeklyNight(directory, officer, { teamId: team.id, weekday: 3, hour: 20, minute: 0 });
  mon = await addWeeklyNight(directory, officer, { teamId: team.id, weekday: 1, hour: 20, minute: 0 });
  hyjal = await addWeeklyRaid(directory, officer, { teamNightId: wed.id, instance: "HYJAL" });
  after(0, 1000); // raids added at once are numbered by id
  await addWeeklyRaid(directory, officer, { teamNightId: mon.id, instance: "HYJAL" });
});
afterEach(() => vi.useRealTimers());

async function place(name: string, addedAt: Date, endedAt: Date | null = null) {
  const person = await makePerson({ discordId: `9200000000000001${name}`, displayName: name });
  await makeGuildMember(guild, person);
  const row = await makeTeamMember(team, person);
  return prisma.teamMember.update({ where: { id: row.id }, data: { addedAt, ...(endedAt ? { endedAt, endReason: "REMOVED_FROM_TEAM" } : {}) } });
}

describe("Past", () => {
  it("is empty in the team's first lockout, and never holds the one that's on", async () => {
    expect(await past()).toEqual({ weeks: [], older: 0 });
    after(1);
    const page = await past();
    expect(page.weeks.map((w) => [w.weekStart.toISOString(), w.nights.length, w.raids.length])).toEqual([["2027-01-05T15:00:00.000Z", 2, 2]]);
    expect(page.older).toBe(0);
  });

  it("four lockouts at a time, newest first, back to the first night", async () => {
    for (let w = 1; w <= 5; w++) {
      after(w);
      await syncTeam(team.id);
    }
    after(6);
    const first = await past();
    expect(first.weeks.map((w) => w.weekStart.toISOString().slice(0, 10))).toEqual(["2027-02-09", "2027-02-02", "2027-01-26", "2027-01-19"]);
    expect(first.older).toBe(2);
    const second = await past(first.weeks.at(-1)!.weekStart.toISOString());
    expect(second.weeks.map((w) => w.weekStart.toISOString().slice(0, 10))).toEqual(["2027-01-12", "2027-01-05"]);
    expect(second.older).toBe(0);
    // Junk, or a time still to come, starts at the newest.
    expect((await past("nope")).weeks).toHaveLength(4);
    for (const junk of ["-271821-04-20T00:00:00Z", "-010000-01-01T00:00:00Z", "+275760-09-13T00:00:00Z"]) expect((await past(junk)).weeks).toHaveLength(4);
    expect((await past("2030-01-01T00:00:00Z")).weeks[0]!.weekStart).toEqual(first.weeks[0]!.weekStart);
  });

  it("keeps results, which can still be corrected, with no other controls", async () => {
    const [night] = await nights(wed);
    const [raid] = await raids(hyjal);
    after(0, 2 * 86_400_000);
    await setRaidResult(directory, officer, { raidId: raid!.id, raidNightId: night!.id, bossesDown: 9 });
    after(2);
    const week = async () => (await past()).weeks.at(-1)!;
    expect((await week()).raids.find((r) => r.id === raid!.id)).toMatchObject({ state: "NOT_FINISHED", down: 9, controls: null });
    await setRaidResult(directory, officer, { raidId: raid!.id, raidNightId: night!.id, bossesDown: 13 });
    expect((await week()).raids.find((r) => r.id === raid!.id)).toMatchObject({ state: "CLEARED", down: 13 });
  });

  it("counts who was on the team when each night started, not who is now", async () => {
    const [night] = (await nights(wed)) as [RaidNight];
    const old = new Date("2026-12-01T00:00:00Z");
    const stayed = await place("31", old);
    const left = await place("32", old, new Date(night.startsAt.getTime() + WEEK));
    await place("33", old, new Date(night.startsAt.getTime() - 1000));
    await place("34", new Date(night.startsAt.getTime() + 1000));
    await prisma.nightMark.create({ data: { guildId: guild.id, teamId: team.id, raidNightId: night.id, teamMemberId: left.id, personId: left.personId, mark: "NO_SHOW" } });
    after(2);
    const shown = (await past()).weeks.at(-1)!.nights.find((n) => n.id === night.id)!;
    expect(shown).toMatchObject({ counts: { in: 2, out: 0 }, noShows: 1 });
    const page = await nightPage(directory, officer, { raidNightId: night.id });
    expect(page.people.map((p) => [p.teamMemberId, p.left]).sort()).toEqual([[stayed.id, false], [left.id, true]].sort());
    // The coming nights count today's team.
    const coming = (await schedulePage(directory, officer, team.id)).weeks.flatMap((w) => w.nights).filter((n) => !n.started);
    expect(coming.length === 0 || coming.every((n) => n.counts.in === 2 && n.noShows === undefined)).toBe(true);
    // Home counts a night that's still on the same way.
    vi.setSystemTime(new Date(night.startsAt.getTime() + 3600_000));
    await prisma.teamMember.update({ where: { id: left.id }, data: { endedAt: new Date(night.startsAt.getTime() + 60_000) } });
    expect((await comingNightsFor({ id: stayed.id, teamId: team.id }, guild.id, 1))[0]).toMatchObject({ id: night.id, counts: { in: 2, out: 0 } });
    // Taken off and added back: a new place, so the old one's answer is fixed, but they haven't left.
    await makeTeamMember(team, await prisma.person.findUniqueOrThrow({ where: { id: left.personId } }));
    expect((await nightPage(directory, officer, { raidNightId: night.id })).people.find((p) => p.teamMemberId === left.id)).toMatchObject({ left: false, placeEnded: true });
  });

  it("leaves out a forgotten person, and a place whose Add was undone", async () => {
    const [night] = (await nights(wed)) as [RaidNight];
    const old = new Date("2026-12-01T00:00:00Z");
    const stayed = await place("41", old);
    const gone = await place("42", old);
    const undone = await place("43", old, new Date(night.startsAt.getTime() + 3600_000));
    await prisma.teamMember.update({ where: { id: undone.id }, data: { endReason: "ADD_UNDONE" } });
    // Ended with no reason on record: they were still there that night.
    const noReason = await place("44", old, new Date(night.startsAt.getTime() + WEEK));
    await prisma.teamMember.update({ where: { id: noReason.id }, data: { endReason: null } });
    for (const p of [gone, undone]) await prisma.nightMark.create({ data: { guildId: guild.id, teamId: team.id, raidNightId: night.id, teamMemberId: p.id, personId: p.personId, mark: "NO_SHOW" } });
    await prisma.person.update({ where: { id: gone.personId }, data: { forgottenAt: NOW } });
    after(2);
    expect((await past()).weeks.at(-1)!.nights.find((n) => n.id === night.id)).toMatchObject({ counts: { in: 2, out: 0 }, noShows: 0 });
    const page = await nightPage(directory, officer, { raidNightId: night.id });
    expect(page.people.map((p) => p.teamMemberId).sort()).toEqual([stayed.id, noReason.id].sort());
  });

  it("needs night.view", async () => {
    await expect(pastLockouts(directory, outsider, { teamId: team.id })).rejects.toBeInstanceOf(AccessDenied);
  });
});

describe("moving a raid's usual night", () => {
  const move = (raid = hyjal, to = mon) => moveWeeklyRaid(directory, officer, { teamRaidId: raid.id, toTeamNightId: to.id });

  it("from the next lockout on: this one stays as planned, and doesn't read as moved", async () => {
    await move();
    const made = await raids(hyjal);
    expect(made.map((r) => r.night.teamNightId)).toEqual([wed.id, mon.id, mon.id, mon.id]);
    const page = await schedulePage(directory, officer, team.id);
    expect(page.weekly.map((w) => w.raids.length)).toEqual([0, 2]);
    const [now, next] = page.weeks.map((w) => w.raids.find((r) => made.some((m) => m.id === r.id))!);
    expect(now).toMatchObject({ usual: 3, movedFrom: null });
    expect(next).toMatchObject({ usual: 1, movedFrom: null });
    // A later sync makes the next lockout's on its new night.
    after(1);
    await syncTeam(team.id);
    expect((await raids(hyjal)).at(-1)!.night.teamNightId).toBe(mon.id);
  });

  it("and back again", async () => {
    await move();
    await move(hyjal, wed);
    expect((await raids(hyjal)).map((r) => [r.night.teamNightId, r.teamNightId])).toEqual(Array(4).fill([wed.id, wed.id]));
  });

  it("leaves one an officer moved by hand, now away from its new usual night", async () => {
    await addRaid(directory, officer, { teamId: team.id, date: "2027-01-16", hour: 20, minute: 0, instance: "BARROW", kind: "OFF_NIGHT" });
    const sat = await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id, kind: "OFF_NIGHT" } });
    const [, second] = await raids(hyjal);
    await moveRaid(directory, officer, { raidId: second!.id, toNightId: sat.id });
    await move();
    expect((await raids(hyjal)).map((r) => r.night.teamNightId)).toEqual([wed.id, null, mon.id, mon.id]);
    const shown = (await schedulePage(directory, officer, team.id)).weeks[1]!.raids.find((r) => r.id === second!.id)!;
    expect(shown).toMatchObject({ usual: 1, now: { nightId: sat.id } });
  });

  it("numbers the later lockouts by the new plan and leaves this one's", async () => {
    // Two Hyjal Summits: Wednesday's is 1. Moving Monday's to Wednesday keeps it 2; moving Wednesday's to Monday keeps the order added.
    const before = (await raids(hyjal)).map((r) => r.number);
    expect(before).toEqual([1, 1, 1, 1]);
    after(0, 2000);
    const later = await addWeeklyRaid(directory, officer, { teamNightId: wed.id, instance: "HYJAL" });
    expect((await raids(later)).map((r) => r.number)).toEqual([2, 2, 2, 2]);
    await move();
    expect((await raids(hyjal)).map((r) => r.number)).toEqual([1, 2, 2, 2]);
    expect((await raids(later)).map((r) => r.number)).toEqual([2, 1, 1, 1]);
  });

  it("onto a cancelled date it waits for a night", async () => {
    const [, second] = await nights(mon);
    await cancelNight(directory, officer, second!.id);
    await move();
    const shown = (await schedulePage(directory, officer, team.id)).weeks[1]!.raids.find((r) => r.usual === 1 && r.now === null);
    expect(shown).toBeDefined();
  });

  it("removing the old night afterwards keeps the raid, and this lockout's", async () => {
    await move();
    await removeWeeklyNight(directory, officer, wed.id);
    expect((await raids(hyjal)).map((r) => r.night.teamNightId)).toEqual([wed.id, mon.id, mon.id, mon.id]);
    await removeWeeklyRaid(directory, officer, hyjal.id);
    expect(await raids(hyjal)).toEqual([]);
  });

  it("never adds one to this lockout, for a raid added after its night", async () => {
    vi.setSystemTime(new Date("2027-01-08T16:00:00Z")); // Friday, Wednesday's night gone
    const late = await addWeeklyRaid(directory, officer, { teamNightId: wed.id, instance: "BARROW" });
    await move(late);
    await syncTeam(team.id);
    expect((await raids(late)).map((r) => [r.weekStart.toISOString().slice(0, 10), r.night.teamNightId])).toEqual(["2027-01-12", "2027-01-19", "2027-01-26"].map((w) => [w, mon.id]));
  });

  it("removing the new night leaves this lockout's raid, waiting or moved onto it", async () => {
    const [night] = await nights(wed);
    const [raid] = await raids(hyjal);
    await move();
    await cancelNight(directory, officer, night!.id);
    await removeWeeklyNight(directory, officer, mon.id);
    expect((await raids(hyjal)).map((r) => r.id)).toEqual([raid!.id]);
  });

  it("removing the new night keeps it too once this lockout's raid was moved there by hand", async () => {
    const [raid] = await raids(hyjal);
    const [monday] = await nights(mon);
    await move();
    await moveRaid(directory, officer, { raidId: raid!.id, toNightId: monday!.id });
    await removeWeeklyNight(directory, officer, mon.id);
    expect((await raids(hyjal)).map((r) => [r.id, r.raidNightId])).toEqual([[raid!.id, monday!.id]]);
    expect((await prisma.raidNight.findUniqueOrThrow({ where: { id: monday!.id } })).removedAt).toBeNull();
  });

  it("refuses a full night, a removed one, another team's, and anyone who isn't an officer; the same night is nothing", async () => {
    await move(hyjal, wed);
    expect(await prisma.auditLog.count({ where: { action: "raid.weeklyRaid.move" } })).toBe(0);
    const team2 = await makeForeverTeam(guild, { name: "Alt" });
    const theirs = await addWeeklyNight(directory, officer, { teamId: team2.id, weekday: 4, hour: 20, minute: 0 });
    expect(await refused(move(hyjal, theirs))).toBe("not_found");
    expect(await refused(moveWeeklyRaid(directory, officer, { teamRaidId: hyjal.id, toTeamNightId: "junk" }))).toBe("not_found");
    expect(await refused(moveWeeklyRaid(directory, outsider, { teamRaidId: hyjal.id, toTeamNightId: mon.id }))).toBe("access");
    for (let i = 0; i < 11; i++) await addWeeklyRaid(directory, officer, { teamNightId: mon.id, instance: "BARROW" });
    expect(await refused(move())).toBe("too_many_raids");
    const sun = await addWeeklyNight(directory, officer, { teamId: team.id, weekday: 7, hour: 20, minute: 0 });
    await removeWeeklyNight(directory, officer, sun.id);
    expect(await refused(move(hyjal, sun))).toBe("not_found");
  });

  it("a weekly raid always has its usual night, and one added by hand never (raid_usual_night)", async () => {
    const [raid] = await raids(hyjal);
    await expect(prisma.raid.update({ where: { id: raid!.id }, data: { teamNightId: null } })).rejects.toThrow(/raid_usual_night/);
    await expect(prisma.raid.update({ where: { id: raid!.id }, data: { teamRaidId: null } })).rejects.toThrow(/raid_usual_night/);
  });
});
