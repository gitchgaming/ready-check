// The raid rework: raid nights (mandatory, counted for attendance) and
// off-night raids (opt-in sign-ups, never counted), each night's length,
// moving a night by hand and moving a mandatory raid to another day of its
// lockout week.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import {
  addRaid,
  addWeeklyNight,
  addWeeklyRaid,
  moveNight,
  moveRaid,
  moveRaidToDay,
  raidRefusal,
  schedulePostState,
  syncTeam,
  updateWeeklyNight,
} from "@ready-check/core/raidNights.js";
import { attendanceRefusal, myAttendance, setAttendance, setSignUp } from "@ready-check/core/callOuts.js";
import { noticesToDm } from "@ready-check/core/notices.js";
import type { Guild, Person, Team, TeamNight } from "@ready-check/core/generated/prisma/client.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeTeamMember, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const SERVER = "111111111111111111";
const NOW = new Date("2027-01-04T15:00:00Z"); // Monday 9:00 AM Central; the lockout week turns on Tuesday
let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let officer: Person;
let rae: Person;
let tia: Person;
let wednesday: TeamNight;
const as = (person: Person): Actor => ({ kind: "person", person });
const refused = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return raidRefusal(err) ?? attendanceRefusal(err) ?? String(err);
  }
  return "passed";
};
const at = (iso: string) => new Date(iso);
// Thursday January 7, 2027, 8:00 PM Central.
const offNight = { kind: "OFF_NIGHT", date: "2027-01-07", hour: 20, minute: 0, instance: "BARROW" } as const;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  officer = await makePerson({ discordId: "920000000000000010", displayName: "officer" });
  rae = await makePerson({ discordId: "920000000000000011", displayName: "rae" });
  tia = await makePerson({ discordId: "920000000000000012", displayName: "tia" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago" });
  await makeGuildRole(guild, officer, { roleId: "502", level: "OFFICER" });
  team = await makeForeverTeam(guild);
  for (const p of [rae, tia]) await makeGuildMember(guild, p);
  await makeTeamMember(team, rae);
  await makeTeamMember(team, tia, tia, { type: "TRIAL" });
  directory = new FakeDirectory().join(SERVER, officer.discordId, ["502"]).join(SERVER, rae.discordId).join(SERVER, tia.discordId);
  wednesday = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 3, hour: 19, minute: 0, lengthMinutes: 240 });
  await addWeeklyRaid(directory, as(officer), { teamNightId: wednesday.id, instance: "ONY", size: 40 });
});
afterEach(() => vi.useRealTimers());

const firstWednesday = () => prisma.raidNight.findFirstOrThrow({ where: { teamNightId: wednesday.id }, orderBy: { startsAt: "asc" }, include: { raids: true } });

describe("kinds and length", () => {
  it("makes weekly nights mandatory, with the weekly night's length", async () => {
    const night = await firstWednesday();
    expect([night.kind, night.lengthMinutes, night.startsAt.toISOString()]).toEqual(["MANDATORY", 240, "2027-01-07T01:00:00.000Z"]);
  });

  it("refuses a length that isn't 30 to 720 minutes in 15-minute steps", async () => {
    for (const lengthMinutes of [15, 100, 735, 90.5, "180"]) {
      expect(await refused(addRaid(directory, as(officer), { teamId: team.id, ...offNight, lengthMinutes }))).toBe("bad_input");
    }
    expect(await refused(addRaid(directory, as(officer), { teamId: team.id, ...offNight, lengthMinutes: 720 }))).toBe("passed");
  });

  it("never lets a weekly night be off-night (rule raid_night_kind) or a length break its rule", async () => {
    const night = await firstWednesday();
    await expect(prisma.raidNight.update({ where: { id: night.id }, data: { kind: "OFF_NIGHT" } })).rejects.toThrow();
    await expect(prisma.raidNight.update({ where: { id: night.id }, data: { lengthMinutes: 20 } })).rejects.toThrow();
  });
});

describe("Add raid", () => {
  it("makes an off-night raid's night, then adds to it, and refuses the other kind at that moment", async () => {
    const first = await addRaid(directory, as(officer), { teamId: team.id, ...offNight, lengthMinutes: 120 });
    expect(first.newNight).toBe(true);
    expect([first.night.kind, first.night.lengthMinutes, first.night.teamNightId]).toEqual(["OFF_NIGHT", 120, null]);
    const second = await addRaid(directory, as(officer), { teamId: team.id, ...offNight, instance: "HYJAL" });
    expect([second.newNight, second.night.id]).toEqual([false, first.night.id]);
    expect(await refused(addRaid(directory, as(officer), { teamId: team.id, ...offNight, kind: "MANDATORY" }))).toBe("other_kind");
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "raid.add" }, orderBy: { at: "asc" } });
    expect(log.change).toMatchObject({ after: { kind: "OFF_NIGHT", newNight: true, lengthMinutes: 120 } });
  });

  it("adds a mandatory raid on a day with no night as a new raid night", async () => {
    const r = await addRaid(directory, as(officer), { teamId: team.id, ...offNight, kind: "MANDATORY" });
    expect([r.night.kind, r.newNight]).toEqual(["MANDATORY", true]);
  });

  it("refuses a new night that overlaps another of the team's", async () => {
    // Wednesday's raid night runs 7 to 11 PM; 10 PM is inside it.
    expect(await refused(addRaid(directory, as(officer), { teamId: team.id, ...offNight, date: "2027-01-06", hour: 22 }))).toBe("overlap");
    expect(await refused(addRaid(directory, as(officer), { teamId: team.id, ...offNight, date: "2027-01-06", hour: 23 }))).toBe("passed");
  });

  it("is officers' only", async () => {
    await expect(addRaid(directory, as(rae), { teamId: team.id, ...offNight })).rejects.toThrow();
  });
});

