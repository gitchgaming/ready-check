// Piece 8, Take attendance: officers mark the exceptions among those who
// were in (No-show, Excused; Was there stores nothing), once the night has
// started, one audited row per tap. A call-out takes a mark's place. The
// attendance card sums the last four lockout weeks and the time since they
// were placed, one state per night held.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { setFeatures } from "@ready-check/core/features.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { addWeeklyNight, addWeeklyRaid, cancelNight } from "@ready-check/core/raidNights.js";
import { setAttendance, setAttendanceFor } from "@ready-check/core/callOuts.js";
import { attendanceCard, MarkRefused, setNightMark } from "@ready-check/core/nightMarks.js";
import { nightPage } from "@ready-check/core/schedulePage.js";
import type { Guild, Person, RaidNight, Team, TeamMember } from "@ready-check/core/generated/prisma/client.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeTeamMember, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const SERVER = "111111111111111111";
const NOW = new Date("2027-01-04T15:00:00Z"); // Monday 9:00 AM Central
const LATER = new Date("2027-01-19T15:00:00Z"); // two Mondays on
let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let officer: Person;
let rae: Person;
let tia: Person;
let raePlace: TeamMember;
let nights: RaidNight[];
const as = (person: Person): Actor => ({ kind: "person", person });
const refused = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return err instanceof MarkRefused ? err.code : err instanceof AccessDenied ? "access" : String(err);
  }
  return "passed";
};

beforeEach(async () => {
  // Raiders see nights only where the site lets them in, and their guild does.
  setFeatures({ raidersOnSite: true });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  officer = await makePerson({ discordId: "920000000000000010", displayName: "officer" });
  rae = await makePerson({ discordId: "920000000000000011", displayName: "rae" });
  tia = await makePerson({ discordId: "920000000000000012", displayName: "tia" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago", raidersSignIn: true });
  await makeGuildRole(guild, officer, { roleId: "502", level: "OFFICER" });
  team = await makeForeverTeam(guild);
  for (const p of [rae, tia]) await makeGuildMember(guild, p);
  raePlace = await makeTeamMember(team, rae);
  await makeTeamMember(team, tia, tia, { type: "TRIAL" });
  await prisma.teamMember.updateMany({ where: { teamId: team.id }, data: { addedAt: new Date("2026-12-01T00:00:00Z") } });
  directory = new FakeDirectory().join(SERVER, officer.discordId, ["502"]).join(SERVER, rae.discordId).join(SERVER, tia.discordId);
  const weekly = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 1, hour: 19, minute: 0 });
  await addWeeklyRaid(directory, as(officer), { teamNightId: weekly.id, instance: "ONY", size: 40 });
  nights = await prisma.raidNight.findMany({ where: { teamId: team.id }, orderBy: { startsAt: "asc" } });
});
afterEach(() => {
  vi.useRealTimers();
  setFeatures();
});

