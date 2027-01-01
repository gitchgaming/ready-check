// Lockout planning, step 2: where a raid goes in its lockout. An officer
// moves it anywhere left, its result moves it on or takes it back, a night is
// Mandatory or Optional until it starts, and cancelled or removed nights
// leave their raids waiting for one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import {
  addOneOffNight,
  addOneOffRaid,
  addRaid,
  addWeeklyNight,
  addWeeklyRaid,
  cancelNight,
  cancelRaid,
  moveNight,
  raidRefusal,
  removeOneOffNight,
  removeOneOffRaid,
  removeWeeklyRaid,
  restoreNight,
  syncTeam,
  updateWeeklyNight,
} from "@ready-check/core/raidNights.js";
import { moveRaid, moveRaidToNewNight } from "@ready-check/core/raidMoves.js";
import { closeRaid, reopenRaid, setRaidResult } from "@ready-check/core/raidResults.js";
import { setAttendance, setSignUp } from "@ready-check/core/callOuts.js";
import { attendanceCard } from "@ready-check/core/nightMarks.js";
import { nightPage } from "@ready-check/core/schedulePage.js";
import { updateGuildBasics } from "@ready-check/core/guilds.js";
import { setFeatures } from "@ready-check/core/features.js";
import type { Guild, Person, Raid, RaidNight, Team, TeamMember } from "@ready-check/core/generated/prisma/client.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeTeamMember, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";
import { schedulePostState } from "@ready-check/core/schedulePost.js";

const SERVER = "111111111111111111";
const NOW = new Date("2027-01-05T16:00:00Z"); // Tuesday 10:00 AM Central, an hour into the lockout
const WED_NIGHT = new Date("2027-01-07T03:00:00Z"); // Wednesday 9:00 PM Central: its night is on
const THURSDAY = new Date("2027-01-07T16:00:00Z");
const TUESDAY = new Date("2027-01-12T03:00:00Z"); // Monday 9:00 PM Central: Monday's night is on
const NEXT_WEEK = new Date("2027-01-13T16:00:00Z");
const SUNDAY = { date: "2027-01-10", hour: 20, minute: 0 };
let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let officer: Person;
let rae: Person;
let place: TeamMember;
let wed: RaidNight;
let mon: RaidNight;
let hyjal: Raid;
let ony: Raid;
const as = (person: Person): Actor => ({ kind: "person", person });
const refused = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return raidRefusal(err) ?? (err instanceof AccessDenied ? "access" : String(err));
  }
  return "passed";
};
const nightOf = async (raid: Raid) => (await prisma.raid.findUniqueOrThrow({ where: { id: raid.id } })).raidNightId;
const move = (raid: Raid, night: RaidNight) => moveRaid(directory, as(officer), { raidId: raid.id, toNightId: night.id });
const result = (raid: Raid, night: RaidNight, bossesDown: number | null) => setRaidResult(directory, as(officer), { raidId: raid.id, raidNightId: night.id, bossesDown });
const kind = (night: RaidNight, to: unknown) => moveNight(directory, as(officer), { raidNightId: night.id, kind: to });
const held = async () => (await attendanceCard(place.id))!.nights.length;

beforeEach(async () => {
  setFeatures({ raidersOnSite: true });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  officer = await makePerson({ discordId: "920000000000000010", displayName: "officer" });
  rae = await makePerson({ discordId: "920000000000000011", displayName: "rae" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago", raidersSignIn: true });
  await makeGuildRole(guild, officer, { roleId: "502", level: "OFFICER" });
  await makeGuildRole(guild, officer, { roleId: "501", level: "GUILD_LEADER" });
  team = await makeForeverTeam(guild);
  await makeGuildMember(guild, rae);
  place = await makeTeamMember(team, rae);
  await prisma.teamMember.update({ where: { id: place.id }, data: { addedAt: new Date("2026-12-01T00:00:00Z") } });
  directory = new FakeDirectory().join(SERVER, officer.discordId, ["501"]).join(SERVER, rae.discordId);
  const wedWeekly = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 3, hour: 20, minute: 0 });
  const monWeekly = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 1, hour: 20, minute: 0 });
  await addWeeklyRaid(directory, as(officer), { teamNightId: wedWeekly.id, instance: "HYJAL" });
  await addWeeklyRaid(directory, as(officer), { teamNightId: monWeekly.id, instance: "ONY" });
  [wed, mon] = (await prisma.raidNight.findMany({ where: { teamId: team.id }, orderBy: { startsAt: "asc" } })) as [RaidNight, RaidNight];
  hyjal = await prisma.raid.findFirstOrThrow({ where: { raidNightId: wed.id } });
  ony = await prisma.raid.findFirstOrThrow({ where: { raidNightId: mon.id } });
});
afterEach(() => {
  vi.useRealTimers();
  setFeatures({});
});

