// Lockout planning, step 1: a raid's result per night it ran, closing and
// reopening, attendance that reads the runs, numbers kept across a lockout,
// and weekly removals that keep a raid that already ran.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import {
  addOneOffRaid,
  addWeeklyNight,
  addWeeklyRaid,
  cancelRaid,
  raidRefusal,
  removeOneOffRaid,
  removeWeeklyNight,
  removeWeeklyRaid,
  syncTeam,
  weeklyNights,
} from "@ready-check/core/raidNights.js";
import { closeRaid, isClosed, reopenRaid, resultOf, setRaidResult } from "@ready-check/core/raidResults.js";
import { moveRaid } from "@ready-check/core/raidMoves.js";
import { keepRunInTx } from "@ready-check/core/raidPlacing.js";
import { setAttendance } from "@ready-check/core/callOuts.js";
import { attendanceCard, setNightMark } from "@ready-check/core/nightMarks.js";
import type { Guild, Person, Raid, RaidNight, Team, TeamMember, TeamNight } from "@ready-check/core/generated/prisma/client.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeTeamMember, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";
import { CHECK, expectRefused, FOREIGN_KEY, UNIQUE } from "../schema/rules.js";
import { schedulePostState } from "@ready-check/core/schedulePost.js";

const SERVER = "111111111111111111";
const NOW = new Date("2027-01-05T16:00:00Z"); // Tuesday 10:00 AM Central, an hour into the lockout
const THURSDAY = new Date("2027-01-07T16:00:00Z");
const NEXT_WEEK = new Date("2027-01-13T16:00:00Z");
let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let officer: Person;
let rae: Person;
let place: TeamMember;
let wed: TeamNight;
let mon: TeamNight;
const as = (person: Person): Actor => ({ kind: "person", person });
const refused = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return raidRefusal(err) ?? (err instanceof AccessDenied ? "access" : ((err as { code?: string }).code ?? String(err)));
  }
  return "passed";
};
const weekly = (night: TeamNight, instance: string, title?: string) => addWeeklyRaid(directory, as(officer), { teamNightId: night.id, instance, title });
/** This lockout's (0) or a later one's live raids, by night then as listed. */
async function raids(week = 0): Promise<(Raid & { night: RaidNight })[]> {
  const starts = [...new Set((await prisma.raidNight.findMany({ where: { teamId: team.id }, orderBy: { weekStart: "asc" } })).map((n) => n.weekStart.getTime()))];
  return prisma.raid.findMany({ where: { teamId: team.id, removedAt: null, weekStart: new Date(starts[week]!) }, include: { night: true }, orderBy: [{ night: { startsAt: "asc" } }, { size: "desc" }, { number: "asc" }] });
}
const names = async (week = 0) => (await raids(week)).map((r) => `${r.instance}${r.number ?? ""}`);
const result = (raid: Raid, bossesDown: unknown, raidNightId = raid.raidNightId) => setRaidResult(directory, as(officer), { raidId: raid.id, raidNightId, bossesDown });
/** What step 2's move does: the raid keeps its started night as a run and goes to another. */
async function moveOn(raid: Raid, to: RaidNight) {
  await prisma.$transaction(async (tx) => {
    await keepRunInTx(tx, await tx.raid.findUniqueOrThrow({ where: { id: raid.id }, include: { night: true } }));
    await tx.raid.update({ where: { id: raid.id }, data: { raidNightId: to.id } });
  });
}
const card = () => attendanceCard(place.id);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  officer = await makePerson({ discordId: "920000000000000010", displayName: "officer" });
  rae = await makePerson({ discordId: "920000000000000011", displayName: "rae" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago" });
  await makeGuildRole(guild, officer, { roleId: "502", level: "OFFICER" });
  team = await makeForeverTeam(guild);
  await makeGuildMember(guild, rae);
  place = await makeTeamMember(team, rae);
  await prisma.teamMember.update({ where: { id: place.id }, data: { addedAt: new Date("2026-12-01T00:00:00Z") } });
  directory = new FakeDirectory().join(SERVER, officer.discordId, ["502"]).join(SERVER, rae.discordId);
  mon = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 1, hour: 20, minute: 0 });
  wed = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 3, hour: 20, minute: 0 });
});
afterEach(() => vi.useRealTimers());

