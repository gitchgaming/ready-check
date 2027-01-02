// Who's already saved: Who was in a raid on a night (its lineup until an
// officer changes it, subs unticked), the saves a kill makes, per character
// and across the guild's teams, and the refusal for someone saved to another
// copy of the same raid.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { setFeatures } from "@ready-check/core/features.js";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { addOneOffNight, addWeeklyNight, addWeeklyRaid, cancelNight, cancelRaid } from "@ready-check/core/raidNights.js";
import { setRaidResult } from "@ready-check/core/raidResults.js";
import { bossTotal } from "@ready-check/core/raidInstances.js";
import { lineupSheet, LineupRefused, saveLineup, SUB_GROUP, type SheetSpot } from "@ready-check/core/lineups.js";
import { killRuns, lockoutSaves, savesOf, SaveRefused, setWhoWasIn, whoWasIn } from "@ready-check/core/raidSaves.js";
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

describe("Who was in", () => {
  // UX's started-night page: people are marked, moved and filled before any bosses are in.
  it("can be read and set before the night's result, and filling the bosses in later saves who's in then", async () => {
    vi.setSystemTime(BEFORE);
    expect(await refused(who(h1))).toBe("not_started");
    vi.setSystemTime(AFTER);
    expect(await who(h1)).toMatchObject({ kill: false, edited: false });
    await setWho(h1, [0, 1, 7]);
    expect(await savedNames(h1)).toEqual([]);
    // A blank result keeps the list an officer set.
    await result(h1, 5);
    await result(h1, null);
    expect((await who(h1)).edited).toBe(true);
    await result(h1, 5);
    expect(await savedNames(h1)).toEqual(["Aldo", "Brumm", "Hilda"]);
  });

  it("never saves a no-show or someone excused, even on a list changed by hand before", async () => {
    await result(h1, 5);
    await setWho(h1, [0, 1, 2]);
    await prisma.nightMark.create({ data: { guildId: guild.id, teamId: team.id, raidNightId: wed.id, teamMemberId: people[0]!.place.id, personId: people[0]!.person.id, mark: "NO_SHOW" } });
    await prisma.nightMark.create({ data: { guildId: guild.id, teamId: team.id, raidNightId: wed.id, teamMemberId: people[1]!.place.id, personId: people[1]!.person.id, mark: "EXCUSED" } });
    expect(await savedNames(h1)).toEqual(["Cedra"]);
    // Back to Was there saves them again.
    await prisma.nightMark.deleteMany({ where: { raidNightId: wed.id } });
    expect(await savedNames(h1)).toEqual(["Aldo", "Brumm", "Cedra"]);
  });

  it("starts as the lineup, ticked, with the subs unticked, and saves the lineup", async () => {
    await result(h1, 5);
    const w = await who(h1);
    expect(w).toMatchObject({ name: "Hyjal Summit 1", size: 20, kill: true, edited: false });
    expect(w.people.map((p) => [p.name, p.from, p.in])).toEqual([
      ["Aldo Vale", "LINEUP", true],
      ["Brumm Vale", "LINEUP", true],
      ["Cedra Vale", "LINEUP", true],
      ["Dorn Vale", "SUB", false],
    ]);
    expect(w.others.map((p) => p.name)).toEqual(["Elia Vale", "Fenn Vale", "Garo Vale", "Hilda Vale"]);
    expect(await savedNames(h1)).toEqual(["Aldo", "Brumm", "Cedra"]);
  });

  it("takes a ticked sub and an unticked no-show, and more than the raid's size is fine", async () => {
    await result(h1, 5);
    const w = await setWho(h1, [0, 1, 3]);
    expect(w.edited).toBe(true);
    expect(w.people.map((p) => [p.name, p.in])).toEqual([
      ["Aldo Vale", true],
      ["Brumm Vale", true],
      ["Cedra Vale", false],
      ["Dorn Vale", true],
    ]);
    expect(await savedNames(h1)).toEqual(["Aldo", "Brumm", "Dorn"]);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "raid.whoWasIn" } });
    expect(audit.change).toEqual({ before: { count: 3, edited: false }, after: { count: 3, edited: true } });
    expect(audit.targetIds).toEqual([h1, wed.id]);
    // Back to the lineup.
    expect((await setWho(h1, null)).edited).toBe(false);
    expect(await savedNames(h1)).toEqual(["Aldo", "Brumm", "Cedra"]);
  });

  it("is kept when the result is cleared and filled in again (QA)", async () => {
    const total = bossTotal("HYJAL")!;
    // Cleared, so it stays on its night, where a blank result used to delete the run and its list.
    await result(h1, total);
    await setWho(h1, [0, 1, 3]);
    await result(h1, null);
    expect(await savedNames(h1)).toEqual([]);
    await result(h1, total);
    const w = await who(h1);
    expect(w.edited).toBe(true);
    expect(await savedNames(h1)).toEqual(["Aldo", "Brumm", "Dorn"]);
  });

  it("is kept when an unfinished raid's result is cleared, taking it back to its night, and filled in again (engineering)", async () => {
    // Bosses left: it moves on to the next Mandatory night, and blank brings it back here.
    const sat = await addOneOffNight(directory, as(officer), { teamId: team.id, date: "2027-01-09", hour: 19, minute: 0 });
    const moved = await result(h1, 5);
    expect(moved.movedTo).toBe(sat.id);
    await setWho(h1, [0, 1, 3]);
    const cleared = await result(h1, null);
    expect(cleared.run).toMatchObject({ bossesDown: null });
    expect(await prisma.raid.findUniqueOrThrow({ where: { id: h1 } })).toMatchObject({ raidNightId: wed.id });
    await result(h1, 5);
    expect((await who(h1)).edited).toBe(true);
    expect(await savedNames(h1)).toEqual(["Aldo", "Brumm", "Dorn"]);
  });

  it("refuses someone saved to another copy of the raid, and shows where", async () => {
    await result(h1, 5);
    await result(h2, 3);
    const w = await who(h1);
    expect(w.others.find((p) => p.name === "Elia Vale")).toMatchObject({ savedTo: "Hyjal Summit 2" });
    expect(w.others.find((p) => p.name === "Garo Vale")).toMatchObject({ savedTo: null }); // a sub who never came in
    try {
      await setWho(h1, [0, 1, 2, 4]);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(SaveRefused);
      expect((err as SaveRefused).code).toBe("saved_elsewhere");
      expect((err as SaveRefused).names).toEqual(["Elia Vale: Hyjal Summit 2"]);
    }
    expect(await setWho(h1, [0, 1, 2, 6]).then(() => "passed")).toBe("passed");
  });

  // The owner, 2027-01-02: attendance is the guild's to see. Only officers change the list.
  it("is set by officers only, and read by the guild where raiders may sign in, from the published lineup with no one to add", async () => {
    await result(h1, 5);
    const rae = people[7]!.person;
    expect(await refused(whoWasIn(directory, as(rae), { raidId: h1, raidNightId: wed.id }))).toBe("access");
    await prisma.guild.update({ where: { id: guild.id }, data: { raidersSignIn: true } });
    setFeatures({ raidersOnSite: true });
    onTestFinished(() => setFeatures());
    const read = await whoWasIn(directory, as(rae), { raidId: h1, raidNightId: wed.id });
    expect(read.people.map((p) => [p.name, p.in])).toEqual((await who(h1)).people.map((p) => [p.name, p.in]));
    expect(read.others).toEqual([]);
    expect(await refused(setWho(h1, [0], rae))).toBe("access");
    // A draft lineup is officers' only: unpublished, a raider reads nobody from it.
    await prisma.lineupSpot.deleteMany({ where: { raidNightId: wed.id, raidId: h1, published: true } });
    expect((await who(h1)).people.length).toBe(4);
    expect((await whoWasIn(directory, as(rae), { raidId: h1, raidNightId: wed.id })).people).toEqual([]);
    expect(await refused(whoWasIn(directory, { kind: "agent", officer }, { raidId: h1, raidNightId: wed.id }))).toBe("passed");
    expect(await refused(whoWasIn(directory, as(officer), { raidId: "nope", raidNightId: wed.id }))).toBe("not_found");
  });

  // Security: where else someone is saved reads drafts too, so a raider never gets it.
  it("tells a raider nothing of where someone is saved, as that can come from a draft lineup", async () => {
    // Hyjal 1 killed a boss with only its draft (Aldo in it); Aldo is also in Hyjal 2's published lineup.
    await prisma.lineupSpot.deleteMany({ where: { raidNightId: wed.id, raidId: h1, published: true } });
    await prisma.lineupSpot.create({ data: { guildId: guild.id, teamId: team.id, raidNightId: wed.id, raidId: h2, personId: people[0]!.person.id, group: 1, slot: 3, spec: "MAIN", published: true } });
    await result(h1, 5);
    const officers = await whoWasIn(directory, as(officer), { raidId: h2, raidNightId: wed.id });
    expect(officers.people.find((p) => p.name === "Aldo Vale")).toMatchObject({ savedTo: "Hyjal Summit 1" });
    await prisma.guild.update({ where: { id: guild.id }, data: { raidersSignIn: true } });
    setFeatures({ raidersOnSite: true });
    onTestFinished(() => setFeatures());
    const raider = await whoWasIn(directory, as(people[7]!.person), { raidId: h2, raidNightId: wed.id });
    expect(raider.people.find((p) => p.name === "Aldo Vale")).toBeDefined();
    expect(raider.people.map((p) => p.savedTo)).toEqual(raider.people.map(() => null));
    expect(JSON.stringify(raider)).not.toContain("Hyjal Summit 1");
  });

  // Security: as setRaidResult, a list on a cancelled raid or night would make a run that counts the night as held.
  it("refuses a list for a cancelled raid, or a raid on a cancelled night", async () => {
    vi.setSystemTime(BEFORE);
    await cancelRaid(directory, as(officer), h1);
    vi.setSystemTime(AFTER);
    expect(await refused(setWho(h1, [0]))).toBe("raid_cancelled");
    vi.setSystemTime(BEFORE);
    await cancelNight(directory, as(officer), wed.id);
    vi.setSystemTime(AFTER);
    expect(await refused(setWho(h2, [4]))).toBe("night_cancelled");
    expect(await prisma.raidRun.count({ where: { raidNightId: wed.id } })).toBe(0);
  });

  it("refuses someone outside the guild, and a list that can't be read", async () => {
    await result(h1, 5);
    expect(await refused(setWhoWasIn(directory, as(officer), { raidId: h1, raidNightId: wed.id, keys: ["00000000-0000-4000-8000-000000000001"] }))).toBe("not_member");
    expect(await refused(setWhoWasIn(directory, as(officer), { raidId: h1, raidNightId: wed.id, keys: "all" }))).toBe("bad_request");
  });

  it("refuses anyone not approved, unless they're in the lineup or already on the list", async () => {
    await result(h1, 5);
    const status = (i: number, s: "PENDING" | "DECLINED" | "ARCHIVED" | "APPROVED" | "LEFT") => prisma.guildMember.update({ where: { id: people[i]!.member.id }, data: s === "ARCHIVED" ? { status: s, archivedAt: new Date(), leftAt: new Date(), removedById: officer.id } : { status: s } });
    await status(7, "PENDING");
    expect(await refused(setWho(h1, [0, 7]))).toBe("not_member");
    await status(7, "DECLINED");
    expect(await refused(setWho(h1, [0, 7]))).toBe("not_member");
    // Hilda, approved, goes on the list; archived since, she can stay on it.
    await status(7, "APPROVED");
    expect(await refused(setWho(h1, [0, 7]))).toBe("passed");
    await status(7, "ARCHIVED");
    expect(await refused(setWho(h1, [0, 1, 7]))).toBe("passed");
    // Aldo is in the lineup and Dorn a sub, so they stay whatever happened since.
    await status(0, "ARCHIVED");
    await status(3, "LEFT");
    expect(await refused(setWho(h1, [0, 3]))).toBe("passed");
  });

  it("leaves out of the default anyone who called out, was marked, or wasn't in, and lists them unticked", async () => {
    // Brumm called out after the lineup was published; Cedra was a no-show.
    await prisma.callOut.create({ data: { guildId: guild.id, teamId: team.id, raidNightId: wed.id, teamMemberId: people[1]!.place.id, personId: people[1]!.person.id } });
    await prisma.nightMark.create({ data: { guildId: guild.id, teamId: team.id, raidNightId: wed.id, teamMemberId: people[2]!.place.id, personId: people[2]!.person.id, mark: "NO_SHOW" } });
    await result(h1, 5);
    const list = await who(h1);
    const ticked = (i: number) => list.people.find((p) => p.key === people[i]!.member.id)?.in;
    expect([ticked(0), ticked(1), ticked(2)]).toEqual([true, false, false]);
    expect(list.people.filter((p) => p.from === "LINEUP").map((p) => p.away)).toEqual([null, "CALLED_OUT", "NO_SHOW"]);
    expect(await savedNames(h1)).toEqual(["Aldo"]);
  });

  it("leaves out someone Excused, and a Freelancer whose sign-up ended", async () => {
    await prisma.nightMark.create({ data: { guildId: guild.id, teamId: team.id, raidNightId: wed.id, teamMemberId: people[4]!.place.id, personId: people[4]!.person.id, mark: "EXCUSED" } });
    const free = await makePerson({ discordId: "920000000000000301", displayName: "Jory" });
    await makeGuildMember(guild, free);
    const character = await makeCharacter(free, { firstName: "Jory", lastName: "Vale", class: "MAGE" }, { spec: "Fire", role: "DAMAGE" });
    await prisma.characterNameClaim.create({ data: { guildId: guild.id, characterId: character.id, nameKey: character.nameKey } });
    await prisma.signUp.create({ data: { guildId: guild.id, teamId: team.id, raidNightId: wed.id, personId: free.id, endedAt: BEFORE } });
    await result(h2, 5);
    const list = await who(h2);
    expect(list.people.find((p) => p.key === people[4]!.member.id)).toMatchObject({ in: false, usual: false });
    expect(list.others.some((p) => p.name === "Jory Vale")).toBe(false);
    expect(await savedNames(h2)).toEqual(["Fenn"]);
  });

  it("offers the night's Freelancers who were brought in", async () => {
    const free = await makePerson({ discordId: "920000000000000300", displayName: "Ivo" });
    await makeGuildMember(guild, free);
    const character = await makeCharacter(free, { firstName: "Ivo", lastName: "Vale", class: "MAGE" }, { spec: "Fire", role: "DAMAGE" });
    await prisma.characterNameClaim.create({ data: { guildId: guild.id, characterId: character.id, nameKey: character.nameKey } });
    directory.join(SERVER, free.discordId);
    await prisma.signUp.create({ data: { guildId: guild.id, teamId: team.id, raidNightId: wed.id, personId: free.id, broughtInAt: BEFORE, broughtInById: officer.id } });
    await result(h1, 5);
    const ivo = (await who(h1)).others.find((p) => p.name === "Ivo Vale");
    expect(ivo).toMatchObject({ from: "TEAM", in: false });
    const member = await prisma.guildMember.findFirstOrThrow({ where: { personId: free.id } });
    await setWhoWasIn(directory, as(officer), { raidId: h1, raidNightId: wed.id, keys: [people[0]!.member.id, member.id] });
    expect((await savesOf(h1)).map((s) => s.characterId)).toContain(character.id);
  });

  it("sends no name, class or spec for someone forgotten, and notes the agent's officer", async () => {
    await result(h2, 5);
    await prisma.person.update({ where: { id: people[4]!.person.id }, data: { forgottenAt: new Date() } });
    const elia = (await who(h2)).people.find((p) => p.key === people[4]!.member.id)!;
    expect(elia).toMatchObject({ name: null, wowClass: null, spec: null });
    await setWhoWasIn(directory, { kind: "agent", officer }, { raidId: h2, raidNightId: wed.id, keys: [people[5]!.member.id] });
    expect((await prisma.raidRun.findFirstOrThrow({ where: { raidId: h2, raidNightId: wed.id } })).whoSetById).toBe(officer.id);
  });
});