describe("a result moves its raid", () => {
  it("on to the next Mandatory night with bosses left or none down, and back when corrected to cleared", async () => {
    vi.setSystemTime(THURSDAY);
    expect((await result(hyjal, wed, 12)).movedTo).toBe(mon.id);
    expect(await nightOf(hyjal)).toBe(mon.id);
    expect((await result(hyjal, wed, 11)).movedTo).toBeNull();
    expect((await result(hyjal, wed, 13)).movedTo).toBe(wed.id);
    expect(await nightOf(hyjal)).toBe(wed.id);
    expect((await result(hyjal, wed, 0)).movedTo).toBe(mon.id);
    expect(await held()).toBe(1);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "raid.result" }, orderBy: { at: "asc" } });
    expect(audit.change).toMatchObject({ movedTo: mon.id });
  });

  it("stays put when blank, and blanking takes back only a raid its result moved", async () => {
    vi.setSystemTime(THURSDAY);
    await result(hyjal, wed, 12);
    const blank = await result(hyjal, wed, null);
    expect([blank.movedTo, blank.run, await nightOf(hyjal)]).toEqual([wed.id, null, wed.id]);
    expect(await prisma.raidRun.count()).toBe(0);
    await move(hyjal, mon);
    await result(hyjal, wed, 5);
    await result(hyjal, wed, null);
    expect(await nightOf(hyjal)).toBe(mon.id);
    expect(await held()).toBe(1);
  });

  it("never moves once Monday has started, after the reset, when closed, or with no Mandatory night left", async () => {
    vi.setSystemTime(THURSDAY);
    await result(hyjal, wed, 12);
    vi.setSystemTime(TUESDAY);
    expect((await result(hyjal, wed, 13)).movedTo).toBeNull();
    expect(await nightOf(hyjal)).toBe(mon.id);
    expect((await result(ony, mon, 0)).movedTo).toBeNull();
    vi.setSystemTime(NEXT_WEEK);
    expect((await result(ony, mon, 1)).movedTo).toBeNull();
    expect((await result(ony, mon, 0)).movedTo).toBeNull();
  });

  it("skips a cancelled and an Optional night, and waits when the next is full", async () => {
    vi.setSystemTime(THURSDAY);
    await cancelNight(directory, as(officer), mon.id);
    expect((await result(hyjal, wed, 3)).movedTo).toBeNull();
    await restoreNight(directory, as(officer), mon.id);
    await kind(mon, "OFF_NIGHT");
    expect((await result(hyjal, wed, 4)).movedTo).toBeNull();
    await kind(mon, "MANDATORY");
    for (let i = 0; i < 11; i++) await addOneOffRaid(directory, as(officer), { raidNightId: mon.id, instance: "BARROW" });
    expect((await result(hyjal, wed, 5)).movedTo).toBeNull();
    expect(await nightOf(hyjal)).toBe(wed.id);
  });

  it("a closed raid stays, and reopening sends an unfinished one on", async () => {
    vi.setSystemTime(THURSDAY);
    await closeRaid(directory, as(officer), hyjal.id);
    expect((await result(hyjal, wed, 5)).movedTo).toBeNull();
    expect(await refused(move(hyjal, mon))).toBe("raid_closed");
    const reopened = await reopenRaid(directory, as(officer), hyjal.id);
    expect([reopened.raidNightId, reopened.closedAt]).toEqual([mon.id, null]);
  });
});

