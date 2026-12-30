// Piece 10, the lineup builder's core: one sheet per night, Save draft and
// Publish night under one lock per night, the rules a sheet keeps, what
// raiders see (published only), Your spots, and Sat out on the attendance
// card and the picked person's box.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { addRaid, addWeeklyNight, addWeeklyRaid } from "@ready-check/core/raidNights.js";
import { setAttendance } from "@ready-check/core/callOuts.js";
import { attendanceCard } from "@ready-check/core/nightMarks.js";
import { LineupRefused, lineupByPath, lineupSheet, nightOrder, postsAt, publishedLineup, raidSlug, saveLineup, spotsLine, type Spot } from "@ready-check/core/lineups.js";
import type { Guild, Person, RaidNight, Team, TeamMember } from "@ready-check/core/generated/prisma/client.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeRosterCharacter, makeSpec, makeTeamMember, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const SERVER = "111111111111111111";
const NOW = new Date("2027-01-04T15:00:00Z"); // Monday 9:00 AM Central
let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let officer: Person;
let rae: Person;
let tia: Person;
let raePlace: TeamMember;
let tiaPlace: TeamMember;
let night: RaidNight;
let ony: string;
let hyjal: string[];
const as = (person: Person): Actor => ({ kind: "person", person });
const refused = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return err instanceof LineupRefused ? err.code : err instanceof AccessDenied ? "access" : String(err);
  }
  return "passed";
};
const spot = (raidId: string, group: number, slot: number, teamMemberId: string, spec: string): Spot => ({ raidId, group, slot, teamMemberId, spec, offSpec: false });
const save = (spots: Spot[], over: { version?: number; publish?: boolean; order?: string[] } = {}) =>
  saveLineup(directory, as(officer), { raidNightId: night.id, version: over.version ?? 0, order: over.order ?? [], spots, publish: over.publish });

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
  raePlace = await makeTeamMember(team, rae);
  tiaPlace = await makeTeamMember(team, tia, tia, { type: "TRIAL" });
  const raeChar = await makeCharacter(rae, { firstName: "Rae", lastName: "Stone", class: "WARRIOR" }, { spec: "Protection", role: "TANK" });
  await makeSpec(raeChar, { spec: "Fury", role: "DAMAGE" });
  await makeRosterCharacter(raePlace, raeChar);
  await makeRosterCharacter(tiaPlace, await makeCharacter(tia, { firstName: "Tia", lastName: "Moon", class: "PRIEST" }, { spec: "Holy", role: "HEALER" }));
  await prisma.teamMember.updateMany({ where: { teamId: team.id }, data: { addedAt: new Date("2026-12-01T00:00:00Z") } });
  directory = new FakeDirectory().join(SERVER, officer.discordId, ["502"]).join(SERVER, rae.discordId).join(SERVER, tia.discordId);
  const weekly = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 1, hour: 19, minute: 0 });
  await addWeeklyRaid(directory, as(officer), { teamNightId: weekly.id, instance: "ONY", size: 40 });
  await addWeeklyRaid(directory, as(officer), { teamNightId: weekly.id, instance: "HYJAL", size: 20 });
  await addWeeklyRaid(directory, as(officer), { teamNightId: weekly.id, instance: "HYJAL", size: 20 });
  night = (await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id }, orderBy: { startsAt: "asc" } }))!;
  // In the sheet's own order: Onyxia's Lair, then Hyjal Summit 1 and 2.
  const raids = (await lineupSheet(directory, as(officer), { raidNightId: night.id })).raids;
  ony = raids[0]!.id;
  hyjal = [raids[1]!.id, raids[2]!.id];
});
afterEach(() => vi.useRealTimers());