describe("results", () => {
  it("says how a raid went from its bosses down, and blank leaves no row", async () => {
    await weekly(wed, "HYJAL");
    const [raid] = await raids();
    expect(await refused(result(raid!, 5))).toBe("not_started");
    vi.setSystemTime(THURSDAY);
    expect(resultOf((await result(raid!, 12)).run)).toBe("NOT_FINISHED");
    expect(resultOf((await result(raid!, 0)).run)).toBe("NO_KILLS");
    const cleared = await result(raid!, 13);
    expect([resultOf(cleared.run), cleared.before, cleared.run!.bossTotal, cleared.run!.recordedById]).toEqual(["CLEARED", 0, 13, officer.id]);
    expect(await refused(result(raid!, 14))).toBe("bad_input");
    expect(await refused(result(raid!, 1.5))).toBe("bad_input");
    expect(resultOf((await result(raid!, null)).run)).toBe("NOT_FILLED_IN");
    expect(await prisma.raidRun.count()).toBe(0);
    const audit = await prisma.auditLog.findMany({ where: { action: "raid.result" }, orderBy: { at: "asc" } });
    expect(audit).toHaveLength(4);
    expect(audit[0]!.targetIds.slice(0, 2)).toEqual([raid!.id, raid!.raidNightId]);
  });

  it("only officers, and only on a night of the raid's own", async () => {
    await weekly(wed, "HYJAL");
    await weekly(mon, "ONY");
    const [hyjal, ony] = await raids();
    vi.setSystemTime(THURSDAY);
    expect(await refused(setRaidResult(directory, as(rae), { raidId: hyjal!.id, raidNightId: hyjal!.raidNightId, bossesDown: 1 }))).toBe("access");
    expect(await refused(closeRaid(directory, as(rae), hyjal!.id))).toBe("access");
    expect(await refused(result(hyjal!, 1, ony!.raidNightId))).toBe("not_found");
    expect(await refused(result(hyjal!, 1, "nope"))).toBe("not_found");
  });

  it("each night keeps its own, bosses never go down between them, and a corrected boss count leaves the past alone", async () => {
    await weekly(wed, "HYJAL");
    await weekly(mon, "ONY");
    const [hyjal, ony] = await raids();
    const wednesday = hyjal!.raidNightId;
    vi.setSystemTime(THURSDAY);
    await result(hyjal!, 9);
    await moveOn(hyjal!, ony!.night);
    vi.setSystemTime(NEXT_WEEK); // after the reset: corrections still work
    expect(await refused(result(hyjal!, 8, ony!.raidNightId))).toBe("fewer_than_before");
    await result(hyjal!, 12, ony!.raidNightId);
    expect(await refused(result(hyjal!, 13, wednesday))).toBe("more_than_after");
    await result(hyjal!, 10, wednesday);
    // Blank on a night it has left keeps the row: it did run there.
    expect((await result(hyjal!, null, wednesday)).run!.bossesDown).toBeNull();
    await prisma.raidRun.updateMany({ where: { raidNightId: wednesday }, data: { bossTotal: 12 } });
    expect(await refused(result(hyjal!, 13, wednesday))).toBe("bad_input");
  });

  it("a retired raid has no boss count, so no result", async () => {
    await weekly(wed, "HYJAL");
    const [raid] = await raids();
    await prisma.raid.update({ where: { id: raid!.id }, data: { instance: "MC", size: 40 } });
    vi.setSystemTime(THURSDAY);
    expect(await refused(result(raid!, 1))).toBe("no_bosses");
    await moveOn(raid!, (await prisma.raidNight.findFirstOrThrow({ where: { teamNightId: mon.id }, orderBy: { startsAt: "asc" } })));
    expect(await prisma.raidRun.findFirst()).toMatchObject({ bossesDown: null, bossTotal: null });
  });
});

describe("closing", () => {
  it("before the start the night isn't held for it, after the start it was", async () => {
    await weekly(wed, "HYJAL");
    const [raid] = await raids();
    await closeRaid(directory, as(officer), raid!.id);
    expect((await schedulePostState(team.id))!.next!.raids[0]!.cancelled).toBe(true);
    expect(await refused(setAttendance(directory, as(officer), { raidNightId: raid!.raidNightId, out: true } as never))).not.toBe("passed");
    await reopenRaid(directory, as(officer), raid!.id);
    expect((await schedulePostState(team.id))!.next!.raids[0]!.cancelled).toBe(false);
    vi.setSystemTime(THURSDAY);
    await closeRaid(directory, as(officer), raid!.id);
    expect((await card())!.nights).toHaveLength(1);
    expect(await prisma.auditLog.count({ where: { action: { in: ["raid.close", "raid.reopen"] } } })).toBe(3);
  });

  it("reopening after a start it was closed for never makes that night count, unless it has a result", async () => {
    await weekly(wed, "HYJAL");
    const [raid] = await raids();
    await closeRaid(directory, as(officer), raid!.id);
    vi.setSystemTime(THURSDAY);
    expect((await card())!.nights).toHaveLength(0);
    await reopenRaid(directory, as(officer), raid!.id);
    expect((await card())!.nights).toHaveLength(0);
    await result(raid!, 3);
    expect((await card())!.nights).toHaveLength(1);
    // Entered by mistake: blank puts it back as it was.
    await result(raid!, null);
    expect((await card())!.nights).toHaveLength(0);
  });

  it("the reset closes what's open, for good", async () => {
    await weekly(wed, "HYJAL");
    const [raid] = await raids();
    expect(isClosed(guild, raid!)).toBe(false);
    vi.setSystemTime(NEXT_WEEK);
    expect(isClosed(guild, raid!)).toBe(true);
    expect(await refused(closeRaid(directory, as(officer), raid!.id))).toBe("lockout_over");
    expect(await refused(reopenRaid(directory, as(officer), raid!.id))).toBe("lockout_over");
  });
});

