// Piece 4: raid nights and raids. Weekly nights and raids, the sync (ported
// from v0.7.0's, with its "never delete a generated raid"), one-offs, moving
// a raid within its lockout week, cancelling and restoring, and the schema's
// own rules (same team, same week, made once).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DateTime } from "luxon";
import { prisma } from "@ready-check/core/db.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { AccessDenied } from "@ready-check/core/accessControl.js";
import {
  setWeeklyRaidTitle,
  weeklyNights,
  addOneOffNight,
  addOneOffRaid,
  addWeeklyNight,
  addWeeklyRaid,
  cancelNight,
  cancelRaid,
  moveRaid,
  raidRefusal,
  removeOneOffNight,
  removeOneOffRaid,
  removeWeeklyNight,
  removeWeeklyRaid,
  restoreNight,
  syncTeam,
  teamSchedule,
  weekStartOf,
  WEEKS_AHEAD,
} from "@ready-check/core/raidNights.js";
import type { Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const SERVER = "111111111111111111";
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

// Monday 2027-01-04 09:00 Central: the tests' "now". Its lockout week began
// Tuesday 2026-12-29 15:00 UTC.
const NOW = new Date("2027-01-04T15:00:00Z");

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  officer = await makePerson({ discordId: "920000000000000010", displayName: "officer" });
  raider = await makePerson({ discordId: "920000000000000011", displayName: "raider" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago" });
  await makeGuildRole(guild, officer, { roleId: "502", level: "OFFICER" });
  await makeGuildMember(guild, raider);
  team = await makeForeverTeam(guild);
  directory = new FakeDirectory().join(SERVER, officer.discordId, ["502"]).join(SERVER, raider.discordId);
});

afterEach(() => vi.useRealTimers());

/** A week's night on a weekday, in guild time. A lockout week runs Tuesday to Monday, so Wednesday comes before Monday. */
function on<N extends { startsAt: Date }>(week: { nights: N[] }, weekday: number): N {
  const night = week.nights.find((n) => DateTime.fromJSDate(n.startsAt).setZone("America/Chicago").weekday === weekday);
  if (!night) throw new Error(`No night on weekday ${weekday}`);
  return night;
}

/** Monday 7 PM with the 40 and the 10, Wednesday 7 PM with the 20: the owner's example. */
async function mondayAndWednesday() {
  const monday = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 1, hour: 19, minute: 0 });
  const wednesday = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 3, hour: 19, minute: 0 });
  const forty = await addWeeklyRaid(directory, as(officer), { teamNightId: monday.id, instance: "ONY", size: 40 });
  await addWeeklyRaid(directory, as(officer), { teamNightId: monday.id, instance: "BARROW", size: 10 });
  await addWeeklyRaid(directory, as(officer), { teamNightId: wednesday.id, instance: "HYJAL", size: 20 });
  return { monday, wednesday, forty };
}

describe("the lockout week", () => {
  it("starts at the guild's weekly reset, Tuesday 15:00 UTC by default", () => {
    expect(weekStartOf(guild, NOW).toISOString()).toBe("2026-12-29T15:00:00.000Z");
    expect(weekStartOf(guild, new Date("2027-01-05T14:59:00Z")).toISOString()).toBe("2026-12-29T15:00:00.000Z");
    expect(weekStartOf(guild, new Date("2027-01-05T15:00:00Z")).toISOString()).toBe("2027-01-05T15:00:00.000Z");
  });
});