describe("saves", () => {
  it("come only from a night that killed a boss", async () => {
    await result(h1, 0);
    expect(await savedNames(h1)).toEqual([]);
    expect((await who(h1)).kill).toBe(false);
    expect(killRuns([
      { bossesDown: 6, night: { startsAt: new Date(1) } },
      { bossesDown: 6, night: { startsAt: new Date(2) } },
      { bossesDown: null, night: { startsAt: new Date(3) } },
      { bossesDown: 9, night: { startsAt: new Date(4) } },
    ]).map((r) => r.bossesDown)).toEqual([6, 9]);
  });

  it("keep the character played, so a later main change doesn't move them", async () => {
    await result(h1, 5);
    await setWho(h1, [0, 1, 2]);
    const alt = await makeCharacter(people[0]!.person, { firstName: "Aldy", lastName: "Vale", class: "MAGE" }, { spec: "Frost", role: "DAMAGE" });
    await prisma.rosterCharacter.updateMany({ where: { teamMemberId: people[0]!.place.id, isMain: true }, data: { endedAt: new Date() } });
    await makeRosterCharacter(people[0]!.place, alt);
    expect((await savesOf(h1)).map((s) => s.characterId)).toContain(people[0]!.character.id);
  });

  it("count across the guild's teams, by character", async () => {
    await result(h2, 3);
    const alts = await makeForeverTeam(guild, { name: "Alt Raid" });
    const elia = people[4]!;
    await makeTeamMember(alts, elia.person, elia.person, { addedAt: new Date("2026-12-01T00:00:00Z") });
    const saves = await lockoutSaves(prisma, guild.id, wed.weekStart, { instance: "HYJAL", forTeamId: alts.id });
    expect(saves.find((s) => s.characterId === elia.character.id)).toMatchObject({ raidName: "Hyjal Summit 2 · Main Raid", teamId: team.id });
    // Another guild's saves never count.
    const other = await makeGuild({ serverId: "222222222222222222", name: "Other" });
    expect(await lockoutSaves(prisma, other.id, wed.weekStart)).toEqual([]);
  });
});