describe("cancelling", () => {
  it("is refused once it ran, so its result can still be corrected", async () => {
    await weekly(wed, "HYJAL");
    await weekly(mon, "ONY");
    const [hyjal, ony] = await raids();
    vi.setSystemTime(THURSDAY);
    await result(hyjal!, 9);
    await moveOn(hyjal!, ony!.night);
    expect(await refused(cancelRaid(directory, as(officer), hyjal!.id))).toBe("has_result");
  });
});

describe("attendance", () => {
  it("still counts a night whose raids all moved on", async () => {
    await weekly(wed, "HYJAL");
    await weekly(mon, "ONY");
    const [hyjal, ony] = await raids();
    vi.setSystemTime(THURSDAY);
    await moveOn(hyjal!, ony!.night);
    expect(await card()).toMatchObject({ there: 1, showedUp: 100 });
    await setNightMark(directory, as(officer), { raidNightId: hyjal!.raidNightId, teamMemberId: place.id, mark: "NO_SHOW" });
    expect(await card()).toMatchObject({ there: 0, noShows: 1 });
  });
});

describe("numbers", () => {
  it("run across the lockout in the week's order, whatever order they were added in, and stay when a raid moves", async () => {
    await weekly(mon, "BARROW");
    await weekly(wed, "BARROW");
    await weekly(wed, "HYJAL");
    expect(await names()).toEqual(["HYJAL", "BARROW1", "BARROW2"]);
    const plan = await weeklyNights(directory, as(officer), team.id);
    expect(plan.nights.map((n) => n.raids.map((r) => r.name))).toEqual([["Hyjal Summit", "Barrow Deeps 1"], ["Barrow Deeps 2"]]);
    const all = await raids();
    await moveRaid(directory, as(officer), { raidId: all[1]!.id, toNightId: all[2]!.raidNightId });
    expect(await names()).toEqual(["HYJAL", "BARROW1", "BARROW2"]);
    const night = (await raids())[1]!.raidNightId;
    const post = (await schedulePostState(team.id))!;
    expect([post.next!, ...post.coming].find((n) => n.id === night)!.raids.map((r) => r.number)).toEqual([1, 2]);
    // The next lockout has its own.
    expect(await names(1)).toEqual(["HYJAL", "BARROW1", "BARROW2"]);
  });

  it("settle once the lockout's first night starts: a late one takes the next, a removed one's isn't reused", async () => {
    await weekly(wed, "BARROW");
    await weekly(mon, "BARROW");
    vi.setSystemTime(THURSDAY);
    await syncTeam(team.id);
    const [, monday] = await raids();
    const third = await addOneOffRaid(directory, as(officer), { raidNightId: monday!.raidNightId, instance: "BARROW" });
    expect(await names()).toEqual(["BARROW1", "BARROW2", "BARROW3"]);
    await removeOneOffRaid(directory, as(officer), third.id);
    await addOneOffRaid(directory, as(officer), { raidNightId: monday!.raidNightId, instance: "BARROW" });
    expect(await names()).toEqual(["BARROW1", "BARROW2", "BARROW4"]);
    // A weekly change now leaves this lockout's numbers and redoes the coming ones.
    await removeWeeklyRaid(directory, as(officer), (await prisma.teamRaid.findFirstOrThrow({ where: { teamNightId: wed.id } })).id);
    expect(await names()).toEqual(["BARROW1", "BARROW2", "BARROW4"]);
    expect(await names(1)).toEqual(["BARROW"]);
  });

  it("the migration gives the raids already there the same ones", async () => {
    await weekly(mon, "BARROW");
    await weekly(wed, "BARROW");
    await weekly(wed, "BARROW", "Main group");
    await weekly(wed, "HYJAL");
    await addOneOffRaid(directory, as(officer), { raidNightId: (await raids())[0]!.raidNightId, instance: "BARROW" });
    const read = () => prisma.raid.findMany({ orderBy: { id: "asc" }, select: { id: true, number: true } });
    const before = await read();
    await prisma.raid.updateMany({ data: { number: null } });
    const sql = readFileSync(new URL("../../../prisma/migrations/20270110000000_raid_runs/migration.sql", import.meta.url), "utf8");
    await prisma.$executeRawUnsafe(sql.slice(sql.indexOf('UPDATE "Raid"')));
    expect(await read()).toEqual(before);
    expect(before.filter((r) => r.number === 3)).toHaveLength(1);
  });

  it("before the first night a removed raid's number is free again", async () => {
    await weekly(wed, "BARROW");
    await weekly(mon, "BARROW");
    const [, monday] = await raids(1);
    const add = () => addOneOffRaid(directory, as(officer), { raidNightId: monday!.raidNightId, instance: "BARROW" });
    await removeOneOffRaid(directory, as(officer), (await add()).id);
    vi.setSystemTime(THURSDAY);
    await add();
    vi.setSystemTime(new Date(NEXT_WEEK.getTime() + 86_400_000));
    await add();
    expect(await names(1)).toEqual(["BARROW1", "BARROW2", "BARROW3", "BARROW4"]);
  });

  it("two officers adding at once never share one", async () => {
    await weekly(mon, "ONY");
    const [ony] = await raids();
    await Promise.all([1, 2, 3, 4].map(() => addOneOffRaid(directory, as(officer), { raidNightId: ony!.raidNightId, instance: "BARROW" })));
    expect((await raids()).map((r) => r.number).sort()).toEqual([1, 2, 3, 4, null]);
  });
});

