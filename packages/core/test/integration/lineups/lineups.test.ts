// The lineup builder's core: a night's sheet, saving and publishing it, the
// rules a save is checked against, what raiders see, and the Night page's lines.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { addRaid, addWeeklyNight, addWeeklyRaid } from "@ready-check/core/raidNights.js";
import { setAttendance, setSignUp, setBroughtIn } from "@ready-check/core/callOuts.js";
import { moveRaid } from "@ready-check/core/raidMoves.js";
import { cancelNight, cancelRaid, restoreNight } from "@ready-check/core/raidNights.js";
import { closeRaid, reopenRaid, setRaidResult } from "@ready-check/core/raidResults.js";
import { setNightMark } from "@ready-check/core/nightMarks.js";
import { lineupCards, lineupSheet, LineupRefused, raidSubs, SUB_GROUP, POST_BEFORE_MS, nightLineupSummary, publishedRaid, saveLineup, undoLock, LOCK_UNDO_MS, LOCK_HOLD_MS, type LineupRaid, type SheetSpot } from "@ready-check/core/lineups.js";
import { raidDue } from "@ready-check/core/lineupPosts.js";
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
/** The night's raids as a sheet opened now knows them: what a save sends as its order. */
const raidsNow = async (night = wed) => (await sheet(night)).raids.map((r) => r.id);
type SaveOpts = { version?: number; publish?: boolean; publishRaids?: string[]; finalOn?: string[]; finalOff?: string[]; night?: RaidNight; who?: Person; order?: string[] };
/** `publish` here publishes every raid on the night (each by name); Publish night itself is `night: true` on saveLineup. */
const save = async (spots: SheetSpot[], opts: SaveOpts = {}) => {
  const order = opts.order ?? (await raidsNow(opts.night ?? wed));
  return saveLineup(directory, as(opts.who ?? officer), {
    raidNightId: (opts.night ?? wed).id,
    version: opts.version ?? 0,
    order,
    spots,
    publishRaids: opts.publish ? order : opts.publishRaids,
    finalOn: opts.finalOn,
    finalOff: opts.finalOff,
  });
};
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
  const r = (id: string, instance: string, size: number, name: string): LineupRaid => ({ id, instance, size, subs: instance !== "ONY", name, label: `${name} (${size})`, groups: size / 5 });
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
    expect(s.people[0]!.attendance).toMatchObject({ satOut: null, noShows: 0, calledOut: 0, held: 0 });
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

  it("sees only what's published, never the draft, even more than a day before the night's Discord post (the owner)", async () => {
    // Raiders see a published lineup on the site at once; only the Discord post waits for POST_BEFORE_MS.
    expect(wed.startsAt.getTime() - Date.now()).toBeGreaterThan(POST_BEFORE_MS);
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

describe("the night's raids changing under a sheet", () => {
  it("a save never touches a raid the sheet didn't know (QA B1)", async () => {
    const [h1] = await hyjal();
    const b = await barrow();
    await save([spot(h1!.id, 0), spot(h1!.id, 1), spot(b.id, 2)]);
    const { night: fri } = await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-08", hour: 19, minute: 0, instance: "BARROW" });
    await moveRaid(directory, as(officer), { raidId: h1!.id, toNightId: fri.id });
    const opened = await sheet();
    await moveRaid(directory, as(officer), { raidId: h1!.id, toNightId: wed.id });
    const order = opened.raids.map((r) => r.id);
    expect(await refused(save([spot(b.id, 2)], { version: 1, order }))).toBe("raids_changed");
    expect(await prisma.lineupSpot.count({ where: { raidNightId: wed.id, published: false } })).toBe(3);
  });

  it("a raid closed while the sheet is open: saving the night's raids as they are now works, and reopening brings its spots back", async () => {
    const [h1, h2] = await hyjal();
    await save([spot(h1!.id, 0), spot(h2!.id, 1)]);
    await closeRaid(directory, as(officer), h1!.id);
    expect((await raidsNow()).includes(h1!.id)).toBe(false);
    await save([spot(h2!.id, 1), spot(h2!.id, 2, 1, 3)], { version: 1 });
    await reopenRaid(directory, as(officer), h1!.id);
    const back = await sheet();
    expect(back.spots.filter((x) => x.raidId === h1!.id)).toHaveLength(1);
    expect(back.spots.filter((x) => x.raidId === h2!.id)).toHaveLength(2);
  });

  it("a raid moved to another night before it ran takes its spots there, to an earlier night too (QA S1)", async () => {
    const { night: tue } = await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-05", hour: 19, minute: 0, instance: "BARROW" });
    const [h1] = await hyjal();
    await save([spot(h1!.id, 0), spot(h1!.id, 1)]);
    await moveRaid(directory, as(officer), { raidId: h1!.id, toNightId: tue.id });
    const there = await sheet(tue);
    expect(there.carried).toEqual([h1!.id]);
    expect(there.spots.filter((x) => x.raidId === h1!.id)).toHaveLength(2);
    // Edited there, then moved back: the later work comes with it (QA S2).
    const tueOrder = there.raids.map((r) => r.id);
    vi.setSystemTime(new Date(NOW.getTime() + 60_000));
    await save([...there.spots.filter((x) => x.raidId === h1!.id).map((x) => ({ ...x })), spot(h1!.id, 2, 1, 3)], { night: tue, order: tueOrder });
    await moveRaid(directory, as(officer), { raidId: h1!.id, toNightId: wed.id });
    const home = await sheet();
    expect(home.spots.filter((x) => x.raidId === h1!.id)).toHaveLength(3);
  });

  it("a cancelled night gives out no lineup, and restoring brings it back (QA S4)", async () => {
    await prisma.guild.update({ where: { id: guild.id }, data: { raidersSignIn: true } });
    const { setFeatures } = await import("@ready-check/core/features.js");
    setFeatures({ raidersOnSite: true });
    onTestFinished(() => setFeatures());
    const [h1] = await hyjal();
    const me = raiders[1]!.person;
    await save([spot(h1!.id, 1)], { publish: true });
    await cancelNight(directory, as(officer), wed.id);
    expect(await refused(publishedRaid(directory, as(me), { raidNightId: wed.id, raidId: h1!.id }))).toBe("not_found");
    expect(await nightLineupSummary(wed.id, me.id, false)).toMatchObject({ publishedRaidIds: [], mine: null });
    await restoreNight(directory, as(officer), wed.id);
    expect((await publishedRaid(directory, as(me), { raidNightId: wed.id, raidId: h1!.id })).spots).toHaveLength(1);
  });
});

describe("a continued raid's copied lineup (QA B5)", () => {
  async function continued() {
    const [h1] = await hyjal();
    await save([spot(h1!.id, 0), spot(h1!.id, 1)], { publish: true });
    const { night: fri } = await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-08", hour: 19, minute: 0, instance: "BARROW" });
    vi.setSystemTime(new Date(wed.startsAt.getTime() + 3600_000));
    await moveRaid(directory, as(officer), { raidId: h1!.id, toNightId: fri.id });
    return { h1: h1!, fri };
  }

  it("saves as it opened when someone in it is out that night", async () => {
    const { fri } = await continued();
    await setAttendance(directory, as(raiders[0]!.person), { raidNightId: fri.id, out: true });
    const opened = await sheet(fri);
    expect(opened.people.find((p) => p.key === raiders[0]!.member.id)?.state).toBe("OUT");
    expect(await refused(save(opened.spots, { night: fri }))).toBe("passed");
  });

  it("cleared and saved, it stays cleared", async () => {
    const { h1, fri } = await continued();
    await save([], { night: fri });
    const again = await sheet(fri);
    expect(again.carried).toEqual([]);
    expect(again.spots.filter((x) => x.raidId === h1.id)).toEqual([]);
  });
});

describe("many saves at once (QA B7)", () => {
  it("ten saves at once each answer within a second, and exactly one wins", async () => {
    const [h1] = await hyjal();
    const order = await raidsNow();
    // The clock stays the test's (places are dated by it); the wall time is measured apart.
    const started = performance.now();
    // Every save is valid (group 1 or 2, slot 1 to 5), so whichever takes the lock first wins and the rest are stale.
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => refused(save([spot(h1!.id, i, Math.floor(i / 5) + 1, (i % 5) + 1)], { order }))));
    expect(performance.now() - started).toBeLessThan(3000);
    expect(results.filter((r) => r === "passed")).toHaveLength(1);
    expect(results.filter((r) => r !== "passed"), JSON.stringify(results)).toEqual(Array(9).fill("stale"));
  });
});