describe("an officer moves a raid", () => {
  it("off a night that started, keeping it, and back again while that night is on", async () => {
    vi.setSystemTime(WED_NIGHT);
    await move(hyjal, mon);
    expect(await prisma.raidRun.findFirstOrThrow()).toMatchObject({ raidNightId: wed.id, bossesDown: null });
    expect(await held()).toBe(1);
    await move(hyjal, wed);
    expect([await nightOf(hyjal), await prisma.raidRun.count(), await held()]).toEqual([wed.id, 0, 1]);
    // Onyxia never ran Wednesday, so it can't go there now.
    expect(await refused(move(ony, wed))).toBe("started");
  });

  it("never back to a night that's over; correcting its result still brings the raid back", async () => {
    vi.setSystemTime(WED_NIGHT);
    await result(hyjal, wed, 11);
    // An hour past its end it still counts as on; then it's over.
    vi.setSystemTime(new Date("2027-01-07T05:59:00Z"));
    await move(hyjal, wed);
    await move(hyjal, mon);
    vi.setSystemTime(new Date("2027-01-07T06:00:00Z"));
    expect(await refused(move(hyjal, wed))).toBe("started");
    // Nor when the night it's on now is cancelled.
    await cancelNight(directory, as(officer), mon.id);
    expect(await refused(move(hyjal, wed))).toBe("started");
    await restoreNight(directory, as(officer), mon.id);
    expect(await nightOf(hyjal)).toBe(mon.id);
    expect((await result(hyjal, wed, 13)).movedTo).toBe(wed.id);
  });

  it("not a cleared one, not after the reset, and only as an officer", async () => {
    vi.setSystemTime(THURSDAY);
    expect(await refused(moveRaid(directory, as(rae), { raidId: hyjal.id, toNightId: mon.id }))).toBe("access");
    await result(hyjal, wed, 13);
    expect(await refused(move(hyjal, mon))).toBe("raid_cleared");
    vi.setSystemTime(NEXT_WEEK);
    expect(await refused(move(ony, wed))).toBe("lockout_over");
  });

  it("to a new night this lockout, Optional or Mandatory, in one change", async () => {
    vi.setSystemTime(THURSDAY);
    const { night, raid } = await moveRaidToNewNight(directory, as(officer), { raidId: hyjal.id, kind: "OFF_NIGHT", ...SUNDAY, lengthMinutes: 120 });
    expect([night.kind, night.lengthMinutes, night.teamNightId, raid.raidNightId]).toEqual(["OFF_NIGHT", 120, null, night.id]);
    const to = (input: object) => refused(moveRaidToNewNight(directory, as(officer), { raidId: ony.id, ...SUNDAY, ...input }));
    expect(await to({})).toBe("night_taken");
    expect(await to({ hour: 19 })).toBe("overlap");
    expect(await to({ date: "2027-01-13" })).toBe("other_week");
    expect(await to({ date: "2027-01-06" })).toBe("started");
    expect(await to({ kind: "MAYBE" })).toBe("bad_input");
    expect(await nightOf(ony)).toBe(mon.id);
    // A refused one leaves no night behind.
    expect(await prisma.raidNight.count({ where: { teamNightId: null } })).toBe(1);
  });

  it("two results and moves at once end on one night with one row each", async () => {
    vi.setSystemTime(THURSDAY);
    await Promise.allSettled([result(hyjal, wed, 12), move(hyjal, mon), result(hyjal, wed, 11)]);
    expect(await nightOf(hyjal)).toBe(mon.id);
    expect(await prisma.raidRun.count({ where: { raidId: hyjal.id } })).toBe(1);
  });
});