describe("weekly nights, raids and the sync", () => {
  it("makes the coming weeks' nights with their default raids", async () => {
    await mondayAndWednesday();
    const schedule = await teamSchedule(directory, as(officer), team.id);
    expect(schedule.weeks).toHaveLength(WEEKS_AHEAD);
    // This lockout week (Tuesday to Monday) has only tonight left: the 40 and the 10.
    const [first, second] = schedule.weeks;
    expect(first!.nights.map((n) => n.raids.map((r) => `${r.instance} ${r.size}`))).toEqual([["ONY 40", "BARROW 10"]]);
    expect(first!.nights[0]!.startsAt.toISOString()).toBe("2027-01-05T01:00:00.000Z");
    // The next starts on Wednesday (the 20), then Monday.
    expect(second!.nights.map((n) => n.raids.map((r) => `${r.instance} ${r.size}`))).toEqual([["HYJAL 20"], ["ONY 40", "BARROW 10"]]);
    const counts = schedule.weeks.map((w) => w.nights.length);
    expect(counts).toEqual([1, 2, 2, 2]);
    expect(await prisma.raidNight.count()).toBe(counts.reduce((a, b) => a + b, 0));
  });

  it("is idempotent, and audits only when it makes something", async () => {
    await mondayAndWednesday();
    const before = await prisma.raid.count();
    const syncs = await prisma.auditLog.count({ where: { action: "raid.sync" } });
    expect(await syncTeam(team.id)).toEqual({ nights: 0, raids: 0 });
    expect(await prisma.raid.count()).toBe(before);
    expect(await prisma.auditLog.count({ where: { action: "raid.sync" } })).toBe(syncs);
  });

  it("as the weeks go by, makes the next ones and keeps the old", async () => {
    await mondayAndWednesday();
    const before = await prisma.raidNight.count();
    vi.setSystemTime(new Date("2027-01-12T16:00:00Z"));
    const made = await syncTeam(team.id);
    expect(made.nights).toBeGreaterThan(0);
    expect(await prisma.raidNight.count()).toBe(before + made.nights);
  });

  it("keeps the local time across daylight saving", async () => {
    vi.setSystemTime(new Date("2027-03-02T00:00:00Z"));
    await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 1, hour: 19, minute: 0 });
    const nights = await prisma.raidNight.findMany({ orderBy: { startsAt: "asc" } });
    const local = nights.map((n) => DateTime.fromJSDate(n.startsAt).setZone("America/Chicago").toFormat("ccc HH:mm"));
    expect(new Set(local)).toEqual(new Set(["Mon 19:00"]));
    // 2027-03-14 is the change: the moment moves by an hour, the local time doesn't.
    expect(nights.map((n) => n.startsAt.toISOString())).toContain("2027-03-09T01:00:00.000Z");
    expect(nights.map((n) => n.startsAt.toISOString())).toContain("2027-03-16T00:00:00.000Z");
  });

  it("refuses a night twice, a bad time, an unknown instance or size, and anyone but officers", async () => {
    await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 1, hour: 19, minute: 0 });
    expect(await refused(addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 1, hour: 19, minute: 0 }))).toBe("night_taken");
    expect(await refused(addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 8, hour: 19, minute: 0 }))).toBe("bad_input");
    expect(await refused(addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 2, hour: 24, minute: 0 }))).toBe("bad_input");
    const night = await prisma.teamNight.findFirstOrThrow();
    expect(await refused(addWeeklyRaid(directory, as(officer), { teamNightId: night.id, instance: "KARA", size: 10 }))).toBe("bad_input");
    expect(await refused(addWeeklyRaid(directory, as(officer), { teamNightId: night.id, instance: "ONY", size: 25 }))).toBe("bad_input");
    // WoW Forever's raids each have one size: a retired Vanilla raid or another size is refused, and no size takes the raid's own.
    expect(await refused(addWeeklyRaid(directory, as(officer), { teamNightId: night.id, instance: "MC", size: 40 }))).toBe("bad_input");
    expect(await refused(addWeeklyRaid(directory, as(officer), { teamNightId: night.id, instance: "ONY", size: 10 }))).toBe("bad_input");
    expect(await addWeeklyRaid(directory, as(officer), { teamNightId: night.id, instance: "HYJAL" })).toMatchObject({ instance: "HYJAL", size: 20 });
    expect(await refused(addWeeklyNight(directory, as(raider), { teamId: team.id, weekday: 2, hour: 19, minute: 0 }))).toBe("access");
    expect(await refused(teamSchedule(directory, as(raider), team.id))).toBe("access");
  });

  it("removing a weekly raid removes the raids it made that haven't started, and the sync never brings them back", async () => {
    const { forty } = await mondayAndWednesday();
    const made = await prisma.raid.count({ where: { teamRaidId: forty.id } });
    expect(await removeWeeklyRaid(directory, as(officer), forty.id)).toEqual({ raids: made });
    await syncTeam(team.id);
    expect(await prisma.raid.count({ where: { teamRaidId: forty.id, removedAt: null } })).toBe(0);
    expect(await prisma.raid.count({ where: { teamRaidId: forty.id, removedReason: "WEEKLY_REMOVED" } })).toBe(made);
  });

  it("removing a weekly night removes its weekly raids and coming nights, but keeps one that started", async () => {
    const { monday } = await mondayAndWednesday();
    // Tonight starts; then the night is removed.
    vi.setSystemTime(new Date("2027-01-05T02:00:00Z"));
    await removeWeeklyNight(directory, as(officer), monday.id);
    const left = await prisma.raidNight.findMany({ where: { teamNightId: monday.id, removedAt: null } });
    expect(left.map((n) => n.startsAt.toISOString())).toEqual(["2027-01-05T01:00:00.000Z"]);
    expect(await prisma.teamRaid.count({ where: { teamNightId: monday.id, removedAt: null } })).toBe(0);
    await syncTeam(team.id);
    expect(await prisma.raidNight.count({ where: { teamNightId: monday.id, removedAt: null } })).toBe(1);
  });
});