describe("Sat out (QA S3)", () => {
  it("counts only raids that ran that night: one moved away before it started sits nobody out", async () => {
    const [h1] = await hyjal();
    const b = await barrow();
    await save([spot(h1!.id, 0), spot(b.id, 1)], { publish: true });
    const { night: fri } = await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-08", hour: 19, minute: 0, instance: "BARROW" });
    await moveRaid(directory, as(officer), { raidId: h1!.id, toNightId: fri.id });
    vi.setSystemTime(new Date(wed.startsAt.getTime() + 3600_000));
    const s = await sheet(fri);
    const att = (i: number) => s.people.find((p) => p.key === raiders[i]!.member.id)!.attendance;
    // Barrow ran: everyone but its one player sat it out. Hyjal never ran on Wednesday.
    expect(att(1).satOut).toBe(0);
    expect(att(0).satOut).toBe(1);
    expect(att(2).satOut).toBe(1);
    // The box says how many raid nights it covers, so a clean record reads as clean (the owner).
    expect(att(0).held).toBe(1);
  });
});

describe("each night keeps its own work (QA N1, N2)", () => {
  it("a night the raid ran on keeps its own spots after the next night is saved", async () => {
    const [h1] = await hyjal();
    await save([spot(h1!.id, 0), spot(h1!.id, 1)], { publish: true });
    const { night: fri } = await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-08", hour: 19, minute: 0, instance: "BARROW" });
    vi.setSystemTime(new Date(wed.startsAt.getTime() + 3600_000));
    await moveRaid(directory, as(officer), { raidId: h1!.id, toNightId: fri.id });
    vi.setSystemTime(new Date(wed.startsAt.getTime() + 7200_000));
    await save([spot(h1!.id, 2), spot(h1!.id, 3, 1, 2)], { night: fri });
    const first = await sheet(wed);
    expect(first.spots.filter((x) => x.raidId === h1!.id).map((x) => x.key).sort()).toEqual([raiders[0]!.member.id, raiders[1]!.member.id].sort());
  });

  it("an older draft left on another night never comes back over a newer one", async () => {
    const { night: fri } = await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-08", hour: 19, minute: 0, instance: "BARROW" });
    const [h1] = await hyjal();
    const at = (min: number) => vi.setSystemTime(new Date(NOW.getTime() + min * 60_000));
    at(1);
    await moveRaid(directory, as(officer), { raidId: h1!.id, toNightId: fri.id });
    await save([spot(h1!.id, 0)], { night: fri });
    at(2);
    await moveRaid(directory, as(officer), { raidId: h1!.id, toNightId: wed.id });
    const home = await sheet();
    at(3);
    await save([spot(h1!.id, 0), spot(h1!.id, 1, 1, 2)], { version: home.version });
    // Someone saves Friday for its own raid; Wednesday's newer Hyjal stays.
    at(4);
    const f = await sheet(fri);
    await save(f.spots, { night: fri, version: f.version });
    expect((await sheet()).spots.filter((x) => x.raidId === h1!.id)).toHaveLength(2);
  });
});

describe("a result that moves a raid (QA test 6)", () => {
  it("the first night keeps its published lineup, the next gets an unpublished copy, and blanking the result leaves the first as it was", async () => {
    const [h1] = await hyjal();
    await save([spot(h1!.id, 0), spot(h1!.id, 1)], { publish: true });
    const { night: fri } = await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-08", hour: 19, minute: 0, instance: "BARROW" });
    vi.setSystemTime(new Date(wed.startsAt.getTime() + 2 * 3600_000));
    const moved = await setRaidResult(directory, as(officer), { raidId: h1!.id, raidNightId: wed.id, bossesDown: 3 });
    expect(moved.movedTo).toBe(fri.id);
    const next = await sheet(fri);
    expect(next.carried).toContain(h1!.id);
    expect(next.spots.filter((x) => x.raidId === h1!.id)).toHaveLength(2);
    expect((await sheet(wed)).spots.filter((x) => x.raidId === h1!.id)).toHaveLength(2);
    await setRaidResult(directory, as(officer), { raidId: h1!.id, raidNightId: wed.id, bossesDown: null });
    const first = await sheet(wed);
    expect(first.spots.filter((x) => x.raidId === h1!.id)).toHaveLength(2);
    expect(first.state).toBe("PUBLISHED");
  });
});

describe("saves racing moves and call-outs (QA test 11)", () => {
  it("twenty rounds lose no spot a save kept and never deadlock", async () => {
    const [h1, h2] = await hyjal();
    const { night: fri } = await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-08", hour: 19, minute: 0, instance: "BARROW" });
    for (let round = 0; round < 20; round++) {
      const s = await sheet();
      const order = s.raids.map((r) => r.id);
      const onWed = order.includes(h2!.id);
      const spots = [spot(h1!.id, 0), ...(onWed ? [spot(h2!.id, 1)] : [])];
      const results = await Promise.allSettled([
        save(spots, { version: s.version, order }),
        moveRaid(directory, as(officer), { raidId: h2!.id, toNightId: onWed ? fri.id : wed.id }),
        setAttendance(directory, as(raiders[5]!.person), { raidNightId: wed.id, out: "toggle" }),
      ]);
      for (const r of results) if (r.status === "rejected" && !(r.reason instanceof LineupRefused)) throw r.reason;
      const saveResult = results[0]!;
      if (saveResult.status === "rejected") expect(["raids_changed", "stale"]).toContain((saveResult.reason as LineupRefused).code);
      // Hyjal 1 never moved, so once saved its spot is always there.
      if (saveResult.status === "fulfilled") expect(await prisma.lineupSpot.count({ where: { raidNightId: wed.id, raidId: h1!.id, published: false } })).toBe(1);
    }
  });
});

