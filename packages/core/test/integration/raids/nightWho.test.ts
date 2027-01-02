// A started night's Who was in, read for the whole night and changed one
// person at a time (UX's started-night page).
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { setFeatures } from "@ready-check/core/features.js";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { addRaid, addWeeklyNight, addWeeklyRaid, cancelNight, cancelRaid } from "@ready-check/core/raidNights.js";
import { setRaidResult } from "@ready-check/core/raidResults.js";
import { lineupSheet, LineupRefused, saveLineup, SUB_GROUP, type SheetSpot } from "@ready-check/core/lineups.js";
import { savesOf, SaveRefused, setWhoWasIn, whoWasIn } from "@ready-check/core/raidSaves.js";
import { changeNightWho, fillRaidFromNight, nightWho } from "@ready-check/core/nightWho.js";
import { setNightMark } from "@ready-check/core/nightMarks.js";
import type { Character, Guild, GuildMember, Person, RaidNight, Team, TeamMember } from "@ready-check/core/generated/prisma/client.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeRosterCharacter, makeTeamMember, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const SERVER = "111111111111111111";
const BEFORE = new Date("2027-01-05T16:00:00Z"); // Tuesday, just after the reset
const AFTER = new Date("2027-01-07T16:00:00Z"); // Thursday, Wednesday's night is over
const NAMES = ["Aldo", "Brumm", "Cedra", "Dorn", "Elia", "Fenn", "Garo", "Hilda"];
let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let officer: Person;
let people: { person: Person; place: TeamMember; member: GuildMember; character: Character }[];
let wed: RaidNight;
let h1: string;
let h2: string;
const as = (person: Person): Actor => ({ kind: "person", person });
const refused = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    if (err instanceof AccessDenied) return "access";
    if (err instanceof SaveRefused) return err.code;
    if (err instanceof LineupRefused) return err.code;
    throw err;
  }
  return "passed";
};
const spot = (raidId: string, i: number, group = 1, slot = i + 1): SheetSpot => ({ raidId, group, slot, key: people[i]!.member.id, spec: "MAIN" });
const sub = (raidId: string, i: number, slot: number): SheetSpot => spot(raidId, i, SUB_GROUP, slot);
const who = (raidId: string) => whoWasIn(directory, as(officer), { raidId, raidNightId: wed.id });
const setWho = (raidId: string, idx: number[] | null, by = officer) =>
  setWhoWasIn(directory, as(by), { raidId, raidNightId: wed.id, keys: idx === null ? null : idx.map((i) => people[i]!.member.id) });
const result = (raidId: string, bossesDown: number | null) => setRaidResult(directory, as(officer), { raidId, raidNightId: wed.id, bossesDown });
const savedNames = async (raidId: string) => (await savesOf(raidId)).map((s) => people.find((p) => p.character.id === s.characterId)!.person.displayName).sort();

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(BEFORE);
  await resetForever();
  officer = await makePerson({ discordId: "920000000000000010", displayName: "officer" });
  guild = await makeGuild({ serverId: SERVER, timezone: "America/Chicago" });
  await makeGuildRole(guild, officer, { roleId: "502", level: "OFFICER" });
  team = await makeForeverTeam(guild);
  directory = new FakeDirectory().join(SERVER, officer.discordId, ["502"]);
  people = [];
  for (const [i, name] of NAMES.entries()) {
    const person = await makePerson({ discordId: `92000000000000020${i}`, displayName: name });
    const member = await makeGuildMember(guild, person);
    const place = await makeTeamMember(team, person, person, { addedAt: new Date("2026-12-01T00:00:00Z") });
    const character = await makeCharacter(person, { firstName: name, lastName: "Vale", class: "WARRIOR" }, { spec: "Arms", role: "DAMAGE" });
    await makeRosterCharacter(place, character);
    directory.join(SERVER, person.discordId);
    people.push({ person, place, member, character });
  }
  const weekly = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 3, hour: 19, minute: 0, lengthMinutes: 180 });
  await addWeeklyRaid(directory, as(officer), { teamNightId: weekly.id, instance: "HYJAL" });
  await addWeeklyRaid(directory, as(officer), { teamNightId: weekly.id, instance: "HYJAL" });
  wed = await prisma.raidNight.findFirstOrThrow({ where: { teamNightId: weekly.id }, orderBy: { startsAt: "asc" } });
  const sheet = await lineupSheet(directory, as(officer), { raidNightId: wed.id });
  [h1, h2] = sheet.raids.map((r) => r.id) as [string, string];
  // Hyjal 1: Aldo, Brumm, Cedra with Dorn as sub. Hyjal 2: Elia, Fenn with Garo as sub. Hilda sits out.
  const spots = [spot(h1, 0, 1, 1), spot(h1, 1, 1, 2), spot(h1, 2, 1, 3), sub(h1, 3, 1), spot(h2, 4, 1, 1), spot(h2, 5, 1, 2), sub(h2, 6, 1)];
  await saveLineup(directory, as(officer), { raidNightId: wed.id, version: 0, order: sheet.raids.map((r) => r.id), spots, publishRaids: [h1, h2] });
  vi.setSystemTime(AFTER);
});
afterEach(() => vi.useRealTimers());