describe("Take attendance", () => {
  it("waits for the night to start, then marks one tap at a time, audited, and Was there deletes the row", async () => {
    expect(await refused(setNightMark(directory, as(officer), { raidNightId: nights[0]!.id, teamMemberId: raePlace.id, mark: "NO_SHOW" }))).toBe("not_started");
    vi.setSystemTime(LATER);
    const r = await setNightMark(directory, as(officer), { raidNightId: nights[0]!.id, teamMemberId: raePlace.id, mark: "NO_SHOW" });
    expect(r).toMatchObject({ mark: "NO_SHOW", before: "THERE", changed: true });
    const ex = await setNightMark(directory, as(officer), { raidNightId: nights[0]!.id, teamMemberId: raePlace.id, mark: "EXCUSED" });
    expect(ex).toMatchObject({ before: "NO_SHOW", changed: true });
    expect(await prisma.nightMark.count()).toBe(1);
    const again = await setNightMark(directory, as(officer), { raidNightId: nights[0]!.id, teamMemberId: raePlace.id, mark: "EXCUSED" });
    expect(again.changed).toBe(false);
    await setNightMark(directory, as(officer), { raidNightId: nights[0]!.id, teamMemberId: raePlace.id, mark: "THERE" });
    expect(await prisma.nightMark.count()).toBe(0);
    const audit = await prisma.auditLog.findMany({ where: { action: "attendance.mark" }, orderBy: { id: "asc" } });
    expect(audit).toHaveLength(3);
    expect(audit.map((a) => a.change)).toEqual(expect.arrayContaining([
      { from: "THERE", to: "NO_SHOW" },
      { from: "NO_SHOW", to: "EXCUSED" },
      { from: "EXCUSED", to: "THERE" },
    ]));
    expect(audit.every((a) => a.subjectIds.includes(rae.id))).toBe(true);
  });

  it("is officers only, and refuses a called-out place, a bad mark and a cancelled night", async () => {
    await setAttendance(directory, as(rae), { raidNightId: nights[1]!.id, out: true });
    await cancelNight(directory, as(officer), nights[2]!.id);
    vi.setSystemTime(LATER);
    const mark = (by: Person, night: RaidNight, m: unknown) => refused(setNightMark(directory, as(by), { raidNightId: night.id, teamMemberId: raePlace.id, mark: m }));
    expect(await mark(rae, nights[0]!, "NO_SHOW")).toBe("access");
    expect(await mark(officer, nights[1]!, "NO_SHOW")).toBe("called_out");
    expect(await mark(officer, nights[0]!, "LATE")).toBe("bad_mark");
    expect(await mark(officer, nights[2]!, "NO_SHOW")).toBe("cancelled");
  });

  it("a call-out after the night takes the mark's place", async () => {
    vi.setSystemTime(LATER);
    await setNightMark(directory, as(officer), { raidNightId: nights[0]!.id, teamMemberId: raePlace.id, mark: "NO_SHOW" });
    await setAttendanceFor(directory, as(officer), { raidNightId: nights[0]!.id, teamMemberId: raePlace.id, out: true });
    expect(await prisma.nightMark.count()).toBe(0);
  });

  // The owner, 2027-01-02: attendance is the guild's to see.
  it("the night page sends marks once the night has started, to the guild as to officers, and who set them to nobody", async () => {
    expect((await nightPage(directory, as(officer), { raidNightId: nights[0]!.id })).marks).toBeUndefined();
    vi.setSystemTime(LATER);
    await setNightMark(directory, as(officer), { raidNightId: nights[0]!.id, teamMemberId: raePlace.id, mark: "NO_SHOW" });
    expect((await nightPage(directory, as(officer), { raidNightId: nights[0]!.id })).marks).toEqual({ [raePlace.id]: "NO_SHOW" });
    const raider = await nightPage(directory, as(rae), { raidNightId: nights[0]!.id });
    expect(raider.marks).toEqual({ [raePlace.id]: "NO_SHOW" });
    expect(raider.can.attendance).toBe(false);
    expect(JSON.stringify(raider)).not.toContain(officer.id);
  });
});

describe("the attendance card", () => {
  // Owner, 2026-12-30: the rank mark after each name; a mapped role counts, never a Discord id sent.
  it("the night page names who holds a mapped role, for the rank mark", async () => {
    directory.join(SERVER, rae.discordId, ["502"]);
    const page = await nightPage(directory, as(tia), { raidNightId: nights[0]!.id });
    const people = Object.fromEntries(page.people.map((p) => [p.teamMemberId, p]));
    expect(people[raePlace.id]).toMatchObject({ type: "RAIDER", lead: "OFFICER" });
    expect(page.people.find((p) => p.teamMemberId !== raePlace.id)).toMatchObject({ type: "TRIAL", lead: null });
    expect(JSON.stringify(page)).not.toContain(rae.discordId);
  });

  it("gives each night held one state, counts Showed up from there only, and leaves out cancelled nights", async () => {
    await setAttendance(directory, as(rae), { raidNightId: nights[1]!.id, out: true });
    await cancelNight(directory, as(officer), nights[2]!.id);
    vi.setSystemTime(LATER);
    await setNightMark(directory, as(officer), { raidNightId: nights[0]!.id, teamMemberId: raePlace.id, mark: "NO_SHOW" });
    vi.setSystemTime(new Date("2027-01-26T02:00:00Z"));
    const card = (await attendanceCard(raePlace.id))!;
    // Jan 4 no-show, Jan 11 called out, Jan 18 cancelled (left out), Jan 25 there.
    expect(card.nights.map((n) => n.state)).toEqual(["NO_SHOW", "CALLED_OUT", "THERE"]);
    expect(card).toMatchObject({ there: 1, calledOut: 1, noShows: 1, excused: 0, showedUp: 33 });
    expect(card.since).toMatchObject({ nights: 3, showedUp: 33 });
  });

  it("counts only nights since the place began, and is empty with none held", async () => {
    await prisma.teamMember.update({ where: { id: raePlace.id }, data: { addedAt: new Date("2027-01-20T00:00:00Z") } });
    vi.setSystemTime(LATER);
    const card = (await attendanceCard(raePlace.id))!;
    expect(card.nights).toEqual([]);
    expect(card.showedUp).toBeNull();
    expect(card.since.nights).toBe(0);
  });
});