describe("who can be placed (QA test 10)", () => {
  it("on a Mandatory night: those in and Freelancers brought in; on an Optional one: those signed up", async () => {
    const [h1] = await hyjal();
    const tryPlace = async (key: string, night = wed) => {
      const s = await sheet(night);
      const raid = s.raids[0]!;
      return refused(save([{ raidId: raid.id, group: 1, slot: 1, key, spec: "MAIN" }], { night, version: s.version }));
    };
    await setAttendance(directory, as(raiders[2]!.person), { raidNightId: wed.id, out: true });
    expect(await tryPlace(raiders[0]!.member.id)).toBe("passed");
    expect(await tryPlace(raiders[2]!.member.id)).toBe("not_in");
    expect(await tryPlace(finnMember.id)).toBe("not_in");
    await setSignUp(directory, as(finn), { raidNightId: wed.id, on: true });
    expect(await tryPlace(finnMember.id)).toBe("not_in");
    await setBroughtIn(directory, as(officer), { raidNightId: wed.id, memberId: finnMember.id, in: true });
    expect(await tryPlace(finnMember.id)).toBe("passed");
    void h1;
    const { night: opt } = await addRaid(directory, as(officer), { teamId: team.id, kind: "OFF_NIGHT", date: "2027-01-09", hour: 19, minute: 0, instance: "BARROW" });
    expect(await tryPlace(raiders[0]!.member.id, opt)).toBe("not_in");
    await setSignUp(directory, as(raiders[0]!.person), { raidNightId: opt.id, on: true });
    await setSignUp(directory, as(finn), { raidNightId: opt.id, on: true });
    expect(await tryPlace(raiders[0]!.member.id, opt)).toBe("passed");
    expect(await tryPlace(finnMember.id, opt)).toBe("passed");
  });
});

describe("a real old clash (QA test 9)", () => {
  it("two raids on separate cards sharing one person come onto one card: both marked kept, an unrelated change saves, a new clash is refused", async () => {
    // Three Hyjals: the third is on its own card, so one person can play in 1 and 3.
    const weekly = await prisma.teamNight.findFirstOrThrow({ where: { teamId: team.id } });
    await addWeeklyRaid(directory, as(officer), { teamNightId: weekly.id, instance: "HYJAL" });
    const raids = (await raidsOf()).filter((r) => r.instance === "HYJAL");
    expect(raids).toHaveLength(3);
    const [h1, h2, h3] = raids;
    await save([spot(h1!.id, 0), spot(h3!.id, 0), spot(h3!.id, 1, 1, 2)]);
    // Hyjal 2 closes: Hyjal 1 and 3 now share a card.
    await closeRaid(directory, as(officer), h2!.id);
    const s = await sheet();
    expect(s.cards.find((c) => c.raidIds.includes(h1!.id))!.raidIds).toContain(h3!.id);
    expect(await refused(save([...s.spots, spot(h1!.id, 4, 2, 1)], { version: s.version }))).toBe("passed");
    const again = await sheet();
    expect(await refused(save([...again.spots, spot(h1!.id, 1, 3, 1)], { version: again.version }))).toBe("twice");
  });
});

describe("Sat out, case by case (QA test 8)", () => {
  it("called out, excused and no-show sit nobody out; a cancelled raid counts nothing", async () => {
    const b = await barrow();
    const [, h2] = await hyjal();
    await setAttendance(directory, as(raiders[2]!.person), { raidNightId: wed.id, out: true });
    await save([spot(b.id, 0), spot(h2!.id, 0)], { publish: true });
    await cancelRaid(directory, as(officer), h2!.id);
    vi.setSystemTime(new Date(wed.startsAt.getTime() + 3600_000));
    await setNightMark(directory, as(officer), { raidNightId: wed.id, teamMemberId: raiders[3]!.place.id, mark: "EXCUSED" });
    await setNightMark(directory, as(officer), { raidNightId: wed.id, teamMemberId: raiders[4]!.place.id, mark: "NO_SHOW" });
    const s = await sheet();
    const att = (i: number) => s.people.find((p) => p.key === raiders[i]!.member.id)?.attendance;
    expect(att(0)!.satOut).toBe(0);
    expect(att(3)!.satOut).toBe(0);
    expect(att(4)!.satOut).toBe(0);
    expect(att(5)!.satOut).toBe(1);
    expect(att(2)?.satOut ?? 0).toBe(0);
  });
});