const night = (by = officer) => nightWho(directory, as(by), { raidNightId: wed.id });
const key = (i: number) => people[i]!.member.id;
const change = (i: number, from: string | null, to: string | null, by = officer) => changeNightWho(directory, as(by), { raidNightId: wed.id, key: key(i), from, to });
const namesIn = (w: Awaited<ReturnType<typeof nightWho>>, raidId: string) => w.raids.find((r) => r.raidId === raidId)!.in.map((k) => w.people[k]!.name);

describe("the night's Who was in", () => {
  it("lists each raid's lineup, with its subs, and where everyone's saved, for officers", async () => {
    const w = await night();
    expect(w.canChange).toBe(true);
    expect(w.raids.map((r) => r.name)).toEqual(["Hyjal Summit 1", "Hyjal Summit 2"]);
    expect(namesIn(w, h1)).toEqual(["Aldo Vale", "Brumm Vale", "Cedra Vale"]);
    expect(w.raids[0]!.subs.map((k) => w.people[k]!.name)).toEqual(["Dorn Vale"]);
    // Hilda sits out but could be added.
    expect(w.people[key(7)]).toMatchObject({ name: "Hilda Vale", excusable: true, saves: [] });
  });

  it("keeps someone marked where they are, though they're never saved, and saves them again once they're back to Was there", async () => {
    await result(h1, 1);
    await setNightMark(directory, as(officer), { raidNightId: wed.id, teamMemberId: people[1]!.place.id, mark: "NO_SHOW" });
    expect(namesIn(await night(), h1)).toEqual(["Aldo Vale", "Brumm Vale", "Cedra Vale"]);
    expect(await savedNames(h1)).toEqual(["Aldo", "Cedra"]);
    // A change to the list keeps them in it, and still doesn't save them.
    await change(0, h1, null);
    expect(namesIn(await night(), h1)).toEqual(["Brumm Vale", "Cedra Vale"]);
    expect(await savedNames(h1)).toEqual(["Cedra"]);
    await setNightMark(directory, as(officer), { raidNightId: wed.id, teamMemberId: people[1]!.place.id, mark: "THERE" });
    expect(await savedNames(h1)).toEqual(["Brumm", "Cedra"]);
  });

  it("moves, takes out and adds one person, and refuses a change made from an old page", async () => {
    await change(0, h1, h2);
    let w = await night();
    expect(namesIn(w, h1)).toEqual(["Brumm Vale", "Cedra Vale"]);
    expect(namesIn(w, h2)).toEqual(["Elia Vale", "Fenn Vale", "Aldo Vale"]);
    expect(await refused(change(0, h1, h2))).toBe("stale");
    await change(1, h1, null);
    await change(7, null, h1);
    w = await night();
    expect(namesIn(w, h1)).toEqual(["Cedra Vale", "Hilda Vale"]);
    const rows = await prisma.auditLog.findMany({ where: { action: "raid.whoWasIn" } });
    expect(rows.map((r) => (r.change as { person: string }).person).sort()).toEqual(["added", "moved", "taken out"]);
    expect(JSON.stringify(rows.map((r) => r.change))).not.toContain("Vale");
    // Bosses in later save whoever's in then.
    await result(h1, 5);
    expect(await savedNames(h1)).toEqual(["Cedra", "Hilda"]);
  });

  it("won't put someone in another copy that night into this one, but moves them", async () => {
    await result(h2, 3);
    // This night's own lists aren't saves against it (the page reads them from the lists).
    expect((await night()).people[key(4)]!.saves).toEqual([]);
    expect(await refused(change(4, null, h1))).toBe("other_copy");
    await change(4, h2, h1);
    expect(namesIn(await night(), h1)).toContain("Elia Vale");
  });

  it("fills someone who called out into a raid, ending their call-out as the officer's change", async () => {
    await prisma.callOut.create({ data: { guildId: guild.id, teamId: team.id, raidNightId: wed.id, teamMemberId: people[2]!.place.id, personId: people[2]!.person.id } });
    expect(namesIn(await night(), h1)).toEqual(["Aldo Vale", "Brumm Vale"]);
    await change(2, null, h1);
    expect(namesIn(await night(), h1)).toEqual(["Aldo Vale", "Brumm Vale", "Cedra Vale"]);
    expect(await prisma.callOut.count({ where: { raidNightId: wed.id, endedAt: null } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: "attendance.in", actorPersonId: officer.id } })).toBe(1);
  });

  it("never lists someone in two copies of a raid on a night, kill or none, and a refusal keeps their call-out (Engineering, PR 136)", async () => {
    // No kills yet: Elia is in Hyjal 2's lineup, so Hyjal 1 can't take her as well.
    expect(await refused(change(4, null, h1))).toBe("other_copy");
    // She calls out; filling her into Hyjal 1 is still refused, and she stays called out.
    await prisma.callOut.create({ data: { guildId: guild.id, teamId: team.id, raidNightId: wed.id, teamMemberId: people[4]!.place.id, personId: people[4]!.person.id } });
    // An officer had kept her in Hyjal 2's list by hand.
    await setWhoWasIn(directory, as(officer), { raidId: h2, raidNightId: wed.id, keys: [key(4), key(5)] });
    expect(await refused(change(4, null, h1))).toBe("other_copy");
    expect(await prisma.callOut.count({ where: { raidNightId: wed.id, endedAt: null } })).toBe(1);
  });

  it("keeps the call-out when the change is refused (Security, PR 136)", async () => {
    await prisma.callOut.create({ data: { guildId: guild.id, teamId: team.id, raidNightId: wed.id, teamMemberId: people[2]!.place.id, personId: people[2]!.person.id } });
    vi.setSystemTime(BEFORE);
    await cancelRaid(directory, as(officer), h2);
    vi.setSystemTime(AFTER);
    expect(await refused(change(2, null, h2))).toBe("raid_cancelled");
    expect(await prisma.callOut.count({ where: { raidNightId: wed.id, endedAt: null } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "attendance.in" } })).toBe(0);
  });

  it("lets a list change when someone marked in it was saved to another copy since (Security, PR 136)", async () => {
    // Thursday morning, Aldo is saved to another Hyjal.
    vi.setSystemTime(BEFORE);
    const { raid, night: thu } = await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-07", hour: 8, minute: 0, instance: "HYJAL" });
    vi.setSystemTime(AFTER);
    await setNightMark(directory, as(officer), { raidNightId: wed.id, teamMemberId: people[0]!.place.id, mark: "NO_SHOW" });
    await setRaidResult(directory, as(officer), { raidId: raid.id, raidNightId: thu.id, bossesDown: 13 });
    await setWhoWasIn(directory, as(officer), { raidId: raid.id, raidNightId: thu.id, keys: [key(0)] });
    await result(h1, 13);
    // Wednesday's Hyjal 1 still has Aldo (marked), and its list can still change.
    await change(1, h1, null);
    expect(namesIn(await night(), h1)).toEqual(["Aldo Vale", "Cedra Vale"]);
  });

  it("fills a raid with no lineup from everyone there who isn't in another raid", async () => {
    await prisma.lineupSpot.deleteMany({ where: { raidNightId: wed.id, raidId: h1 } });
    expect((await night()).raids[0]).toMatchObject({ lineup: false, in: [] });
    const w = await fillRaidFromNight(directory, as(officer), { raidNightId: wed.id, raidId: h1 });
    expect(namesIn(w, h1)).toEqual(["Aldo Vale", "Brumm Vale", "Cedra Vale", "Dorn Vale", "Garo Vale", "Hilda Vale"]);
  });

  it("leaves out of a fill anyone saved to another copy, rather than refusing the rest (QA, PR 136)", async () => {
    vi.setSystemTime(BEFORE);
    const { raid, night: thu } = await addRaid(directory, as(officer), { teamId: team.id, kind: "MANDATORY", date: "2027-01-07", hour: 8, minute: 0, instance: "HYJAL" });
    vi.setSystemTime(AFTER);
    await setRaidResult(directory, as(officer), { raidId: raid.id, raidNightId: thu.id, bossesDown: 13 });
    await setWhoWasIn(directory, as(officer), { raidId: raid.id, raidNightId: thu.id, keys: [key(7)] });
    await prisma.lineupSpot.deleteMany({ where: { raidNightId: wed.id, raidId: h1 } });
    const w = await fillRaidFromNight(directory, as(officer), { raidNightId: wed.id, raidId: h1 });
    expect(namesIn(w, h1)).toEqual(["Aldo Vale", "Brumm Vale", "Cedra Vale", "Dorn Vale", "Garo Vale"]);
  });

  it("is changed by officers only; the guild reads it from the published lineup, with nothing of subs, saves or excuses", async () => {
    const rae = people[7]!.person;
    expect(await refused(night(rae))).toBe("access");
    await prisma.guild.update({ where: { id: guild.id }, data: { raidersSignIn: true } });
    setFeatures({ raidersOnSite: true });
    onTestFinished(() => setFeatures());
    await result(h2, 3);
    const w = await night(rae);
    expect(w.canChange).toBe(false);
    expect(namesIn(w, h1)).toEqual(["Aldo Vale", "Brumm Vale", "Cedra Vale"]);
    expect(w.raids.every((r) => r.subs.length === 0)).toBe(true);
    expect(Object.values(w.people).every((p) => !("saves" in p) && !("excusable" in p))).toBe(true);
    expect(await refused(change(7, null, h1, rae))).toBe("access");
    expect(await refused(fillRaidFromNight(directory, as(rae), { raidNightId: wed.id, raidId: h1 }))).toBe("access");
    // A draft never shows: unpublished, the raid has nothing to show.
    await prisma.lineupSpot.deleteMany({ where: { raidNightId: wed.id, raidId: h1, published: true } });
    expect((await night(rae)).raids[0]).toMatchObject({ shown: false, in: [] });
  });
});
