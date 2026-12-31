// Piece 6: call-outs. A Raider or Trial calls out of a night (every raid on
// it at once) until it starts, and comes back in; Undo sets the state it
// names. The post's counts follow; ended places' call-outs stop counting.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { addOneOffNight, addWeeklyNight, addWeeklyRaid, cancelNight } from "@ready-check/core/raidNights.js";
import { attendanceRefusal, myAttendance, setAttendance } from "@ready-check/core/callOuts.js";
import type { Guild, Person, RaidNight, Team } from "@ready-check/core/generated/prisma/client.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeTeamMember, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";
import { schedulePostState } from "@ready-check/core/schedulePost.js";

const SERVER = "111111111111111111";
const NOW = new Date("2027-01-04T15:00:00Z"); // Monday 9:00 AM Central
let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let officer: Person;
let rae: Person;
let tia: Person;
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
  const weekly = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 1, hour: 19, minute: 0 });
  await addWeeklyRaid(directory, as(officer), { teamNightId: weekly.id, instance: "ONY", size: 40 });
  await addWeeklyRaid(directory, as(officer), { teamNightId: weekly.id, instance: "BARROW", size: 10 });
  monday = await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id }, orderBy: { startsAt: "asc" } });
});
afterEach(() => vi.useRealTimers());

describe("call-outs", () => {
  it("calls out of a whole night with one row, and the post's counts follow", async () => {
    const r = await setAttendance(directory, as(rae), { raidNightId: monday.id, out: true });
    expect(r).toMatchObject({ out: true, changed: true, teamName: "Main Raid" });
    expect(await prisma.callOut.count({ where: { raidNightId: monday.id, endedAt: null } })).toBe(1);
    const post = (await schedulePostState(team.id))!;
    expect([post.raiders, post.trials, post.next!.raidersOut, post.next!.trialsOut]).toEqual([1, 1, 1, 0]);
    expect(post.coming[0]!.raidersOut).toBe(0); // only that night
    expect(await prisma.auditLog.count({ where: { action: "attendance.out" } })).toBe(1);
  });

  it("comes back in, keeps the row as history, and Undo sets what it names (twice is a no-op)", async () => {
    await setAttendance(directory, as(tia), { raidNightId: monday.id, out: true });
    const back = await setAttendance(directory, as(tia), { raidNightId: monday.id, out: false });
    expect(back).toMatchObject({ out: false, changed: true });
    const again = await setAttendance(directory, as(tia), { raidNightId: monday.id, out: false });
    expect(again.changed).toBe(false);
    expect(await prisma.callOut.count({ where: { raidNightId: monday.id } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: { in: ["attendance.out", "attendance.in"] } } })).toBe(2);
    expect((await setAttendance(directory, as(tia), { raidNightId: monday.id, out: "toggle" })).out).toBe(true);
    expect((await setAttendance(directory, as(tia), { raidNightId: monday.id, out: "toggle" })).out).toBe(false);
  });

  it("can't change once the night starts", async () => {
    vi.setSystemTime(monday.startsAt);
    expect(await refused(setAttendance(directory, as(rae), { raidNightId: monday.id, out: true }))).toBe("started");
  });

  it("can't call out of a cancelled night or one with no raids, but can come back in", async () => {
    await setAttendance(directory, as(rae), { raidNightId: monday.id, out: true });
    await cancelNight(directory, as(officer), monday.id);
    expect(await refused(setAttendance(directory, as(tia), { raidNightId: monday.id, out: true }))).toBe("cancelled");
    expect((await setAttendance(directory, as(rae), { raidNightId: monday.id, out: false })).changed).toBe(true);
    const empty = await addOneOffNight(directory, as(officer), { teamId: team.id, date: "2027-01-06", hour: 19, minute: 0 });
    expect(await refused(setAttendance(directory, as(rae), { raidNightId: empty.id, out: true }))).toBe("no_raids");
  });

  it("refuses anyone not on the team, an officer off it, and a Freelancer", async () => {
    expect(await refused(setAttendance(directory, as(officer), { raidNightId: monday.id, out: true }))).toBe("access");
    const other = await makeForeverTeam(guild, { name: "Alt Raid" });
    const fran = await makePerson({ discordId: "920000000000000013", displayName: "fran" });
    await makeGuildMember(guild, fran);
    directory.join(SERVER, fran.discordId);
    await makeTeamMember(other, fran);
    expect(await refused(setAttendance(directory, as(fran), { raidNightId: monday.id, out: true }))).toBe("access");
    expect(await refused(setAttendance(directory, as(rae), { raidNightId: "not-a-uuid", out: true }))).toBe("not_found");
  });

  it("stops counting a call-out once the place ends, and doesn't carry it to a new place", async () => {
    await setAttendance(directory, as(rae), { raidNightId: monday.id, out: true });
    await prisma.teamMember.updateMany({ where: { personId: rae.id }, data: { endedAt: new Date() } });
    let post = (await schedulePostState(team.id))!;
    expect([post.raiders, post.next!.raidersOut]).toEqual([0, 0]);
    await makeTeamMember(team, rae);
    post = (await schedulePostState(team.id))!;
    expect([post.raiders, post.next!.raidersOut]).toEqual([1, 0]);
  });

  it("lists a raider's own coming nights with their state, on this server's teams only", async () => {
    await setAttendance(directory, as(rae), { raidNightId: monday.id, out: true });
    const [mine] = await myAttendance(directory, as(rae), { serverId: SERVER });
    expect(mine).toMatchObject({ teamName: "Main Raid", type: "RAIDER", timezone: "America/Chicago" });
    expect(mine!.nights[0]).toMatchObject({ id: monday.id, out: true });
    expect(mine!.nights[1]!.out).toBe(false);
    expect(await myAttendance(directory, as(rae), { serverId: "999" })).toEqual([]);
    expect(await myAttendance(directory, as(officer), { serverId: SERVER })).toEqual([]);
  });

  it("refuses the agent", async () => {
    expect(await refused(setAttendance(directory, { kind: "agent", officer: rae } as Actor, { raidNightId: monday.id, out: true }))).toBe("access");
  });
});