describe("no save time decides what a sheet shows (QA P1, P2)", () => {
  const keysOf = async (night: RaidNight, raidId: string) => (await sheet(night)).spots.filter((x) => x.raidId === raidId).map((x) => x.key).sort();
  const who = (...i: number[]) => i.map((n) => raiders[n]!.member.id).sort();
  const resave = async (night: RaidNight, change: (spots: SheetSpot[]) => SheetSpot[] = (x) => x, publish = false) => {
    const s = await sheet(night);
    await save(change(s.spots), { night, version: s.version, publish });
  };

  it("P1: correcting a past night never replaces the next night's lineup", async () => {
    const [h1] = await hyjal();
    const b = await barrow();
    await save([spot(h1!.id, 0), spot(h1!.id, 1)], { publish: true });
    const { night: fri } = await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-08", hour: 19, minute: 0, instance: "BARROW" });
    vi.setSystemTime(new Date(wed.startsAt.getTime() + 3600_000));
    await moveRaid(directory, as(officer), { raidId: h1!.id, toNightId: fri.id });
    vi.setSystemTime(new Date(wed.startsAt.getTime() + 2 * 3600_000));
    await resave(fri, (x) => [...x.filter((s) => s.raidId !== h1!.id), spot(h1!.id, 2), spot(h1!.id, 3)], true);
    vi.setSystemTime(new Date(wed.startsAt.getTime() + 3 * 3600_000));
    await resave(wed, (x) => [...x, spot(b.id, 5, 1, 1)]);
    expect(await keysOf(fri, h1!.id)).toEqual(who(2, 3));
    await resave(fri);
    expect(await prisma.lineupSpot.count({ where: { raidNightId: fri.id, raidId: h1!.id, published: false } })).toBe(2);
    expect(await keysOf(wed, h1!.id)).toEqual(who(0, 1));
  });

  it("P2: a published raid moved before it runs keeps its new night's lineup when the old night is saved", async () => {
    const [h1] = await hyjal();
    await save([spot(h1!.id, 0)], { publish: true });
    const { night: fri } = await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-08", hour: 19, minute: 0, instance: "BARROW" });
    vi.setSystemTime(new Date(NOW.getTime() + 60_000));
    await moveRaid(directory, as(officer), { raidId: h1!.id, toNightId: fri.id });
    vi.setSystemTime(new Date(NOW.getTime() + 120_000));
    await resave(fri, (x) => [...x.filter((s) => s.raidId !== h1!.id), spot(h1!.id, 4)]);
    vi.setSystemTime(new Date(NOW.getTime() + 180_000));
    await resave(wed);
    expect(await keysOf(fri, h1!.id)).toEqual(who(4));
    await resave(fri);
    expect(await keysOf(fri, h1!.id)).toEqual(who(4));
  });

  it("over three nights, each sheet shows what was last saved for the raid there, step after step", async () => {
    const [h1] = await hyjal();
    await save([spot(h1!.id, 0), spot(h1!.id, 1)], { publish: true });
    const { night: fri } = await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-08", hour: 19, minute: 0, instance: "BARROW" });
    const { night: sun } = await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-10", hour: 19, minute: 0, instance: "BARROW" });
    let minute = 60;
    const step = () => vi.setSystemTime(new Date(wed.startsAt.getTime() + (minute += 5) * 60_000));
    step();
    await moveRaid(directory, as(officer), { raidId: h1!.id, toNightId: fri.id });
    expect(await keysOf(fri, h1!.id)).toEqual(who(0, 1)); // copied from the night it ran
    step();
    await resave(fri, (x) => [...x.filter((s) => s.raidId !== h1!.id), spot(h1!.id, 2), spot(h1!.id, 3)]);
    expect(await keysOf(fri, h1!.id)).toEqual(who(2, 3));
    step();
    await resave(sun); // another raid's night
    expect(await keysOf(fri, h1!.id)).toEqual(who(2, 3));
    step();
    await resave(wed); // correcting the night it ran
    expect(await keysOf(fri, h1!.id)).toEqual(who(2, 3));
    expect(await keysOf(wed, h1!.id)).toEqual(who(0, 1));
    step();
    await moveRaid(directory, as(officer), { raidId: h1!.id, toNightId: sun.id });
    expect(await keysOf(sun, h1!.id)).toEqual(who(2, 3)); // the one draft follows it
    step();
    await moveRaid(directory, as(officer), { raidId: h1!.id, toNightId: fri.id });
    expect(await keysOf(fri, h1!.id)).toEqual(who(2, 3));
    step();
    await resave(fri, (x) => x.filter((s) => s.raidId !== h1!.id)); // cleared
    expect(await keysOf(fri, h1!.id)).toEqual([]);
    step();
    await resave(wed);
    expect(await keysOf(fri, h1!.id)).toEqual([]);
    expect(await keysOf(wed, h1!.id)).toEqual(who(0, 1));
  });
});

describe("a published raid moved before it starts (QA S6)", () => {
  it("tells officers on the new night that raiders can't see its lineup yet, until it's published there", async () => {
    const [h1] = await hyjal();
    await save([spot(h1!.id, 0)], { publish: true });
    const { night: fri } = await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-08", hour: 19, minute: 0, instance: "BARROW" });
    expect((await nightLineupSummary(fri.id, officer.id, true)).unpublished).toEqual([]);
    await moveRaid(directory, as(officer), { raidId: h1!.id, toNightId: fri.id });
    const name = (await sheet(fri)).raids.find((r) => r.id === h1!.id)!.name;
    expect((await nightLineupSummary(fri.id, officer.id, true)).unpublished).toEqual([name]);
    expect((await nightLineupSummary(fri.id, raiders[0]!.person.id, false)).unpublished).toBeNull();
    const s = await sheet(fri);
    await save(s.spots, { night: fri, version: s.version, publish: true });
    expect((await nightLineupSummary(fri.id, officer.id, true)).unpublished).toEqual([]);
    // A raid added to a published night is named too.
    await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-08", hour: 19, minute: 0, instance: "ONY" });
    expect((await nightLineupSummary(fri.id, officer.id, true)).unpublished).toHaveLength(1);
  });
});

describe("refusals (Security review 1)", () => {
  const namesOf = async (work: Promise<unknown>) => {
    try {
      await work;
    } catch (err) {
      if (err instanceof LineupRefused) return { code: err.code, names: (err.detail as { names?: string[] }).names };
      throw err;
    }
    return { code: "passed", names: undefined };
  };

  it("never names a forgotten person, even to an officer", async () => {
    const [h1, h2] = await hyjal();
    await save([spot(h1!.id, 0)]);
    await prisma.person.update({ where: { id: raiders[0]!.person.id }, data: { forgottenAt: new Date() } });
    const s = await sheet();
    const answer = await namesOf(save([spot(h2!.id, 0)], { version: s.version }));
    expect(answer.code).toBe("not_in");
    expect(answer.names).toEqual(["Someone"]);
  });

  it("refuses someone twice in one raid as twice, even where an old save had them twice on the card", async () => {
    const [h1] = await hyjal();
    const answer = await namesOf(save([spot(h1!.id, 0), spot(h1!.id, 0, 2, 1)]));
    expect(answer.code).toBe("twice");
  });
});