describe("moving a raid for one week", () => {
  it("moves the 40 to Wednesday for one lockout; other weeks keep their defaults", async () => {
    const { forty } = await mondayAndWednesday();
    const schedule = await teamSchedule(directory, as(officer), team.id);
    const week2 = schedule.weeks[1]!;
    const mon = on(week2, 1);
    const wed = on(week2, 3);
    const the40 = mon.raids.find((r) => r.instance === "ONY")!;
    await moveRaid(directory, as(officer), { raidId: the40.id, toNightId: wed.id });
    const after = await teamSchedule(directory, as(officer), team.id);
    expect(after.weeks[1]!.nights.map((n) => n.raids.map((r) => `${r.instance} ${r.size}${r.moved ? " moved" : ""}`))).toEqual([["ONY 40 moved", "HYJAL 20"], ["BARROW 10"]]);
    expect(on(after.weeks[2]!, 1).raids.map((r) => r.instance)).toEqual(["ONY", "BARROW"]);
    // The sync doesn't make the 40 again on Monday that week.
    await syncTeam(team.id);
    expect(await prisma.raid.count({ where: { teamRaidId: forty.id, weekStart: week2.weekStart } })).toBe(1);
  });

  it("refuses another lockout week, another team's night, a cancelled night, a started night and the same night", async () => {
    await mondayAndWednesday();
    const s = await teamSchedule(directory, as(officer), team.id);
    const the40 = on(s.weeks[1]!, 1).raids[0]!;
    expect(await refused(moveRaid(directory, as(officer), { raidId: the40.id, toNightId: on(s.weeks[2]!, 3).id }))).toBe("other_week");
    expect(await refused(moveRaid(directory, as(officer), { raidId: the40.id, toNightId: on(s.weeks[1]!, 1).id }))).toBe("same_night");
    await cancelNight(directory, as(officer), on(s.weeks[1]!, 3).id);
    expect(await refused(moveRaid(directory, as(officer), { raidId: the40.id, toNightId: on(s.weeks[1]!, 3).id }))).toBe("night_cancelled");
    const other = await makeForeverTeam(guild, { name: "Alt Raid" });
    const elsewhere = await addOneOffNight(directory, as(officer), { teamId: other.id, date: "2027-01-13", hour: 19, minute: 0 });
    expect(await refused(moveRaid(directory, as(officer), { raidId: the40.id, toNightId: elsewhere.id }))).toBe("not_found");
    vi.setSystemTime(new Date("2027-01-05T02:00:00Z"));
    const tonight = s.weeks[0]!.nights[0]!.raids[0]!;
    expect(await refused(moveRaid(directory, as(officer), { raidId: tonight.id, toNightId: on(s.weeks[1]!, 3).id }))).toBe("started");
  });

  it("with no night that day, an officer adds a one-off night first", async () => {
    await mondayAndWednesday();
    const s = await teamSchedule(directory, as(officer), team.id);
    // Thursday 2027-01-07 is in the same lockout week as Monday 2027-01-11.
    const thursday = await addOneOffNight(directory, as(officer), { teamId: team.id, date: "2027-01-07", hour: 20, minute: 0 });
    const the40 = on(s.weeks[1]!, 1).raids[0]!;
    await moveRaid(directory, as(officer), { raidId: the40.id, toNightId: thursday.id });
    const after = await teamSchedule(directory, as(officer), team.id);
    expect(after.weeks[1]!.nights.map((n) => [n.weekly, n.raids.map((r) => r.instance)])).toEqual([
      [true, ["HYJAL"]],
      [false, ["ONY"]],
      [true, ["BARROW"]],
    ]);
  });

  it("the schema keeps a raid in its week and team, whatever core does", async () => {
    await mondayAndWednesday();
    const s = await teamSchedule(directory, as(officer), team.id);
    const the40 = on(s.weeks[1]!, 1).raids[0]!;
    await expect(prisma.raid.update({ where: { id: the40.id }, data: { raidNightId: on(s.weeks[2]!, 3).id } })).rejects.toThrow();
    const other = await makeForeverTeam(guild, { name: "Alt Raid" });
    const night = await addOneOffNight(directory, as(officer), { teamId: other.id, date: "2027-01-13", hour: 19, minute: 0 });
    await expect(prisma.raid.update({ where: { id: the40.id }, data: { raidNightId: night.id } })).rejects.toThrow();
    await expect(prisma.raid.update({ where: { id: the40.id }, data: { size: 25 } })).rejects.toThrow();
  });
});