describe("cancelled and removed nights", () => {
  it("a cancelled night's raids can move, and Restore brings back the rest", async () => {
    const extra = await addOneOffRaid(directory, as(officer), { raidNightId: mon.id, instance: "BARROW" });
    await cancelNight(directory, as(officer), mon.id);
    await move(ony, wed);
    await restoreNight(directory, as(officer), mon.id);
    expect([await nightOf(ony), await nightOf(extra)]).toEqual([wed.id, mon.id]);
    expect(await prisma.raidRun.count()).toBe(0);
  });

  it("another night fits in a cancelled one's place, and then Restore is refused", async () => {
    await cancelNight(directory, as(officer), mon.id);
    const monday = { date: "2027-01-11", hour: 20, minute: 0 };
    const optional = await addRaid(directory, as(officer), { teamId: team.id, kind: "OFF_NIGHT", ...monday, instance: "BARROW" });
    expect(optional.newNight).toBe(true);
    expect(await refused(restoreNight(directory, as(officer), mon.id))).toBe("overlap");
    await syncTeam(team.id);
    await updateGuildBasics(directory, as(officer), { guildId: guild.id, timezone: "America/New_York" });
    const both = await prisma.raidNight.findMany({ where: { id: { in: [mon.id, optional.night.id] } } });
    expect(new Set(both.map((n) => n.startsAt.getTime())).size).toBe(1);
    await updateWeeklyNight(directory, as(officer), { teamNightId: mon.teamNightId, lengthMinutes: 240 });
    await removeOneOffNight(directory, as(officer), optional.night.id);
    expect(await refused(restoreNight(directory, as(officer), mon.id))).toBe("passed");
  });

  it("removing a night takes the raids added to it and leaves the lockout's own waiting", async () => {
    vi.setSystemTime(THURSDAY);
    const night = await addOneOffNight(directory, as(officer), { teamId: team.id, kind: "OFF_NIGHT", ...SUNDAY });
    const extra = await addOneOffRaid(directory, as(officer), { raidNightId: night.id, instance: "BARROW" });
    await move(hyjal, night);
    await removeOneOffNight(directory, as(officer), night.id);
    expect((await prisma.raid.findUniqueOrThrow({ where: { id: extra.id } })).removedAt).not.toBeNull();
    expect((await prisma.raid.findUniqueOrThrow({ where: { id: hyjal.id } })).removedAt).toBeNull();
    vi.setSystemTime(new Date("2027-01-11T16:00:00Z")); // past the removed night: it never ran there
    await move(hyjal, mon);
    expect(await prisma.raidRun.findMany({ select: { raidNightId: true } })).toEqual([{ raidNightId: wed.id }]);
  });

  it("a night stays when its last raid is removed or moved off", async () => {
    await kind(mon, "OFF_NIGHT");
    await move(ony, wed);
    const extra = await addOneOffRaid(directory, as(officer), { raidNightId: mon.id, instance: "BARROW" });
    await removeOneOffRaid(directory, as(officer), extra.id);
    await move(ony, mon);
    expect(await nightOf(ony)).toBe(mon.id);
  });

  it("removing a weekly raid takes the one waiting on a cancelled night, even past its time, but no older one", async () => {
    await cancelNight(directory, as(officer), wed.id);
    const old = await prisma.raid.count({ where: { teamRaidId: hyjal.teamRaidId, removedAt: null } });
    vi.setSystemTime(THURSDAY);
    await removeWeeklyRaid(directory, as(officer), hyjal.teamRaidId);
    expect(old).toBeGreaterThan(0);
    expect(await prisma.raid.count({ where: { teamRaidId: hyjal.teamRaidId, removedAt: null } })).toBe(0);
    await cancelNight(directory, as(officer), mon.id);
    vi.setSystemTime(NEXT_WEEK);
    await removeWeeklyRaid(directory, as(officer), ony.teamRaidId);
    expect(await prisma.raid.findMany({ where: { teamRaidId: ony.teamRaidId, removedAt: null }, select: { id: true } })).toEqual([{ id: ony.id }]);
  });

  it("refuses to move a cancelled raid", async () => {
    await cancelRaid(directory, as(officer), hyjal.id);
    expect(await refused(move(hyjal, mon))).toBe("raid_cancelled");
  });

  it("an Optional night stays in its lockout while it holds a raid that belongs there", async () => {
    const night = await addOneOffNight(directory, as(officer), { teamId: team.id, kind: "OFF_NIGHT", ...SUNDAY });
    const nextWeek = () => refused(moveNight(directory, as(officer), { raidNightId: night.id, date: "2027-01-14", hour: 20, minute: 0 }));
    await move(ony, night);
    expect(await nextWeek()).toBe("other_week");
    await move(ony, mon);
    expect(await nextWeek()).toBe("passed");
    await kind(mon, "OFF_NIGHT");
    expect(await refused(moveNight(directory, as(officer), { raidNightId: mon.id, date: "2027-01-15", hour: 20, minute: 0 }))).toBe("other_week");
  });
});

describe("Mandatory or Optional", () => {
  it("switches one date until it starts, keeping each kind's answers for a switch back", async () => {
    await setAttendance(directory, as(rae), { raidNightId: mon.id, out: true });
    await kind(mon, "OFF_NIGHT");
    const page = await nightPage(directory, as(officer), { raidNightId: mon.id });
    expect([page.night.counts, page.people[0]!.out]).toEqual([{ in: 0, out: 0, bench: 0, signedUp: 0 }, false]);
    const post = [(await schedulePostState(team.id))!].flatMap((s) => [s.next!, ...s.coming]).find((n) => n.id === mon.id)!;
    expect([post.kind, post.outIds, post.raidersOut]).toEqual(["OFF_NIGHT", [], 0]);
    await setSignUp(directory, as(rae), { raidNightId: mon.id, on: true });
    await kind(mon, "MANDATORY");
    const back = await nightPage(directory, as(officer), { raidNightId: mon.id });
    expect([back.night.counts, back.people[0]!.out, back.people[0]!.signedUp]).toEqual([{ in: 0, out: 1, bench: 0, signedUp: 0 }, true, false]);
    await kind(mon, "OFF_NIGHT");
    expect((await nightPage(directory, as(officer), { raidNightId: mon.id })).night.counts.signedUp).toBe(1);
    await syncTeam(team.id);
    expect((await prisma.raidNight.findUniqueOrThrow({ where: { id: mon.id } })).kind).toBe("OFF_NIGHT");
    expect(await refused(kind(mon, "SOMETIMES"))).toBe("bad_input");
    expect(await refused(moveNight(directory, as(rae), { raidNightId: mon.id, kind: "MANDATORY" }))).toBe("access");
    vi.setSystemTime(TUESDAY);
    expect(await refused(kind(mon, "MANDATORY"))).toBe("started");
  });
});