describe("weekly removals", () => {
  it("removing the night keeps a raid that ran or came from another night, with its night", async () => {
    await weekly(wed, "HYJAL");
    await weekly(mon, "ONY");
    const [hyjal, ony] = await raids();
    vi.setSystemTime(THURSDAY);
    await result(hyjal!, 6);
    await moveOn(hyjal!, ony!.night);
    await removeWeeklyNight(directory, as(officer), mon.id);
    expect(await names()).toEqual(["HYJAL"]);
    expect((await prisma.raidNight.findUniqueOrThrow({ where: { id: ony!.raidNightId } })).removedAt).toBeNull();
    expect(await prisma.raidNight.count({ where: { teamNightId: mon.id, removedAt: null } })).toBe(1);
  });

  it("removing the raid, weekly or added by hand, keeps one that ran", async () => {
    const plan = await weekly(wed, "HYJAL");
    await weekly(mon, "ONY");
    const [hyjal, ony] = await raids();
    const extra = await addOneOffRaid(directory, as(officer), { raidNightId: hyjal!.raidNightId, instance: "BARROW" });
    vi.setSystemTime(THURSDAY);
    for (const r of [hyjal!, extra]) await moveOn(r, ony!.night);
    await removeWeeklyRaid(directory, as(officer), plan.id);
    expect(await names()).toEqual(["ONY", "HYJAL", "BARROW"]);
    expect(await names(1)).toEqual(["ONY"]);
    expect(await refused(removeOneOffRaid(directory, as(officer), extra.id))).toBe("has_result");
  });
});

describe("the database's own rules", () => {
  it("one run per raid and night, of the same team and lockout, with bosses in range", async () => {
    await weekly(wed, "HYJAL");
    const [raid] = await raids();
    const [later] = await raids(1);
    const row = (data: object) => prisma.raidRun.create({ data: { guildId: guild.id, teamId: team.id, raidId: raid!.id, raidNightId: raid!.raidNightId, weekStart: raid!.weekStart, bossTotal: 13, ...data } });
    await expectRefused(row({ bossesDown: 14 }), CHECK);
    await expectRefused(row({ bossesDown: -1 }), CHECK);
    await expectRefused(row({ bossesDown: 1, bossTotal: null }), CHECK);
    await expectRefused(row({ bossTotal: 0 }), CHECK);
    await expectRefused(row({ raidNightId: later!.raidNightId }), FOREIGN_KEY);
    await expectRefused(row({ teamId: (await makeForeverTeam(guild, { name: "Alts" })).id }), FOREIGN_KEY);
    await row({ bossesDown: 13 });
    await expectRefused(row({}), UNIQUE);
    await expectRefused(prisma.raid.update({ where: { id: raid!.id }, data: { number: 0 } }), CHECK);
  });
});