describe("cancelling, restoring and one-offs", () => {
  it("cancelling a night shows its raids cancelled, and restoring brings them back; a raid cancels alone", async () => {
    await mondayAndWednesday();
    const s = await teamSchedule(directory, as(officer), team.id);
    const mon = on(s.weeks[1]!, 1);
    await cancelNight(directory, as(officer), mon.id);
    let after = await teamSchedule(directory, as(officer), team.id);
    expect(on(after.weeks[1]!, 1).cancelled).toBe(true);
    expect(on(after.weeks[1]!, 1).raids.every((r) => r.cancelled)).toBe(true);
    await restoreNight(directory, as(officer), mon.id);
    await cancelRaid(directory, as(officer), mon.raids[1]!.id);
    after = await teamSchedule(directory, as(officer), team.id);
    expect(on(after.weeks[1]!, 1).cancelled).toBe(false);
    expect(on(after.weeks[1]!, 1).raids.map((r) => r.cancelled)).toEqual([false, true]);
  });

  it("a one-off raid can be removed; a weekly one is cancelled instead; the agent can't remove", async () => {
    await mondayAndWednesday();
    const s = await teamSchedule(directory, as(officer), team.id);
    const wed = on(s.weeks[1]!, 3);
    const extra = await addOneOffRaid(directory, as(officer), { raidNightId: wed.id, instance: "HYJAL", size: 20 });
    const agent: Actor = { kind: "agent", officer };
    expect(await refused(removeOneOffRaid(directory, agent, extra.id))).toBe("access");
    expect(await refused(removeOneOffRaid(directory, as(officer), wed.raids[0]!.id))).toBe("weekly_only_cancel");
    await removeOneOffRaid(directory, as(officer), extra.id);
    expect((await prisma.raid.findUniqueOrThrow({ where: { id: extra.id } })).removedReason).toBe("REMOVED");
  });

  it("a one-off night can be removed while it holds no raid; a weekly one only cancelled", async () => {
    await mondayAndWednesday();
    const night = await addOneOffNight(directory, as(officer), { teamId: team.id, date: "2027-01-08", hour: 20, minute: 0 });
    const raid = await addOneOffRaid(directory, as(officer), { raidNightId: night.id, instance: "ONY", size: 40 });
    expect(await refused(removeOneOffNight(directory, as(officer), night.id))).toBe("night_has_raids");
    await removeOneOffRaid(directory, as(officer), raid.id);
    await removeOneOffNight(directory, as(officer), night.id);
    const s = await teamSchedule(directory, as(officer), team.id);
    expect(await refused(removeOneOffNight(directory, as(officer), on(s.weeks[1]!, 3).id))).toBe("weekly_only_cancel");
    // A night with no raids shows as such (the doors draw "No raids planned").
    const empty = await addOneOffNight(directory, as(officer), { teamId: team.id, date: "2027-01-09", hour: 20, minute: 0 });
    const after = await teamSchedule(directory, as(officer), team.id);
    expect(after.weeks[1]!.nights.find((n) => n.id === empty.id)!.raids).toEqual([]);
  });

  it("refuses a one-off night in the past, or at a time another night takes", async () => {
    await mondayAndWednesday();
    expect(await refused(addOneOffNight(directory, as(officer), { teamId: team.id, date: "2027-01-03", hour: 19, minute: 0 }))).toBe("started");
    expect(await refused(addOneOffNight(directory, as(officer), { teamId: team.id, date: "2027-01-06", hour: 19, minute: 0 }))).toBe("night_taken");
    expect(await refused(addOneOffNight(directory, as(officer), { teamId: team.id, date: "2027-02-30", hour: 19, minute: 0 }))).toBe("bad_input");
  });

  it("every change is audited with ids only", async () => {
    await mondayAndWednesday();
    const s = await teamSchedule(directory, as(officer), team.id);
    await moveRaid(directory, as(officer), { raidId: on(s.weeks[1]!, 1).raids[0]!.id, toNightId: on(s.weeks[1]!, 3).id });
    const row = await prisma.auditLog.findFirstOrThrow({ where: { action: "raid.move" } });
    expect(row.guildId).toBe(guild.id);
    expect(JSON.stringify(row.change)).not.toMatch(/Ascend|Molten|officer/);
  });
});

