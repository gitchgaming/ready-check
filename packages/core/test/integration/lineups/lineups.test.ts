// The lineup builder's core: a night's sheet, saving and publishing it, the
// rules a save is checked against, what raiders see, and the Night page's lines.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { addRaid, addWeeklyNight, addWeeklyRaid } from "@ready-check/core/raidNights.js";
import { setAttendance, setSignUp, setBroughtIn } from "@ready-check/core/callOuts.js";
import { moveRaid } from "@ready-check/core/raidMoves.js";
import { lineupCards, lineupSheet, LineupRefused, nightLineupSummary, publishedRaid, saveLineup, type LineupRaid, type SheetSpot } from "@ready-check/core/lineups.js";
import { endPlace } from "@ready-check/core/teams.js";
import type { Guild, GuildMember, Person, RaidNight, Team, TeamMember } from "@ready-check/core/generated/prisma/client.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeRosterCharacter, makeSpec, makeTeamMember, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const SERVER = "111111111111111111";
const NOW = new Date("2027-01-04T15:00:00Z"); // Monday; the lockout turns on Tuesday
const NAMES = ["Aldo", "Brumm", "Cedra", "Dorn", "Elia", "Fenn", "Garo", "Hilda", "Ivo", "Jessa", "Kessa", "Lorn"];
let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let officer: Person;
let raiders: { person: Person; place: TeamMember; member: GuildMember }[];
let finn: Person;
let finnMember: GuildMember;
let wed: RaidNight;
const as = (person: Person): Actor => ({ kind: "person", person });
const refused = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    if (err instanceof AccessDenied) return "access";
    if (err instanceof LineupRefused) return err.code;
    throw err;
  }
  return "passed";
};
const sheet = (night = wed, who = officer) => lineupSheet(directory, as(who), { raidNightId: night.id });
const save = (spots: SheetSpot[], opts: { version?: number; publish?: boolean; night?: RaidNight; who?: Person; order?: string[] } = {}) =>
  saveLineup(directory, as(opts.who ?? officer), { raidNightId: (opts.night ?? wed).id, version: opts.version ?? 0, order: opts.order ?? [], spots, publish: opts.publish });
const spot = (raidId: string, i: number, group = 1, slot = i + 1, spec: "MAIN" | "OFF" = "MAIN"): SheetSpot => ({ raidId, group, slot, key: raiders[i]!.member.id, spec });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  officer = await makePerson({ discordId: "920000000000000010", displayName: "officer" });
  guild = await makeGuild({ serverId: SERVER });
  await makeGuildRole(guild, officer, { roleId: "502", level: "OFFICER" });
  team = await makeForeverTeam(guild);
  directory = new FakeDirectory().join(SERVER, officer.discordId, ["502"]);
  raiders = [];
  for (const [i, name] of NAMES.entries()) {
    const person = await makePerson({ discordId: `92000000000000010${String(i).padStart(2, "0")}`, displayName: name });
    const member = await makeGuildMember(guild, person);
    const place = await makeTeamMember(team, person, person, { addedAt: new Date("2026-12-01T00:00:00Z") });
    const healer = i % 3 === 1;
    const character = await makeCharacter(person, { firstName: name, lastName: "Vale", class: healer ? "PRIEST" : "WARRIOR" }, healer ? { spec: "Holy", role: "HEALER" } : { spec: "Arms", role: "DAMAGE" });
    if (i === 0) await makeSpec(character, { spec: "Protection", role: "TANK" });
    await makeRosterCharacter(place, character);
    directory.join(SERVER, person.discordId);
    raiders.push({ person, place, member });
  }
  finn = await makePerson({ discordId: "920000000000000099", displayName: "finn" });
  finnMember = await makeGuildMember(guild, finn);
  await makeCharacter(finn, { firstName: "Finn", lastName: "Drift", class: "ROGUE" }, { spec: "Combat", role: "DAMAGE" });
  directory.join(SERVER, finn.discordId);
  const weekly = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 3, hour: 19, minute: 0, lengthMinutes: 180 });
  await addWeeklyRaid(directory, as(officer), { teamNightId: weekly.id, instance: "HYJAL" });
  await addWeeklyRaid(directory, as(officer), { teamNightId: weekly.id, instance: "HYJAL" });
  await addWeeklyRaid(directory, as(officer), { teamNightId: weekly.id, instance: "BARROW" });
  wed = await prisma.raidNight.findFirstOrThrow({ where: { teamNightId: weekly.id }, orderBy: { startsAt: "asc" } });
});
afterEach(() => vi.useRealTimers());