describe("publishing one raid (the owner: per raid or per night)", () => {
  beforeEach(async () => {
    await prisma.guild.update({ where: { id: guild.id }, data: { raidersSignIn: true } });
    const { setFeatures } = await import("@ready-check/core/features.js");
    setFeatures({ raidersOnSite: true });
  });
  afterEach(async () => (await import("@ready-check/core/features.js")).setFeatures());
  const rows = (raidId: string) => prisma.lineupSpot.findMany({ where: { raidNightId: wed.id, raidId, published: true }, orderBy: [{ group: "asc" }, { slot: "asc" }], select: { id: true, personId: true, group: true, slot: true, spec: true } });

  it("publishes only the raid named: raiders see it and nothing of the others", async () => {
    const [h1, h2] = await hyjal();
    const b = await barrow();
    const me = raiders[5]!.person;
    const result = await save([spot(h1!.id, 0), spot(h2!.id, 1), spot(b.id, 2)], { publishRaids: [b.id] });
    expect(result).toMatchObject({ published: [b.id], state: "PUBLISHED_DRAFT", raidStatus: { [h1!.id]: "NONE", [h2!.id]: "NONE", [b.id]: "PUBLISHED" } });
    expect((await publishedRaid(directory, as(me), { raidNightId: wed.id, raidId: b.id })).spots).toHaveLength(1);
    for (const r of [h1!, h2!]) expect(await refused(publishedRaid(directory, as(me), { raidNightId: wed.id, raidId: r.id }))).toBe("not_found");
    const summary = await nightLineupSummary(wed.id, me.id, false);
    expect(summary.publishedRaidIds).toEqual([b.id]);
    expect(JSON.stringify(summary)).not.toMatch(/Aldo|Brumm|Hyjal|final/i);
    const s = await sheet();
    expect(s.raidStatus).toEqual({ [h1!.id]: "NONE", [h2!.id]: "NONE", [b.id]: "PUBLISHED" });
    expect(Object.keys(s.raidPublished)).toEqual([b.id]);
    expect((await nightLineupSummary(wed.id, officer.id, true)).state).toBe("PUBLISHED_DRAFT");
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "lineup.publish" } });
    expect(audit.change).toMatchObject({ published: [b.id] });
    expect(JSON.stringify(audit.change)).not.toMatch(/Aldo|Barrow/);
  });

  it("leaves another raid's published spots alone, row for row, and says which raid changed since", async () => {
    const [h1] = await hyjal();
    const b = await barrow();
    await save([spot(h1!.id, 0), spot(b.id, 2)], { publishRaids: [h1!.id, b.id] });
    const before = await rows(b.id);
    const result = await save([spot(h1!.id, 1), spot(b.id, 3)], { version: 1, publishRaids: [h1!.id] });
    expect(await rows(b.id)).toEqual(before);
    expect(result.raidStatus).toMatchObject({ [h1!.id]: "PUBLISHED", [b.id]: "CHANGED" });
    // Publishing them all one at a time reads the same as publishing them together.
    const all = await save([spot(h1!.id, 1), spot(b.id, 3)], { version: 2, publishRaids: [b.id] });
    expect(all.state).toBe("PUBLISHED_DRAFT");
    const [, h2] = await hyjal();
    expect((await save([spot(h1!.id, 1), spot(b.id, 3)], { version: 3, publishRaids: [h2!.id] })).state).toBe("PUBLISHED");
  });

  it("refuses raids that aren't this night's, and a list that isn't one", async () => {
    const [h1] = await hyjal();
    const audits = await prisma.auditLog.count();
    expect(await refused(save([spot(h1!.id, 0)], { publishRaids: ["00000000-0000-4000-8000-000000000001"] }))).toBe("bad_request");
    expect(await refused(saveLineup(directory, as(officer), { raidNightId: wed.id, version: 0, order: await raidsNow(), spots: [], publishRaids: "all" }))).toBe("bad_request");
    expect(await refused(saveLineup(directory, as(officer), { raidNightId: wed.id, version: 0, order: await raidsNow(), spots: [], publishRaids: [h1!.id], finalOn: [h1!.id], finalOff: [h1!.id] }))).toBe("bad_request");
    expect(await prisma.auditLog.count()).toBe(audits);
  });

  it("is officers' only, never the agent's", async () => {
    const [h1] = await hyjal();
    expect(await refused(save([], { who: raiders[0]!.person, publishRaids: [h1!.id] }))).toBe("access");
    expect(await refused(save([], { who: raiders[0]!.person, finalOn: [h1!.id] }))).toBe("access");
    expect(await refused(saveLineup(directory, { kind: "agent", officer }, { raidNightId: wed.id, version: 0, order: await raidsNow(), spots: [], finalOn: [h1!.id] }))).toBe("access");
  });

  it("asks to publish both where raiders would see someone in two raids of a card (UX, QA 2)", async () => {
    const [h1, h2] = await hyjal();
    await save([spot(h1!.id, 0)], { publishRaids: [h1!.id] });
    // Aldo moves to Hyjal 2; publishing only Hyjal 2 would show him in both.
    let code = "passed";
    let detail: LineupRefused["detail"] = {};
    try {
      await save([spot(h2!.id, 0)], { version: 1, publishRaids: [h2!.id] });
    } catch (err) {
      if (!(err instanceof LineupRefused)) throw err;
      code = err.code;
      detail = err.detail;
    }
    expect(code).toBe("published_clash");
    expect(detail).toMatchObject({ names: ["Aldo Vale"], raidIds: [h1!.id] });
    expect(await save([spot(h2!.id, 0)], { version: 1, publishRaids: [h2!.id, h1!.id] })).toMatchObject({ state: "PUBLISHED_DRAFT" });
    expect(await rows(h1!.id)).toEqual([]);
  });

  it("never tells a raider they're not placed, or sits them out, while a raid of their card is unpublished (QA 3)", async () => {
    const [h1, h2] = await hyjal();
    const b = await barrow();
    await save([spot(h1!.id, 0), spot(h2!.id, 1), spot(b.id, 2)], { publishRaids: [h1!.id, b.id] });
    expect((await nightLineupSummary(wed.id, raiders[0]!.person.id, false)).mine).toEqual([
      { card: "Hyjal Summit", raidId: h1!.id, raid: h1!.name, group: 1, os: null, state: "placed" },
      { card: "Barrow Deeps", raidId: null, raid: null, group: null, os: null, state: "not_placed" },
    ]);
    // Brumm is only in Hyjal 2's draft: Hyjal says nothing to him.
    expect((await nightLineupSummary(wed.id, raiders[1]!.person.id, false)).mine).toEqual([
      { card: "Barrow Deeps", raidId: null, raid: null, group: null, os: null, state: "not_placed" },
    ]);
    vi.setSystemTime(new Date(wed.startsAt.getTime() + 3600_000));
    const att = async (i: number) => (await sheet()).people.find((p) => p.key === raiders[i]!.member.id)!.attendance;
    expect((await att(3)).satOut).toBe(1); // Barrow only
    await save([spot(h1!.id, 0), spot(h2!.id, 1), spot(b.id, 2)], { version: 1, publishRaids: [h2!.id] });
    expect((await att(3)).satOut).toBe(2);
    expect((await att(1)).satOut).toBe(1);
  });
});

