// Piece 6: a night's roster (in by role and class, called out, by roster
// main's name) for the team's own people and officers only, and officers
// calling someone out or back in, even once the night has started.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { setFeatures } from "@ready-check/core/features.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { addWeeklyNight, addWeeklyRaid, cancelNight } from "@ready-check/core/raidNights.js";
import { attendanceRefusal, setAttendance, setAttendanceFor } from "@ready-check/core/callOuts.js";
import { nightPage } from "@ready-check/core/schedulePage.js";
import type { Guild, Person, RaidNight, Team, TeamMember } from "@ready-check/core/generated/prisma/client.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeRosterCharacter, makeTeamMember, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";
import { viewSchedule } from "@ready-check/core/schedulePost.js";

const SERVER = "111111111111111111";
const NOW = new Date("2027-01-04T15:00:00Z");
let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let officer: Person;
let tank: Person;
let healer: Person;
let trial: Person;
let healerPlace: TeamMember;
let monday: RaidNight;
const as = (person: Person): Actor => ({ kind: "person", person });
const refused = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return attendanceRefusal(err) ?? (err instanceof AccessDenied ? "access" : String(err));
  }
  return "passed";
};

async function placed(person: Person, type: "RAIDER" | "TRIAL", char: Parameters<typeof makeCharacter>[1], spec: Parameters<typeof makeCharacter>[2]) {
  await makeGuildMember(guild, person);
  const place = await makeTeamMember(team, person, person, { type });
  await makeRosterCharacter(place, await makeCharacter(person, char, spec));
  directory.join(SERVER, person.discordId);
  return place;
}

beforeEach(async () => {
  // Raiders see nights only where the site lets them in, and their guild does.
  setFeatures({ raidersOnSite: true });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  officer = await makePerson({ discordId: "920000000000000010", displayName: "officer" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago", raidersSignIn: true });
  await makeGuildRole(guild, officer, { roleId: "502", level: "OFFICER" });
  team = await makeForeverTeam(guild);
  directory = new FakeDirectory().join(SERVER, officer.discordId, ["502"]);
  tank = await makePerson({ discordId: "920000000000000011", displayName: "t" });
  healer = await makePerson({ discordId: "920000000000000012", displayName: "h" });
  trial = await makePerson({ discordId: "920000000000000013", displayName: "d" });
  await placed(tank, "RAIDER", { firstName: "Grom", lastName: "Shield", class: "WARRIOR" }, { spec: "Protection", role: "TANK" });
  healerPlace = await placed(healer, "RAIDER", { firstName: "Anduin", lastName: "Light", class: "PRIEST" }, { spec: "Holy", role: "HEALER" });
  await placed(trial, "TRIAL", { firstName: "Jaina", lastName: "Frost", class: "MAGE" }, { spec: "Frost", role: "DAMAGE" });
  const weekly = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 1, hour: 19, minute: 0 });
  await addWeeklyRaid(directory, as(officer), { teamNightId: weekly.id, instance: "ONY", size: 40 });
  monday = await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id }, orderBy: { startsAt: "asc" } });
});
afterEach(() => {
  vi.useRealTimers();
  setFeatures();
});