describe("the lineup sheet", () => {
  const sheetNow = () => lineupSheet(directory, as(officer), { raidNightId: wed.id });
  const saveSheet = async (change: (spots: SheetSpot[]) => SheetSpot[], extra: { publishRaids?: string[]; finalOn?: string[] } = {}) => {
    const s = await sheetNow();
    return saveLineup(directory, as(officer), { raidNightId: wed.id, version: s.version, order: s.raids.map((r) => r.id), spots: change(s.spots), ...extra });
  };

  it("says who's saved where, and how many are saved to each raid", async () => {
    await result(h2, 3);
    // The night's own lineup doesn't save anyone against itself (QA S2); a list an officer set does.
    expect((await sheetNow()).people.find((p) => p.name === "Elia Vale")!.saved).toEqual([]);
    await setWho(h2, [4, 5]);
    const s = await sheetNow();
    expect(s.people.find((p) => p.name === "Elia Vale")!.saved).toEqual([{ raidId: h2, instance: "HYJAL", raidName: "Hyjal Summit 2", raidNightId: wed.id }]);
    expect(s.people.find((p) => p.name === "Aldo Vale")!.saved).toEqual([]);
    expect(s.raidSaved).toEqual({ [h2]: { saved: 2, out: 0 } });
  });

  it("won't put someone saved to Hyjal 2 into Hyjal 1", async () => {
    await result(h2, 3);
    await setWho(h2, [4, 5]);
    const elia = people[4]!.member.id;
    const moved = (spots: SheetSpot[]) => spots.map((x) => (x.key === elia ? { ...x, raidId: h1, group: 2, slot: 1 } : x));
    expect(await refused(saveSheet(moved))).toBe("saved_elsewhere");
  });

  it("lets two people who traded raids on the night swap on its own lineup afterwards", async () => {
    await result(h1, 3);
    await result(h2, 3);
    const aldo = people[0]!.member.id;
    const elia = people[4]!.member.id;
    const swap = (spots: SheetSpot[]) => spots.map((x) => (x.key === aldo ? { ...x, key: elia } : x.key === elia ? { ...x, key: aldo } : x));
    expect(await refused(saveSheet(swap, { publishRaids: [h1, h2] }))).toBe("passed");
    expect((await savesOf(h1)).map((x) => x.characterId)).toContain(people[4]!.character.id);
  });

  it("keeps someone placed before their save came in, but won't publish or lock in the raid with them", async () => {
    // Aldo is in Hyjal 1's lineup, and then ticked in Hyjal 2's Who was in.
    await result(h2, 3);
    await setWho(h2, [4, 5, 0]);
    const s = await sheetNow();
    expect(s.people.find((p) => p.name === "Aldo Vale")!.saved.map((x) => x.raidId)).toEqual([h2]);
    expect(await refused(saveSheet((spots) => spots))).toBe("passed");
    expect(await refused(saveSheet((spots) => spots, { publishRaids: [h1] }))).toBe("saved_elsewhere");
    expect(await refused(saveSheet((spots) => spots, { finalOn: [h1] }))).toBe("saved_elsewhere");
    const aldo = people[0]!.member.id;
    expect(await refused(saveSheet((spots) => spots.filter((x) => !(x.key === aldo && x.raidId === h1)), { publishRaids: [h1] }))).toBe("passed");
  });
});