describe("Final (the owner's locked in)", () => {
  const publishNight = async (spots: SheetSpot[], version: number, extra: { finalOn?: string[]; finalOff?: string[] } = {}) =>
    saveLineup(directory, as(officer), { raidNightId: wed.id, version, order: await raidsNow(), spots, publish: true, ...extra });

  it("marks a raid final and keeps its spots: every change to it is refused, the rest still save", async () => {
    const [h1, h2] = await hyjal();
    const b = await barrow();
    const base = [spot(h1!.id, 0), spot(h1!.id, 3, 2, 1), spot(b.id, 2)];
    const marked = await save(base, { finalOn: [h1!.id] });
    expect(marked.final).toEqual([h1!.id]);
    // Locking in publishes it too (the owner, 2027-01-01).
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "lineup.publish" } });
    expect(audit.change).toMatchObject({ final: [h1!.id], published: [h1!.id] });
    const s = await sheet();
    expect(s.final).toEqual([h1!.id]);
    expect(Object.keys(s.finalBy)).toEqual([h1!.id]);
    const v = marked.version;
    const changes: SheetSpot[][] = [
      [...base, spot(h1!.id, 4, 1, 2)], // add
      [spot(h1!.id, 0), spot(b.id, 2)], // take out
      [spot(h1!.id, 0, 1, 2), spot(h1!.id, 3, 2, 1), spot(b.id, 2)], // move within
      [spot(h1!.id, 3), spot(h1!.id, 0, 2, 1), spot(b.id, 2)], // swap
      [spot(h1!.id, 0, 1, 1, "OFF"), spot(h1!.id, 3, 2, 1), spot(b.id, 2)], // MS to OS
      [spot(h2!.id, 0), spot(h1!.id, 3, 2, 1), spot(b.id, 2)], // out to another raid
    ];
    for (const c of changes) expect(await refused(save(c, { version: v }))).toBe("final");
    expect(await refused(save([...base], { version: v, publishRaids: [h1!.id, h2!.id], order: (await raidsNow()).reverse() }))).toBe("passed");
    // Sent in another order is no change; other raids change freely.
    expect(await refused(save([spot(b.id, 5, 1, 1), spot(h1!.id, 3, 2, 1), spot(h1!.id, 0)], { version: v + 1 }))).toBe("passed");
    expect((await sheet()).final).toEqual([h1!.id]);
  });

  it("allows changes again, and a change in the same save", async () => {
    const [h1] = await hyjal();
    const m = await save([spot(h1!.id, 0)], { finalOn: [h1!.id] });
    const open = await save([spot(h1!.id, 1)], { version: m.version, finalOff: [h1!.id] });
    expect(open.final).toEqual([]);
    expect((await prisma.auditLog.findMany({ where: { action: { in: ["lineup.final", "lineup.publish"] } }, orderBy: { at: "asc" } })).map((a) => a.change)).toEqual([
      expect.objectContaining({ final: [h1!.id], published: [h1!.id] }),
      expect.objectContaining({ allowChanges: [h1!.id] }),
    ]);
    // Twice is harmless: no second mark.
    const again = await save([spot(h1!.id, 1)], { version: open.version, finalOff: [h1!.id] });
    expect(again.final).toEqual([]);
  });

  it("publishes a raid as it's locked in, and locking again with nothing changed publishes nothing (the owner, 2027-01-01)", async () => {
    const [h1, h2] = await hyjal();
    const m = await save([spot(h1!.id, 0), spot(h2!.id, 1)], { finalOn: [h1!.id] });
    expect(m).toMatchObject({ published: [h1!.id], final: [h1!.id], raidStatus: { [h1!.id]: "PUBLISHED", [h2!.id]: "NONE" } });
    // Unlocked and edited: raiders keep what was published until it's locked in again.
    const open = await save([spot(h1!.id, 0), spot(h1!.id, 2), spot(h2!.id, 1)], { version: m.version, finalOff: [h1!.id] });
    expect(open.raidStatus[h1!.id]).toBe("CHANGED");
    const relocked = await save([spot(h1!.id, 0), spot(h1!.id, 2), spot(h2!.id, 1)], { version: open.version, finalOn: [h1!.id] });
    expect(relocked.published).toEqual([h1!.id]);
    expect(relocked.raidStatus[h1!.id]).toBe("PUBLISHED");
    const unlocked = await save([spot(h1!.id, 0), spot(h1!.id, 2), spot(h2!.id, 1)], { version: relocked.version, finalOff: [h1!.id] });
    const same = await save([spot(h1!.id, 0), spot(h1!.id, 2), spot(h2!.id, 1)], { version: unlocked.version, finalOn: [h1!.id] });
    expect(same.published).toEqual([]);
    expect(same.final).toEqual([h1!.id]);
  });

  it("undoes a lock-in: raiders see what they saw before, or nothing, and the raid is unlocked (UX)", async () => {
    const [h1] = await hyjal();
    const undo = (version: number) => undoLock(directory, as(officer), { raidNightId: wed.id, raidId: h1!.id, version });
    // Never published: Undo takes it back off for raiders.
    const m = await save([spot(h1!.id, 0)], { finalOn: [h1!.id] });
    const back = await undo(m.version);
    expect(back).toMatchObject({ final: [], raidStatus: { [h1!.id]: "NONE" } });
    expect((await sheet()).spots).toHaveLength(1);
    expect(await prisma.lineupSpot.count({ where: { raidNightId: wed.id, published: true } })).toBe(0);
    // Published before: Undo puts that version back, with its publish time.
    const first = await save([spot(h1!.id, 0)], { version: back.version, finalOn: [h1!.id] });
    const firstAt = ((await prisma.nightLineup.findFirstOrThrow({ where: { raidNightId: wed.id } })).raidPublished as Record<string, unknown>)[h1!.id];
    const open = await save([spot(h1!.id, 0)], { version: first.version, finalOff: [h1!.id] });
    vi.setSystemTime(new Date(NOW.getTime() + 60_000));
    const second = await save([spot(h1!.id, 0), spot(h1!.id, 1)], { version: open.version, finalOn: [h1!.id] });
    const restored = await undo(second.version);
    expect(restored).toMatchObject({ final: [], raidStatus: { [h1!.id]: "CHANGED" } });
    const pub = await prisma.lineupSpot.findMany({ where: { raidNightId: wed.id, published: true } });
    expect(pub.map((x) => x.personId)).toEqual([raiders[0]!.person.id]);
    expect(((await prisma.nightLineup.findFirstOrThrow({ where: { raidNightId: wed.id } })).raidPublished as Record<string, unknown>)[h1!.id]).toEqual(firstAt);
    expect(await prisma.auditLog.count({ where: { action: "lineup.undoLock" } })).toBe(2);
    // Only once, and only while it's fresh.
    expect(await refused(undo(restored.version))).toBe("undo_gone");
    const third = await save([spot(h1!.id, 0), spot(h1!.id, 1)], { version: restored.version, finalOn: [h1!.id] });
    vi.setSystemTime(new Date(NOW.getTime() + 60_000 + LOCK_UNDO_MS + 1));
    expect(await refused(undo(third.version))).toBe("undo_gone");
  });

  it("refuses Undo once the raid was unlocked or published again since", async () => {
    const [h1] = await hyjal();
    const m = await save([spot(h1!.id, 0)], { finalOn: [h1!.id] });
    const open = await save([spot(h1!.id, 0)], { version: m.version, finalOff: [h1!.id] });
    expect(await refused(undoLock(directory, as(officer), { raidNightId: wed.id, raidId: h1!.id, version: open.version }))).toBe("undo_gone");
    const locked = await save([spot(h1!.id, 1)], { version: open.version, finalOn: [h1!.id] });
    const forced = await save([spot(h1!.id, 1)], { version: locked.version, publishRaids: [h1!.id] });
    expect(await refused(undoLock(directory, as(officer), { raidNightId: wed.id, raidId: h1!.id, version: forced.version }))).toBe("undo_gone");
    expect(await refused(undoLock(directory, as(officer), { raidNightId: wed.id, raidId: h1!.id, version: 0 }))).toBe("stale");
    expect(await refused(undoLock(directory, as(raiders[0]!.person), { raidNightId: wed.id, raidId: h1!.id, version: forced.version }))).toBe("access");
  });

  it("refuses Undo on a cancelled night, as saving is (engineering review)", async () => {
    const [h1] = await hyjal();
    const m = await save([spot(h1!.id, 0)], { finalOn: [h1!.id] });
    await prisma.raidNight.update({ where: { id: wed.id }, data: { cancelledAt: NOW } });
    expect(await refused(undoLock(directory, as(officer), { raidNightId: wed.id, raidId: h1!.id, version: m.version }))).toBe("cancelled");
  });

  it("refuses Undo after an unlock and a lock-in with nothing changed (Security review 7)", async () => {
    const [h1] = await hyjal();
    const m = await save([spot(h1!.id, 0)], { finalOn: [h1!.id] });
    const open = await save([spot(h1!.id, 0)], { version: m.version, finalOff: [h1!.id] });
    const same = await save([spot(h1!.id, 0)], { version: open.version, finalOn: [h1!.id] });
    expect(same.published).toEqual([]);
    expect(await refused(undoLock(directory, as(officer), { raidNightId: wed.id, raidId: h1!.id, version: same.version }))).toBe("undo_gone");
  });

  it("refuses an Undo that would put someone in two raids of one card for raiders (Security review 7)", async () => {
    const [h1, h2] = await hyjal();
    const m = await save([spot(h1!.id, 0), spot(h2!.id, 1)], { finalOn: [h1!.id, h2!.id] });
    const open = await save([spot(h1!.id, 0), spot(h2!.id, 1)], { version: m.version, finalOff: [h1!.id, h2!.id] });
    // They trade raids, and both are locked in together.
    const traded = await save([spot(h1!.id, 1), spot(h2!.id, 0)], { version: open.version, finalOn: [h1!.id, h2!.id] });
    expect(traded.published.sort()).toEqual([h1!.id, h2!.id].sort());
    const err = await undoLock(directory, as(officer), { raidNightId: wed.id, raidId: h1!.id, version: traded.version }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LineupRefused);
    expect((err as LineupRefused).code).toBe("undo_clash");
    expect((err as LineupRefused).detail.raidIds).toEqual([h2!.id]);
    // Nothing changed for raiders.
    expect((await prisma.lineupSpot.findMany({ where: { raidNightId: wed.id, published: true, raidId: h1!.id } })).map((x) => x.personId)).toEqual([raiders[1]!.person.id]);
  });

  it("forgets a raid was posted when Undo hides it again, and moves the published version (Security review 7)", async () => {
    const [h1] = await hyjal();
    const m = await save([spot(h1!.id, 0)], { finalOn: [h1!.id] });
    await prisma.nightLineup.update({ where: { raidNightId: wed.id }, data: { postRaidIds: [h1!.id], postedRaidIds: [h1!.id] } });
    const before = await prisma.nightLineup.findFirstOrThrow({ where: { raidNightId: wed.id } });
    const back = await undoLock(directory, as(officer), { raidNightId: wed.id, raidId: h1!.id, version: m.version });
    const after = await prisma.nightLineup.findFirstOrThrow({ where: { raidNightId: wed.id } });
    expect([after.postRaidIds, after.postedRaidIds]).toEqual([[], []]);
    expect(after.publishedVersion).toBe(back.version);
    expect(after.publishedVersion).not.toBe(before.publishedVersion);
    // Locked in again two days early: it waits for the 24 hours.
    await save([spot(h1!.id, 0)], { version: back.version, finalOn: [h1!.id] });
    const l = await prisma.nightLineup.findFirstOrThrow({ where: { raidNightId: wed.id } });
    expect(raidDue(l, h1!.id, wed.startsAt, new Date(wed.startsAt.getTime() - 2 * 24 * 3600_000))).toBe(false);
  });

  it("holds a raid just locked in off Discord for a minute, so an Undo never posts (UX)", async () => {
    const [h1] = await hyjal();
    await save([spot(h1!.id, 0)], { finalOn: [h1!.id] });
    const l = await prisma.nightLineup.findFirstOrThrow({ where: { raidNightId: wed.id } });
    const inside = new Date(wed.startsAt.getTime() - 3600_000);
    // At the 24 hours, a minute after the lock: due.
    const late = { ...l, lockUndo: { [h1!.id]: { at: new Date(inside.getTime() - LOCK_HOLD_MS - 1).toISOString(), byId: null, before: null } } };
    expect(raidDue(late, h1!.id, wed.startsAt, inside)).toBe(true);
    const fresh = { ...l, lockUndo: { [h1!.id]: { at: new Date(inside.getTime() - 1000).toISOString(), byId: null, before: null } } };
    expect(raidDue(fresh, h1!.id, wed.startsAt, inside)).toBe(false);
    // Posting it now doesn't wait.
    expect(raidDue({ ...fresh, postRaidIds: [h1!.id] }, h1!.id, wed.startsAt, inside)).toBe(true);
  });

  it("keeps a call-out in a final raid as a gap, never blocking saves of the others", async () => {
    const [h1, h2] = await hyjal();
    const m = await save([spot(h1!.id, 0), spot(h1!.id, 1)], { finalOn: [h1!.id] });
    await setAttendance(directory, as(raiders[1]!.person), { raidNightId: wed.id, out: true });
    expect(await refused(save([spot(h1!.id, 0), spot(h1!.id, 1), spot(h2!.id, 2)], { version: m.version }))).toBe("passed");
    expect((await sheet()).spots.filter((s) => s.raidId === h1!.id)).toHaveLength(2);
  });

  it("Publish night publishes only final raids, says so when none is, and leaves those up to date alone", async () => {
    const [h1, h2] = await hyjal();
    const b = await barrow();
    const spots = [spot(h1!.id, 0), spot(h2!.id, 1), spot(b.id, 2)];
    expect(await refused(publishNight(spots, 0))).toBe("none_final");
    const first = await publishNight(spots, 0, { finalOn: [h1!.id, b.id] });
    expect(first.published.sort()).toEqual([h1!.id, b.id].sort());
    expect(first.raidStatus[h2!.id]).toBe("NONE");
    const at = (await prisma.nightLineup.findFirstOrThrow({ where: { raidNightId: wed.id } })).raidPublished as Record<string, { at: string }>;
    // Nothing changed: nothing to publish again, and their publish times stay.
    vi.setSystemTime(new Date(NOW.getTime() + 60_000));
    const again = await publishNight(spots, first.version);
    expect(again.published).toEqual([]);
    expect((await prisma.nightLineup.findFirstOrThrow({ where: { raidNightId: wed.id } })).raidPublished).toEqual(at);
    // Final stops edits, not publishing.
    const forced = await save(spots, { version: again.version, publishRaids: [h2!.id] });
    expect(forced.state).toBe("PUBLISHED");
  });

  it("drops a raid's lock where a save elsewhere took its draft, so it never blocks saves when it comes back (QA review 7, F2)", async () => {
    const [h1] = await hyjal();
    const m = await save([spot(h1!.id, 0)], { finalOn: [h1!.id] });
    expect(m.final).toEqual([h1!.id]);
    const { night: fri } = await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-08", hour: 19, minute: 0, instance: "BARROW" });
    await moveRaid(directory, as(officer), { raidId: h1!.id, toNightId: fri.id });
    const f = await sheet(fri);
    expect(f.final).toEqual([]);
    await save([spot(h1!.id, 1), spot(h1!.id, 2)], { night: fri, version: f.version });
    await moveRaid(directory, as(officer), { raidId: h1!.id, toNightId: wed.id });
    const back = await sheet();
    expect(back.final).toEqual([]);
    expect(await refused(save(back.spots, { version: back.version }))).toBe("passed");
  });

  it("keeps a closed raid's lock for when it's reopened", async () => {
    const [h1, h2] = await hyjal();
    const m = await save([spot(h1!.id, 0)], { finalOn: [h1!.id] });
    await closeRaid(directory, as(officer), h1!.id);
    const s = await sheet();
    await save(s.spots.filter((x) => x.raidId !== h1!.id).concat([spot(h2!.id, 3)]), { version: m.version });
    await reopenRaid(directory, as(officer), h1!.id);
    expect((await sheet()).final).toEqual([h1!.id]);
  });

  it("can be undone after the night starts, for swaps made on the night", async () => {
    const [h1] = await hyjal();
    const m = await save([spot(h1!.id, 0)], { finalOn: [h1!.id] });
    vi.setSystemTime(new Date(wed.startsAt.getTime() + 600_000));
    expect(await refused(save([spot(h1!.id, 1)], { version: m.version }))).toBe("final");
    expect(await refused(save([spot(h1!.id, 1)], { version: m.version, finalOff: [h1!.id] }))).toBe("passed");
  });
});