describe("raid titles", () => {
  it("numbers two untitled raids of one kind on a night, and a title takes the coming weeks along", async () => {
    const wed = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 3, hour: 20, minute: 0 });
    const first = await addWeeklyRaid(directory, as(officer), { teamNightId: wed.id, instance: "BARROW" });
    // Raids on a night are in the order they were added; two in the same millisecond would be in either order.
    await new Promise((resolve) => setTimeout(resolve, 5));
    await addWeeklyRaid(directory, as(officer), { teamNightId: wed.id, instance: "BARROW", title: "  Alt   group " });
    let view = await weeklyNights(directory, as(officer), team.id);
    expect(view.nights[0]!.raids.map((r) => r.name)).toEqual(["Barrow Deeps", "Alt group"]);
    expect((await prisma.raid.findMany({ where: { teamId: team.id, title: "Alt group" } })).length).toBeGreaterThan(0);

    await setWeeklyRaidTitle(directory, as(officer), { teamRaidId: (await prisma.teamRaid.findFirstOrThrow({ where: { title: "Alt group" } })).id, title: "" });
    view = await weeklyNights(directory, as(officer), team.id);
    expect(view.nights[0]!.raids.map((r) => r.name)).toEqual(["Barrow Deeps 1", "Barrow Deeps 2"]);
    expect(await prisma.raid.count({ where: { teamId: team.id, title: { not: null } } })).toBe(0);

    await setWeeklyRaidTitle(directory, as(officer), { teamRaidId: first.id, title: "Main group" });
    const dated = await prisma.raid.findMany({ where: { teamRaidId: first.id } });
    expect(dated.every((r) => r.title === "Main group")).toBe(true);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "raid.weeklyRaid.title" }, orderBy: { at: "desc" } });
    expect(JSON.stringify(audit)).not.toContain("Main group");
  });

  it("refuses a title that's too long or holds control characters, and a raider", async () => {
    const wed = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 3, hour: 20, minute: 0 });
    expect(await refused(addWeeklyRaid(directory, as(officer), { teamNightId: wed.id, instance: "BARROW", title: "x".repeat(41) }))).toBe("bad_input");
    expect(await refused(addWeeklyRaid(directory, as(officer), { teamNightId: wed.id, instance: "BARROW", title: "a\u0007b" }))).toBe("bad_input");
    const raid = await addWeeklyRaid(directory, as(officer), { teamNightId: wed.id, instance: "BARROW" });
    await expect(setWeeklyRaidTitle(directory, as(raider), { teamRaidId: raid.id, title: "Mine" })).rejects.toThrow();
  });
});