const raidsOf = async (night = wed) => (await sheet(night)).raids;
const hyjal = async () => (await raidsOf()).filter((r) => r.instance === "HYJAL");
const barrow = async () => (await raidsOf()).find((r) => r.instance === "BARROW")!;

describe("cards", () => {
  const r = (id: string, instance: string, size: number, name: string): LineupRaid => ({ id, instance, size, name, label: `${name} (${size})`, groups: size / 5 });
  it("puts an instance's raids on one card up to a full raid, in the night's order", () => {
    const raids = [r("a", "ONY", 40, "Onyxia's Lair"), r("b", "HYJAL", 20, "Hyjal Summit 1"), r("c", "HYJAL", 20, "Hyjal Summit 2"), r("d", "HYJAL", 20, "Hyjal Summit 3"), r("e", "BARROW", 10, "Barrow Deeps")];
    const cards = lineupCards(raids, ["e", "a", "b", "c", "d"]);
    expect(cards.map((c) => [c.name, c.raidIds])).toEqual([
      ["Barrow Deeps", ["e"]],
      ["Onyxia's Lair", ["a"]],
      ["Hyjal Summit 1 and 2", ["b", "c"]],
      ["Hyjal Summit 3", ["d"]],
    ]);
    expect(cards[2]!.short).toBe("Hyjal 1 and 2");
    expect(lineupCards(raids, []).map((c) => c.key)).toEqual(["a", "b", "d", "e"]);
  });
});

describe("the sheet", () => {
  it("starts new, with the night's raids on cards and everyone in", async () => {
    const s = await sheet();
    expect(s).toMatchObject({ state: "NEW", version: 0, spots: [], carried: [] });
    expect(s.cards.map((c) => c.name)).toEqual(["Hyjal Summit", "Barrow Deeps"]);
    expect(s.cards[0]!.raidIds).toHaveLength(2);
    expect(s.people).toHaveLength(NAMES.length);
    expect(s.people.every((p) => p.state === "IN")).toBe(true);
    expect(s.people.find((p) => p.name === "Aldo Vale")).toMatchObject({ role: "DAMAGE", offRole: "TANK", offSpec: "Protection" });
    expect(s.people[0]!.attendance).toMatchObject({ satOut: null, noShows: 0, calledOut: 0 });
  });

  it("is for officers only, and never the agent", async () => {
    expect(await refused(sheet(wed, raiders[0]!.person))).toBe("access");
    expect(await refused(lineupSheet(directory, { kind: "agent", officer }, { raidNightId: wed.id }))).toBe("access");
    expect(await refused(save([], { who: raiders[0]!.person }))).toBe("access");
    expect(await refused(saveLineup(directory, { kind: "agent", officer }, { raidNightId: wed.id, version: 0, order: [], spots: [] }))).toBe("access");
    expect(await refused(lineupSheet(directory, as(officer), { raidNightId: "nope" }))).toBe("not_found");
  });
});