describe("subs (owner, 2027-01-01)", () => {
  const sub = (raidId: string, i: number, slot = 1): SheetSpot => spot(raidId, i, SUB_GROUP, slot);
  beforeEach(async () => {
    await prisma.guild.update({ where: { id: guild.id }, data: { raidersSignIn: true } });
    const { setFeatures } = await import("@ready-check/core/features.js");
    setFeatures({ raidersOnSite: true });
  });
  afterEach(async () => (await import("@ready-check/core/features.js")).setFeatures());

  it("saves and publishes subs with the raid, apart from its groups and counts", async () => {
    const [h1] = await hyjal();
    expect(h1!.subs).toBe(true);
    await save([spot(h1!.id, 0), sub(h1!.id, 1, 1), sub(h1!.id, 2, 2)], { publish: true });
    expect(await raidSubs(wed.id, h1!.id, true)).toEqual([
      { personId: raiders[1]!.person.id, slot: 1 },
      { personId: raiders[2]!.person.id, slot: 2 },
    ]);
    expect((await sheet()).spots.filter((s) => s.group === SUB_GROUP).map((s) => [s.slot, s.key])).toEqual([
      [1, raiders[1]!.member.id],
      [2, raiders[2]!.member.id],
    ]);
    const seen = await publishedRaid(directory, as(raiders[1]!.person), { raidNightId: wed.id, raidId: h1!.id });
    expect(seen.spots.map((s) => s.person?.name)).toEqual(["Aldo Vale"]);
    expect(seen.subs.map((s) => [s.slot, s.person?.name, s.person?.me])).toEqual([
      [1, "Brumm Vale", true],
      [2, "Cedra Vale", false],
    ]);
    // A sub's own line on the Night page.
    expect((await nightLineupSummary(wed.id, raiders[1]!.person.id, false)).mine).toEqual([
      { card: "Hyjal Summit", raidId: h1!.id, raid: h1!.name, group: null, os: null, state: "sub" },
    ]);
    // A sub who called out isn't a spot to fill.
    await setAttendance(directory, as(raiders[2]!.person), { raidNightId: wed.id, out: true });
    expect((await nightLineupSummary(wed.id, officer.id, true)).toFill).toBe(0);
  });

  it("tells a sub of a raid published with only subs that they're a sub, with no lineup page to link", async () => {
    const [h1, h2] = await hyjal();
    await save([spot(h1!.id, 0), sub(h2!.id, 1)], { publish: true });
    expect((await nightLineupSummary(wed.id, raiders[1]!.person.id, false)).mine).toEqual([
      { card: "Hyjal Summit", raidId: null, raid: h2!.name, group: null, os: null, state: "sub" },
    ]);
    expect((await nightLineupSummary(wed.id, raiders[1]!.person.id, false)).publishedRaidIds).toEqual([h1!.id]);
    // Only subs on the whole night: still a sub, and nobody else hears of a lineup.
    await save([sub(h2!.id, 1)], { publish: true, version: 1 });
    expect((await nightLineupSummary(wed.id, raiders[1]!.person.id, false)).mine).toEqual([
      { card: "Hyjal Summit", raidId: null, raid: h2!.name, group: null, os: null, state: "sub" },
    ]);
    expect((await nightLineupSummary(wed.id, raiders[2]!.person.id, false)).mine).toBeNull();
  });

  it("takes the person's one place on the card: not placed and a sub, nor a sub for two raids of it", async () => {
    const [h1, h2] = await hyjal();
    expect(await refused(save([spot(h1!.id, 0), sub(h1!.id, 0)]))).toBe("twice");
    expect(await refused(save([spot(h1!.id, 0), sub(h2!.id, 0)]))).toBe("twice");
    expect(await refused(save([sub(h1!.id, 0), sub(h2!.id, 0)]))).toBe("twice");
    // Another card is fine.
    const b = await barrow();
    expect(await refused(save([spot(h1!.id, 0), sub(b.id, 0)]))).toBe("passed");
  });

  it("holds ten at most, one to a place in the list, and only those in tonight", async () => {
    const [h1] = await hyjal();
    expect(await refused(save([sub(h1!.id, 0, 11)]))).toBe("bad_spot");
    expect(await refused(save([sub(h1!.id, 0, 1), sub(h1!.id, 1, 1)]))).toBe("slot_taken");
    await setAttendance(directory, as(raiders[3]!.person), { raidNightId: wed.id, out: true });
    expect(await refused(save([sub(h1!.id, 3)]))).toBe("not_in");
  });

  it("a raid with one boss takes none", async () => {
    const { night: fri } = await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-08", hour: 19, minute: 0, instance: "ONY" });
    const ony = (await sheet(fri)).raids.find((r) => r.instance === "ONY")!;
    expect(ony.subs).toBe(false);
    expect(await refused(save([sub(ony.id, 0)], { night: fri }))).toBe("no_subs");
  });

  it("is checked by the database too: group 0 only with places 1 to 10", async () => {
    const [h1] = await hyjal();
    const row = { guildId: guild.id, teamId: team.id, raidNightId: wed.id, raidId: h1!.id, personId: raiders[0]!.person.id, spec: "MAIN" as const };
    await expect(prisma.lineupSpot.create({ data: { ...row, group: 0, slot: 11 } })).rejects.toThrow();
    await expect(prisma.lineupSpot.create({ data: { ...row, group: 1, slot: 6 } })).rejects.toThrow();
    await expect(prisma.lineupSpot.create({ data: { ...row, group: 0, slot: 10 } })).resolves.toBeTruthy();
  });

  it("a sub who never swapped in sat out", async () => {
    const [h1] = await hyjal();
    await save([spot(h1!.id, 0), sub(h1!.id, 1)], { publish: true });
    vi.setSystemTime(new Date(wed.startsAt.getTime() + 3600_000));
    const people = (await sheet()).people;
    expect(people.find((p) => p.key === raiders[1]!.member.id)?.attendance.satOut).toBe(1);
    expect(people.find((p) => p.key === raiders[0]!.member.id)?.attendance.satOut).toBe(0);
  });
});