describe("the sheet", () => {
  it("lists the night's raids by instance, everyone in, and nobody placed yet", async () => {
    const sheet = await lineupSheet(directory, as(officer), { raidNightId: night.id });
    expect(sheet.order).toEqual(["ONY", "HYJAL"]);
    expect(sheet.raids.map((r) => r.name)).toEqual(["Onyxia's Lair", "Hyjal Summit 1", "Hyjal Summit 2"]);
    expect(sheet.people.map((p) => [p.name, p.state, p.main?.spec, p.off?.spec ?? null])).toEqual([
      ["Rae Stone", "IN", "Protection", "Fury"],
      ["Tia Moon", "IN", "Holy", null],
    ]);
    expect(sheet.people[0]!.attendance).toEqual({ sat: 0, lastSat: null, noShows: 0, lastNoShow: null, calledOut: 0 });
    expect(sheet.spots).toEqual([]);
    expect(sheet.published).toBeNull();
    expect(sheet.version).toBe(0);
  });

  it("is officers only, and raiders see nothing until Publish night", async () => {
    expect(await refused(lineupSheet(directory, as(rae), { raidNightId: night.id }))).toBe("access");
    expect(await refused(save([]))).toBe("passed");
    expect(await publishedLineup(directory, as(rae), { raidNightId: night.id })).toBeNull();
    expect(await refused(saveLineup(directory, as(rae), { raidNightId: night.id, version: 1, order: [], spots: [] }))).toBe("access");
  });

  it("orders instances as saved, then any others by size", () => {
    const raids = [{ instance: "ONY", size: 40 }, { instance: "HYJAL", size: 20 }, { instance: "BARROW", size: 10 }];
    expect(nightOrder([], raids)).toEqual(["ONY", "HYJAL", "BARROW"]);
    expect(nightOrder(["BARROW", "NAXX", "BARROW"], raids)).toEqual(["BARROW", "ONY", "HYJAL"]);
  });
});

describe("Save draft and Publish night", () => {
  it("saves a draft, bumps the version, and a second save from the old version is refused", async () => {
    const r = await save([spot(ony, 1, 1, raePlace.id, "Protection"), spot(hyjal[0]!, 1, 1, raePlace.id, "Fury")], { order: ["HYJAL", "ONY"] });
    expect(r).toEqual({ version: 1, published: false, spots: 2 });
    expect(await refused(save([], { version: 0 }))).toBe("lineup_changed");
    const sheet = await lineupSheet(directory, as(officer), { raidNightId: night.id });
    expect(sheet.order).toEqual(["HYJAL", "ONY"]);
    expect(sheet.spots.find((s) => s.raidId === hyjal[0])).toMatchObject({ spec: "Fury", offSpec: true });
    expect(await prisma.auditLog.count({ where: { action: "lineup.save" } })).toBe(1);
  });

  it("publishes a copy raiders see; a later draft changes nothing for them until published again", async () => {
    await save([spot(ony, 2, 3, raePlace.id, "Protection")], { publish: true });
    const seen = await publishedLineup(directory, as(rae), { raidNightId: night.id });
    expect(seen!.spots).toEqual([spot(ony, 2, 3, raePlace.id, "Protection")]);
    expect(seen!.people.map((p) => p.name)).toEqual(["Rae Stone"]);
    expect(seen!.people[0]!.attendance).toBeUndefined();
    await save([spot(ony, 1, 1, tiaPlace.id, "Holy")], { version: 1 });
    expect((await publishedLineup(directory, as(rae), { raidNightId: night.id }))!.spots[0]!.teamMemberId).toBe(raePlace.id);
    expect((await lineupSheet(directory, as(officer), { raidNightId: night.id })).published!.changedSince).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: "lineup.publish" } })).toBe(1);
  });

  it("refuses Publish night with nobody placed", async () => {
    expect(await refused(save([], { publish: true }))).toBe("nothing_to_publish");
  });

  it("keeps every rule: a spot in the raid, one person per slot, once per instance, MS or OS only", async () => {
    expect(await refused(save([spot(hyjal[0]!, 5, 1, raePlace.id, "Protection")]))).toBe("bad_spot"); // a 20 has 4 groups
    expect(await refused(save([spot(ony, 1, 1, raePlace.id, "Protection"), spot(ony, 1, 1, tiaPlace.id, "Holy")]))).toBe("slot_taken");
    expect(await refused(save([spot(hyjal[0]!, 1, 1, raePlace.id, "Protection"), spot(hyjal[1]!, 1, 1, raePlace.id, "Fury")]))).toBe("twice");
    expect(await refused(save([spot(ony, 1, 1, raePlace.id, "Arms")]))).toBe("bad_spec");
    expect(await refused(save([{ raidId: ony, group: 9, slot: 1, teamMemberId: raePlace.id, spec: "Protection", offSpec: false }]))).toBe("bad_spot");
  });

  it("won't add someone who called out, but keeps a spot they had, marked out", async () => {
    await setAttendance(directory, as(tia), { raidNightId: night.id, out: true });
    expect(await refused(save([spot(ony, 1, 1, tiaPlace.id, "Holy")]))).toBe("not_available");
    await setAttendance(directory, as(tia), { raidNightId: night.id, out: false });
    await save([spot(ony, 1, 1, tiaPlace.id, "Holy")]);
    await setAttendance(directory, as(tia), { raidNightId: night.id, out: true });
    expect(await refused(save([spot(ony, 1, 2, tiaPlace.id, "Holy")], { version: 1 }))).toBe("passed");
    const sheet = await lineupSheet(directory, as(officer), { raidNightId: night.id });
    expect(sheet.people.find((p) => p.teamMemberId === tiaPlace.id)!.state).toBe("OUT");
  });
});