describe("a night's roster", () => {
  it("lists who's in with their main's name, class and role, and who called out", async () => {
    await setAttendance(directory, as(healer), { raidNightId: monday.id, out: true });
    const r = await nightPage(directory, as(tank), { raidNightId: monday.id });
    const people = [...r.people].sort((a, b) => a.name!.localeCompare(b.name!));
    expect(people.filter((p) => !p.out).map((p) => [p.name, p.wowClass, p.role, p.type])).toEqual([
      ["Grom Shield", "WARRIOR", "TANK", "RAIDER"],
      ["Jaina Frost", "MAGE", "DAMAGE", "TRIAL"],
    ]);
    expect(people.filter((p) => p.out).map((p) => p.name)).toEqual(["Anduin Light"]);
    expect(r.night.raids).toMatchObject([{ instance: "ONY", size: 40, title: null, cancelled: false }]);
  });

  it("is for officers and the guild's approved members, nobody else", async () => {
    expect((await nightPage(directory, as(officer), { raidNightId: monday.id })).people).toHaveLength(3);
    const member = await makePerson({ discordId: "920000000000000014", displayName: "m" });
    await makeGuildMember(guild, member);
    directory.join(SERVER, member.discordId);
    // A Freelancer sees the night they may sign up for.
    expect((await nightPage(directory, as(member), { raidNightId: monday.id })).people).toHaveLength(3);
    await prisma.guildMember.updateMany({ where: { personId: member.id }, data: { status: "PENDING" } });
    await expect(nightPage(directory, as(member), { raidNightId: monday.id })).rejects.toBeInstanceOf(AccessDenied);
    await expect(viewSchedule(directory, as(member), { teamId: team.id })).rejects.toBeInstanceOf(AccessDenied);
  });

  it("shows the viewer's own call-outs on the schedule", async () => {
    await setAttendance(directory, as(healer), { raidNightId: monday.id, out: true });
    const v = (await viewSchedule(directory, as(healer), { teamId: team.id }))!;
    expect([...v.myOut]).toEqual([monday.id]);
    expect(v.onTeam).toBe(true);
    expect((await viewSchedule(directory, as(officer), { teamId: team.id }))!.onTeam).toBe(false);
  });
});

describe("officers calling someone out", () => {
  it("calls someone out and back in, naming the officer as actor", async () => {
    const r = await setAttendanceFor(directory, as(officer), { raidNightId: monday.id, teamMemberId: healerPlace.id, out: true });
    expect(r).toMatchObject({ out: true, changed: true });
    const row = await prisma.auditLog.findFirstOrThrow({ where: { action: "attendance.out" } });
    expect(row.actorPersonId).toBe(officer.id);
    expect(row.subjectIds).toEqual([healer.id]);
    expect((await setAttendanceFor(directory, as(officer), { raidNightId: monday.id, teamMemberId: healerPlace.id, out: true })).changed).toBe(false);
    expect((await setAttendanceFor(directory, as(officer), { raidNightId: monday.id, teamMemberId: healerPlace.id, out: false })).changed).toBe(true);
  });

  it("works after the night starts, but not on a cancelled night", async () => {
    vi.setSystemTime(new Date(monday.startsAt.getTime() + 60_000));
    expect(await refused(setAttendance(directory, as(healer), { raidNightId: monday.id, out: true }))).toBe("started");
    expect(await refused(setAttendanceFor(directory, as(officer), { raidNightId: monday.id, teamMemberId: healerPlace.id, out: true }))).toBe("passed");
    vi.setSystemTime(NOW);
    const next = await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id, startsAt: { gt: monday.startsAt } }, orderBy: { startsAt: "asc" } });
    await cancelNight(directory, as(officer), next.id);
    expect(await refused(setAttendanceFor(directory, as(officer), { raidNightId: next.id, teamMemberId: healerPlace.id, out: true }))).toBe("cancelled");
  });

  it("refuses a raider, the agent, and a place on another team", async () => {
    expect(await refused(setAttendanceFor(directory, as(tank), { raidNightId: monday.id, teamMemberId: healerPlace.id, out: true }))).toBe("access");
    expect(await refused(setAttendanceFor(directory, { kind: "agent", officer } as Actor, { raidNightId: monday.id, teamMemberId: healerPlace.id, out: true }))).toBe("access");
    const other = await makeForeverTeam(guild, { name: "Alt Raid" });
    const elsewhere = await makeTeamMember(other, healer);
    expect(await refused(setAttendanceFor(directory, as(officer), { raidNightId: monday.id, teamMemberId: elsewhere.id, out: true }))).toBe("access"); // the target names a place on another team
  });
});