describe("saving", () => {
  it("saves a draft, then publishes it, each bumping the version", async () => {
    const [h1] = await hyjal();
    const first = await save([spot(h1!.id, 0), spot(h1!.id, 1)]);
    expect(first).toMatchObject({ version: 1, state: "DRAFT", publishedAt: null });
    let s = await sheet();
    expect(s.spots).toHaveLength(2);
    expect(s).toMatchObject({ state: "DRAFT", version: 1, savedBy: null });
    const published = await save(s.spots, { version: 1, publish: true });
    expect(published).toMatchObject({ version: 2, state: "PUBLISHED" });
    await save([...s.spots, spot(h1!.id, 2)], { version: 2 });
    s = await sheet();
    expect(s.state).toBe("PUBLISHED_DRAFT");
    expect(await prisma.lineupSpot.count({ where: { raidNightId: wed.id, published: true } })).toBe(2);
    expect(await prisma.lineupSpot.count({ where: { raidNightId: wed.id, published: false } })).toBe(3);
    const audit = await prisma.auditLog.findMany({ where: { action: { startsWith: "lineup." } }, orderBy: [{ at: "asc" }, { id: "asc" }] });
    expect(audit.map((a) => a.action).sort()).toEqual(["lineup.publish", "lineup.save", "lineup.save"]);
  });

  it("refuses a save over someone else's, naming when, and keeps theirs", async () => {
    const [h1] = await hyjal();
    await save([spot(h1!.id, 0)]);
    const err = await save([spot(h1!.id, 1)]).catch((e) => e);
    expect(err).toBeInstanceOf(LineupRefused);
    expect(err.code).toBe("stale");
    expect(err.detail.version).toBe(1);
    expect((await sheet()).spots.map((s) => s.key)).toEqual([raiders[0]!.member.id]);
  });

  it("lets exactly one of two first saves through", async () => {
    const [h1] = await hyjal();
    const results = await Promise.allSettled([save([spot(h1!.id, 0)]), save([spot(h1!.id, 1)])]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(lost.reason.code).toBe("stale");
    expect(await prisma.nightLineup.count()).toBe(1);
  });

  it("checks every spot is in a raid on the night, one person a spot", async () => {
    const [h1] = await hyjal();
    const b = await barrow();
    expect(await refused(save([spot(b.id, 0, 3)]))).toBe("bad_spot"); // a 10 has two groups
    expect(await refused(save([spot(h1!.id, 0, 1, 6)]))).toBe("bad_spot");
    expect(await refused(save([{ ...spot(h1!.id, 0), raidId: "00000000-0000-0000-0000-000000000001" }]))).toBe("bad_spot");
    expect(await refused(save([spot(h1!.id, 0, 1, 1), spot(h1!.id, 1, 1, 1)]))).toBe("slot_taken");
    expect(await refused(saveLineup(directory, as(officer), { raidNightId: wed.id, version: 0, order: [], spots: "x" }))).toBe("bad_request");
    expect(await refused(save([{ ...spot(h1!.id, 0), key: finnMember.id }]))).toBe("not_in");
  });

  it("plays a person once per card, but keeps an old clash a new order made", async () => {
    const [h1, h2] = await hyjal();
    const b = await barrow();
    expect(await refused(save([spot(h1!.id, 0), spot(h2!.id, 0, 1, 1)]))).toBe("twice");
    // Different cards are fine.
    await save([spot(h1!.id, 0), spot(b.id, 0)]);
    const err = await save([spot(h1!.id, 0), spot(h2!.id, 0, 1, 1)], { version: 1 }).catch((e) => e);
    expect(err.detail.names).toEqual(["Aldo Vale"]);
  });

  it("refuses an OS they don't have", async () => {
    const [h1] = await hyjal();
    expect(await refused(save([spot(h1!.id, 1, 1, 1, "OFF")]))).toBe("no_os");
    expect(await refused(save([spot(h1!.id, 0, 1, 1, "OFF")]))).toBe("passed");
  });

  it("refuses placing someone who called out, but keeps them where they were, marked", async () => {
    const [h1] = await hyjal();
    await save([spot(h1!.id, 0), spot(h1!.id, 2)]);
    await setAttendance(directory, as(raiders[2]!.person), { raidNightId: wed.id, out: true });
    const s = await sheet();
    expect(s.people.find((p) => p.key === raiders[2]!.member.id)).toMatchObject({ state: "OUT" });
    expect(s.spots).toHaveLength(2);
    // The stored spot survives a save; a new one for them does not.
    expect(await refused(save(s.spots, { version: 1 }))).toBe("passed");
    const err = await save([spot(h1!.id, 0), spot((await barrow()).id, 2)], { version: 2 }).catch((e) => e);
    expect(err).toMatchObject({ code: "not_in", detail: { names: ["Cedra Vale"] } });
  });

  it("lists someone taken off the team only while they hold a spot", async () => {
    const [h1] = await hyjal();
    await save([spot(h1!.id, 3)]);
    await endPlace(directory, as(officer), raiders[3]!.place.id, { version: raiders[3]!.place.version });
    let s = await sheet();
    expect(s.people.find((p) => p.key === raiders[3]!.member.id)).toMatchObject({ state: "GONE", name: "Dorn Vale" });
    await save([], { version: 1 });
    s = await sheet();
    expect(s.people.find((p) => p.key === raiders[3]!.member.id)).toBeUndefined();
  });

  it("lists a Freelancer once they're brought in", async () => {
    await setSignUp(directory, as(finn), { raidNightId: wed.id, on: true });
    expect((await sheet()).people.find((p) => p.key === finnMember.id)).toBeUndefined();
    expect((await sheet()).waiting).toBe(1);
    await setBroughtIn(directory, as(officer), { raidNightId: wed.id, memberId: finnMember.id, in: true });
    const s = await sheet();
    expect(s.people.find((p) => p.key === finnMember.id)).toMatchObject({ type: "FREE_LANCER", state: "IN", name: "Finn Drift" });
    const [h1] = await hyjal();
    expect(await refused(save([{ ...spot(h1!.id, 0), key: finnMember.id }]))).toBe("passed");
  });

  it("stays editable once the night has started, and stores the order", async () => {
    const [h1, h2] = await hyjal();
    const b = await barrow();
    vi.setSystemTime(new Date(wed.startsAt.getTime() + 3600_000));
    await save([spot(h1!.id, 0)], { order: [b.id, h1!.id, h2!.id] });
    const s = await sheet();
    expect(s.night.started).toBe(true);
    expect(s.cards.map((c) => c.instance)).toEqual(["BARROW", "HYJAL"]);
  });
});

describe("what raiders see", () => {
  beforeEach(async () => {
    await prisma.guild.update({ where: { id: guild.id }, data: { raidersSignIn: true } });
    const { setFeatures } = await import("@ready-check/core/features.js");
    setFeatures({ raidersOnSite: true });
  });
  afterEach(async () => (await import("@ready-check/core/features.js")).setFeatures());

  it("sees only what's published, never the draft", async () => {
    const [h1] = await hyjal();
    const me = raiders[1]!.person;
    await save([spot(h1!.id, 0)]);
    expect(await refused(publishedRaid(directory, as(me), { raidNightId: wed.id, raidId: h1!.id }))).toBe("not_found");
    expect((await nightLineupSummary(wed.id, me.id, false)).publishedRaidIds).toEqual([]);
    await save([spot(h1!.id, 0), spot(h1!.id, 1, 2, 1)], { version: 1, publish: true });
    await save([spot(h1!.id, 2)], { version: 2 });
    const seen = await publishedRaid(directory, as(me), { raidNightId: wed.id, raidId: h1!.id });
    expect(seen.spots.map((s) => [s.group, s.slot, s.person?.name, s.person?.me])).toEqual([
      [1, 1, "Aldo Vale", false],
      [2, 1, "Brumm Vale", true],
    ]);
    expect(JSON.stringify(seen)).not.toMatch(/personId|discordId|Cedra/);
    const summary = await nightLineupSummary(wed.id, me.id, false);
    expect(summary.state).toBeNull();
    expect(summary.toFill).toBeNull();
    expect(summary.mine).toEqual([
      { card: "Hyjal Summit", raidId: h1!.id, raid: h1!.name, group: 2, os: null, state: "placed" },
    ]);
    // Barrow was published with nobody on it: nothing to view, no line.
    expect(summary.publishedRaidIds).toEqual([h1!.id]);
  });

  it("shows a spot whose person called out as open, and counts it for officers", async () => {
    const [h1] = await hyjal();
    await save([spot(h1!.id, 0), spot(h1!.id, 2)], { publish: true });
    await setAttendance(directory, as(raiders[2]!.person), { raidNightId: wed.id, out: true });
    const seen = await publishedRaid(directory, as(raiders[1]!.person), { raidNightId: wed.id, raidId: h1!.id });
    expect(seen.spots[1]!.person).toBeNull();
    expect((await nightLineupSummary(wed.id, officer.id, true)).toFill).toBe(1);
  });
});

describe("a raid that continues", () => {
  it("starts the next night's sheet from the last night's lineup, unsaved", async () => {
    const [h1] = await hyjal();
    await save([spot(h1!.id, 0), spot(h1!.id, 1)], { publish: true });
    const { night: fri } = await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-08", hour: 19, minute: 0, instance: "BARROW" });
    vi.setSystemTime(new Date(wed.startsAt.getTime() + 3600_000));
    await moveRaid(directory, as(officer), { raidId: h1!.id, toNightId: fri.id });
    const next = await sheet(fri);
    expect(next.carried).toEqual([h1!.id]);
    expect(next.spots.filter((s) => s.raidId === h1!.id)).toHaveLength(2);
    // The first night keeps its lineup for the raid that ran there.
    const first = await sheet(wed);
    expect(first.raids.map((r) => r.id)).toContain(h1!.id);
    expect(first.spots.filter((s) => s.raidId === h1!.id)).toHaveLength(2);
  });
});