describe("Your spots and the read-only page's address", () => {
  it("names each spot in the night's order, the spec only when it isn't their main", async () => {
    await save([spot(ony, 4, 1, raePlace.id, "Protection"), spot(hyjal[1]!, 2, 1, raePlace.id, "Fury")], { publish: true });
    expect(await spotsLine(night.id, rae.id)).toBe("Onyxia's Lair: group 4 · Hyjal Summit 2: group 2 (Fury)");
    expect(await spotsLine(night.id, tia.id)).toBeNull();
  });

  it("finds a published raid by date and slug, for the team's own people", async () => {
    await save([spot(hyjal[0]!, 1, 1, raePlace.id, "Protection")], { publish: true });
    expect(raidSlug("Hyjal Summit 1")).toBe("hyjal-summit-1");
    const found = await lineupByPath(directory, as(tia), { teamId: team.id, date: "2027-01-04", raid: "hyjal-summit-1" });
    expect(found?.raidId).toBe(hyjal[0]);
    expect(await lineupByPath(directory, as(tia), { teamId: team.id, date: "2027-01-04", raid: "nope" })).toBeNull();
  });

  it("posts 24 hours before the night, or on publish when later", () => {
    const starts = new Date("2027-01-05T01:00:00Z");
    expect(postsAt(starts, new Date("2027-01-01T00:00:00Z"))).toEqual(new Date("2027-01-04T01:00:00Z"));
    expect(postsAt(starts, new Date("2027-01-04T12:00:00Z"))).toEqual(new Date("2027-01-04T12:00:00Z"));
  });
});

describe("Sat out", () => {
  it("counts an instance where someone in was placed in none of its raids, on the card and the picked person's box", async () => {
    await save([spot(ony, 1, 1, raePlace.id, "Protection"), spot(ony, 1, 2, tiaPlace.id, "Holy"), spot(hyjal[0]!, 1, 1, raePlace.id, "Fury")], { publish: true });
    vi.setSystemTime(new Date("2027-01-06T15:00:00Z"));
    const card = await attendanceCard(tiaPlace.id);
    expect(card).toMatchObject({ there: 1, sat: 0, sits: 1, showedUp: 100 });
    const benched = await attendanceCard(raePlace.id);
    expect(benched).toMatchObject({ there: 1, sits: 0 });
    const sheet = await lineupSheet(directory, as(officer), { raidNightId: night.id });
    expect(sheet.people.find((p) => p.teamMemberId === tiaPlace.id)!.attendance).toMatchObject({ sat: 1 });
  });

  it("a night where they were placed in nothing is a sat night, which still counts as showing up", async () => {
    await save([spot(ony, 1, 1, raePlace.id, "Protection")], { publish: true });
    vi.setSystemTime(new Date("2027-01-06T15:00:00Z"));
    const card = await attendanceCard(tiaPlace.id);
    expect(card).toMatchObject({ there: 0, sat: 1, sits: 2, showedUp: 100 });
    expect(card!.nights[0]!.state).toBe("SAT");
  });

  it("off-night raids never count", async () => {
    const r = await addRaid(directory, as(officer), { teamId: team.id, kind: "OFF_NIGHT", date: "2027-01-07", hour: 19, minute: 0, instance: "BARROW" });
    vi.setSystemTime(new Date("2027-01-09T15:00:00Z"));
    void r;
    expect((await attendanceCard(tiaPlace.id))!.sits).toBe(0);
  });
});