describe("sign-ups and call-outs", () => {
  it("signs up for off-night raids only, and calls out of raid nights only", async () => {
    const { night } = await addRaid(directory, as(officer), { teamId: team.id, ...offNight });
    const raidNight = await firstWednesday();
    expect(await refused(setAttendance(directory, as(rae), { raidNightId: night.id, out: true }))).toBe("off_night");
    expect(await refused(setSignUp(directory, as(rae), { raidNightId: raidNight.id, on: true }))).toBe("mandatory");
    const on = await setSignUp(directory, as(rae), { raidNightId: night.id, on: true });
    expect([on.signedUp, on.changed]).toEqual([true, true]);
    expect((await setSignUp(directory, as(rae), { raidNightId: night.id, on: true })).changed).toBe(false);
    await setSignUp(directory, as(tia), { raidNightId: night.id, on: "toggle" });
    const post = (await schedulePostState(team.id))!;
    const shown = [post.next!, ...post.coming].find((n) => n.id === night.id)!;
    expect([shown.kind, shown.signedUp]).toEqual(["OFF_NIGHT", 2]);
    const off = await setSignUp(directory, as(tia), { raidNightId: night.id, on: "toggle" });
    expect(off.signedUp).toBe(false);
    expect(await prisma.signUp.count({ where: { raidNightId: night.id, endedAt: null } })).toBe(1);
  });

  it("leaves off-night raids out of attendance", async () => {
    await addRaid(directory, as(officer), { teamId: team.id, ...offNight });
    const [mine] = await myAttendance(directory, as(rae), { serverId: SERVER });
    expect(mine!.nights.length).toBeGreaterThan(0);
    expect(mine!.nights.every((n) => n.weekly)).toBe(true);
  });

  it("lists off-night raids apart, with whether they're signed up (My attendance in Discord)", async () => {
    const { night } = await addRaid(directory, as(officer), { teamId: team.id, ...offNight });
    expect((await myAttendance(directory, as(rae), { serverId: SERVER }))[0]!.offNights).toEqual([expect.objectContaining({ id: night.id, signedUp: false })]);
    await setSignUp(directory, as(rae), { raidNightId: night.id, on: true });
    expect((await myAttendance(directory, as(rae), { serverId: SERVER }))[0]!.offNights).toEqual([expect.objectContaining({ id: night.id, signedUp: true })]);
  });

  it("refuses a sign-up once the night has started", async () => {
    const { night } = await addRaid(directory, as(officer), { teamId: team.id, ...offNight });
    vi.setSystemTime(new Date(night.startsAt.getTime() + 60_000));
    expect(await refused(setSignUp(directory, as(rae), { raidNightId: night.id, on: true }))).toBe("started");
  });
});

describe("moving a night", () => {
  it("moves an off-night raid in its week, keeps its sign-ups and tells them", async () => {
    const { night } = await addRaid(directory, as(officer), { teamId: team.id, ...offNight });
    await setSignUp(directory, as(rae), { raidNightId: night.id, on: true });
    const moved = await moveNight(directory, as(officer), { raidNightId: night.id, date: "2027-01-08", hour: 21, minute: 30 });
    expect(moved.startsAt.toISOString()).toBe("2027-01-09T03:30:00.000Z");
    expect(moved.movedFrom?.toISOString()).toBe(night.startsAt.toISOString());
    expect(moved.editedAt).not.toBeNull();
    expect(await prisma.signUp.count({ where: { raidNightId: night.id, endedAt: null } })).toBe(1);
    const notices = await noticesToDm();
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ kind: "raid.night.move", discordId: rae.discordId, teamName: "Main Raid", from: night.startsAt, to: moved.startsAt });
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "raid.night.move" } });
    expect(log.change).toEqual({ before: { startsAt: night.startsAt.toISOString() }, after: { startsAt: moved.startsAt.toISOString() } });
  });

  it("moves an off-night raid to any coming day, its raids with it, and keeps a raid night in its week", async () => {
    const { night, raid } = await addRaid(directory, as(officer), { teamId: team.id, ...offNight });
    const moved = await moveNight(directory, as(officer), { raidNightId: night.id, date: "2027-01-14", hour: 20, minute: 0 });
    expect(moved.weekStart.getTime()).toBeGreaterThan(night.weekStart.getTime());
    expect((await prisma.raid.findUniqueOrThrow({ where: { id: raid.id } })).weekStart).toEqual(moved.weekStart);
    const raidNight = await firstWednesday();
    expect(await refused(moveNight(directory, as(officer), { raidNightId: raidNight.id, date: "2027-01-12", hour: 20, minute: 0 }))).toBe("other_week");
  });

  it("refuses a started night and an overlap", async () => {
    const { night } = await addRaid(directory, as(officer), { teamId: team.id, ...offNight });
    expect(await refused(moveNight(directory, as(officer), { raidNightId: night.id, date: "2027-01-06", hour: 20, minute: 0 }))).toBe("overlap");
    vi.setSystemTime(new Date(night.startsAt.getTime() + 60_000));
    expect(await refused(moveNight(directory, as(officer), { raidNightId: night.id, date: "2027-01-08", hour: 20, minute: 0 }))).toBe("started");
  });

  it("moves a raid night without a message, keeps where it was from, and the sync never remakes it", async () => {
    const night = await firstWednesday();
    await moveNight(directory, as(officer), { raidNightId: night.id, date: "2027-01-08", hour: 19, minute: 0 });
    const again = await moveNight(directory, as(officer), { raidNightId: night.id, date: "2027-01-09", hour: 19, minute: 0 });
    expect(again.movedFrom?.toISOString()).toBe(night.startsAt.toISOString());
    await syncTeam(team.id);
    expect(await prisma.raidNight.count({ where: { teamNightId: wednesday.id, startsAt: night.startsAt } })).toBe(0);
    expect(await noticesToDm()).toHaveLength(0);
    const post = (await schedulePostState(team.id))!;
    expect(post.next!.movedFrom?.toISOString()).toBe(night.startsAt.toISOString());
  });

  it("changes a weekly night's length on coming nights, except one moved by hand", async () => {
    const nights = await prisma.raidNight.findMany({ where: { teamNightId: wednesday.id }, orderBy: { startsAt: "asc" } });
    await moveNight(directory, as(officer), { raidNightId: nights[0]!.id, date: "2027-01-08", hour: 19, minute: 0 });
    await updateWeeklyNight(directory, as(officer), { teamNightId: wednesday.id, lengthMinutes: 150, hour: 20 });
    const after = await prisma.raidNight.findMany({ where: { teamNightId: wednesday.id }, orderBy: { startsAt: "asc" } });
    expect(after[0]!.lengthMinutes).toBe(240);
    expect(after.slice(1).every((n) => n.lengthMinutes === 150 && n.startsAt.getTime() === nights[after.indexOf(n)]!.startsAt.getTime() + 3_600_000)).toBe(true);
  });
});

describe("moving a raid to a day", () => {
  it("makes a raid night that day at the raid's time and length, and Undo moves it back", async () => {
    const night = await firstWednesday();
    const raid = night.raids[0]!;
    const moved = await moveRaidToDay(directory, as(officer), { raidId: raid.id, date: "2027-01-09" });
    const made = await prisma.raidNight.findUniqueOrThrow({ where: { id: moved.raidNightId } });
    expect([made.kind, made.lengthMinutes, made.startsAt.toISOString(), made.teamNightId]).toEqual(["MANDATORY", 240, "2027-01-10T01:00:00.000Z", null]);
    await moveRaid(directory, as(officer), { raidId: raid.id, toNightId: night.id });
    expect((await prisma.raid.findUniqueOrThrow({ where: { id: raid.id } })).raidNightId).toBe(night.id);
  });

  it("joins that day's raid night, and refuses an off-night one, another week and an off-night raid", async () => {
    const night = await firstWednesday();
    const raid = night.raids[0]!;
    const thursday = await addRaid(directory, as(officer), { teamId: team.id, ...offNight, kind: "MANDATORY" });
    expect((await moveRaidToDay(directory, as(officer), { raidId: raid.id, date: "2027-01-07" })).raidNightId).toBe(thursday.night.id);
    const friday = await addRaid(directory, as(officer), { teamId: team.id, ...offNight, date: "2027-01-08" });
    expect(await refused(moveRaidToDay(directory, as(officer), { raidId: raid.id, date: "2027-01-08" }))).toBe("other_kind");
    expect(await refused(moveRaidToDay(directory, as(officer), { raidId: raid.id, date: "2027-01-13" }))).toBe("other_week");
    expect(await refused(moveRaidToDay(directory, as(officer), { raidId: friday.raid.id, date: "2027-01-09" }))).toBe("other_kind");
    expect(await refused(moveRaid(directory, as(officer), { raidId: friday.raid.id, toNightId: night.id }))).toBe("other_kind");
  });
});

describe("the schedule post", () => {
  it("keeps a night in Next Up until it ends", async () => {
    const night = await firstWednesday();
    vi.setSystemTime(new Date(night.startsAt.getTime() + 239 * 60_000));
    expect((await schedulePostState(team.id))!.next!.id).toBe(night.id);
    vi.setSystemTime(new Date(night.startsAt.getTime() + 241 * 60_000));
    expect((await schedulePostState(team.id))!.next!.id).not.toBe(night.id);
    expect(at("2027-01-07T05:00:00Z").getTime()).toBe(night.startsAt.getTime() + 240 * 60_000);
  });
});
