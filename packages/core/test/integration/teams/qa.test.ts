import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { onChange, type ChangeEvent } from "@ready-check/core/changes.js";
import { InvalidGuildInput } from "@ready-check/core/guilds.js";
import { CharacterOnRoster, claimNamesInGuild, createCharacter, editCharacter, removeCharacter } from "@ready-check/core/characters.js";
import {
  InvalidPlaceType,
  AlreadyOnTeam,
  CannotRemove,
  InvalidReviewDate,
  InvalidRoster,
  NotATrial,
  NotApprovedMember,
  PlaceEnded,
  TeamNameTaken,
  TeamRemoved,
  addToTeam,
  changeType,
  createTeam,
  endPlace,
  getRoster,
  listTeams,
  previewRemoveTeam,
  removeFromGuild,
  removeTeam,
  renameTeam,
  restoreTeam,
  setReviewBy,
  setRosterCharacters,
} from "@ready-check/core/teams.js";
import type { Character, Guild, Person, Team, TeamMember } from "@ready-check/core/generated/prisma/client.js";
import { makeCharacter, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { expectClaimsMatchMemberships } from "../../../../../test/characters.js";
import { expectRostersValid } from "../../../../../test/rosters.js";
import { FakeDirectory } from "../access/directory.js";

// E2: teams and rosters in core. Officers create, rename, remove and
// restore teams; place approved members on them as Raider, Trial or
// Freelancer with their own live characters (one main); end places; and
// remove people from the guild. One per-person lock (E1's) serializes every
// write to a person's places and rosters. Every change is audited with ids
// and fixed values; no-ops write nothing.

const SERVER = "111111111111111111";
const OTHER = "222222222222222222";
const ROLE = { leader: "501", officer: "502", leaderB: "601", officerB: "602" };
const DAY = 86_400_000;

let directory: FakeDirectory;
let guild: Guild;
let guildB: Guild;
let p: Record<
  "owner" | "leader" | "officer" | "officer2" | "member" | "member2" | "pending" | "declined" | "left" | "visitor" | "goneFromDiscord" | "officerB",
  Person
>;
const as = (person: Person): Actor => ({ kind: "person", person });
let events: ChangeEvent[] = [];
let stop: () => void;

beforeEach(async () => {
  await resetForever();
  const ids = Object.fromEntries(
    ["owner", "leader", "officer", "officer2", "member", "member2", "pending", "declined", "left", "visitor", "goneFromDiscord", "officerB"].map((k, i) => [
      k,
      `9000000000000000${String(i + 10)}`,
    ]),
  );
  p = {} as typeof p;
  for (const [k, discordId] of Object.entries(ids)) p[k as keyof typeof p] = await makePerson({ discordId, displayName: `Person ${k}` });
  guild = await makeGuild({ serverId: SERVER, name: "Forever" });
  guildB = await makeGuild({ serverId: OTHER, name: "Other" });
  await makeGuildRole(guild, p.owner, { roleId: ROLE.leader, level: "GUILD_LEADER" });
  await makeGuildRole(guild, p.leader, { roleId: ROLE.officer, level: "OFFICER" });
  await makeGuildRole(guildB, p.owner, { roleId: ROLE.officerB, level: "OFFICER" });
  for (const k of ["leader", "officer", "officer2", "member", "member2", "goneFromDiscord"] as const) await makeGuildMember(guild, p[k]);
  await makeGuildMember(guild, p.pending, { status: "PENDING" });
  await makeGuildMember(guild, p.declined, { status: "DECLINED" });
  await makeGuildMember(guild, p.left, { status: "LEFT", leftAt: new Date() });
  await makeGuildMember(guildB, p.officerB);
  directory = new FakeDirectory()
    .setOwner(SERVER, p.owner.discordId)
    .join(SERVER, p.owner.discordId)
    .join(SERVER, p.leader.discordId, [ROLE.leader])
    .join(SERVER, p.officer.discordId, [ROLE.officer])
    .join(SERVER, p.officer2.discordId, [ROLE.officer])
    .join(SERVER, p.member.discordId)
    .join(SERVER, p.member2.discordId)
    .join(SERVER, p.pending.discordId)
    .join(SERVER, p.declined.discordId)
    .join(SERVER, p.left.discordId)
    .join(SERVER, p.visitor.discordId)
    .join(OTHER, p.officerB.discordId, [ROLE.officerB]);
  // goneFromDiscord has an APPROVED row but left the Discord server.
  events = [];
  stop = onChange((e) => events.push(e));
});
afterEach(() => stop());

const flush = () => new Promise<void>((r) => setImmediate(() => setImmediate(r)));
async function refusal(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (err) {
    return err;
  }
  throw new Error("expected a refusal");
}
const audit = (action?: string) => prisma.auditLog.findMany({ where: action ? { action } : {}, orderBy: { at: "asc" } });
const officer = () => as(p.officer);

const letters = (n: number) => [...String(n)].map((d) => "abcdefghij"[Number(d)]).join("");
let charN = 0;
/** A live character of the person (made by the factory, as E1 would). */
const char = (person: Person, over: Partial<Character> = {}) => makeCharacter(person, { firstName: `Char${letters(++charN)}`, ...over });

async function team(name = "Main Raid", g = guild): Promise<Team> {
  return createTeam(directory, g === guild ? officer() : as(p.officerB), { guildId: g.id, name });
}
async function place(t: Team, person: Person, type: "RAIDER" | "TRIAL" | "FREE_LANCER" = "RAIDER", chars?: Character[]): Promise<TeamMember> {
  const cs = chars ?? [await char(person)];
  return addToTeam(directory, officer(), { teamId: t.id, personId: person.id, type, characterIds: cs.map((c) => c.id), mainId: cs[0]!.id });
}

describe("team names", () => {
  it("creates a team with D5's cleaned name and a key", async () => {
    const t = await team("  Main   Raid ");
    expect(t).toMatchObject({ guildId: guild.id, name: "Main Raid", nameKey: "main raid", removedAt: null });
    const [row] = await audit("team.create");
    expect(row).toMatchObject({ guildId: guild.id, teamId: t.id, targetIds: [t.id] });
    expect(JSON.stringify(row)).not.toContain("Main Raid");
    const texts = await prisma.auditText.findMany({ where: { auditLogId: row!.id } });
    expect(texts).toEqual([expect.objectContaining({ kind: "teamName", text: "Main Raid" })]);
  });

  it.each([["one letter", "M"], ["51 characters", "M".repeat(51)], ["a zero-width space", "Main\u200bRaid"], ["a bidi override", "Main\u202eRaid"], ["only spaces", "   "], ["a newline control", "Main\u0007Raid"]])(
    "refuses %s",
    async (_, name) => {
      expect(await refusal(team(name))).toBeInstanceOf(InvalidGuildInput);
      expect(await prisma.team.count()).toBe(0);
    },
  );

  it("refuses the same name in other capitals in the same guild, including accented capitals", async () => {
    await team("Élite");
    expect(await refusal(team("ÉLITE"))).toBeInstanceOf(TeamNameTaken);
    expect(await refusal(team("élite"))).toBeInstanceOf(TeamNameTaken);
  });

  it("allows the same name in another guild, and a different accent", async () => {
    await team("Main Raid");
    await team("Main Raid", guildB);
    await team("Mäin Raid");
  });

  it("lets a removed team's name be used again", async () => {
    const t = await team("Main Raid");
    await removeTeam(directory, officer(), t.id);
    await team("main raid");
  });

  it("in a race of two creates with one name in other capitals, exactly one wins", async () => {
    for (const [a, b] of [["Élite", "ÉLITE"], ["Alpha", "alpha"], ["Ünder", "üNDER"]]) {
      const results = await Promise.allSettled([team(a), team(b)]);
      expect(results.filter((r) => r.status === "fulfilled"), a).toHaveLength(1);
      expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(TeamNameTaken);
    }
  });

  it("renames, refuses a taken name, and treats the same stored name as a no-op", async () => {
    const t = await team("Main Raid");
    await team("Alt Raid");
    expect(await refusal(renameTeam(directory, officer(), t.id, "ALT RAID"))).toBeInstanceOf(TeamNameTaken);
    await renameTeam(directory, officer(), t.id, "  Main  Raid ");
    expect(await audit("team.rename")).toHaveLength(0);
    await renameTeam(directory, officer(), t.id, "Mythic");
    expect((await prisma.team.findUniqueOrThrow({ where: { id: t.id } })).nameKey).toBe("mythic");
    expect(await audit("team.rename")).toHaveLength(1);
  });

  it("can change only the capitals of its own name", async () => {
    const t = await team("Main Raid");
    await renameTeam(directory, officer(), t.id, "MAIN RAID");
    expect((await prisma.team.findUniqueOrThrow({ where: { id: t.id } })).name).toBe("MAIN RAID");
  });

  it("refuses renaming a removed team, and allows renaming into a removed team's name", async () => {
    const gone = await team("Gone");
    await removeTeam(directory, officer(), gone.id);
    expect(await refusal(renameTeam(directory, officer(), gone.id, "Back"))).toBeInstanceOf(TeamRemoved);
    const t = await team("Main Raid");
    await renameTeam(directory, officer(), t.id, "Gone");
  });
});

describe("placing people", () => {
  let t: Team;
  beforeEach(async () => {
    t = await team();
  });

  it("places an approved member with their characters, one main, and audits ids only", async () => {
    const [a, b] = [await char(p.member), await char(p.member)];
    const pl = await addToTeam(directory, officer(), { teamId: t.id, personId: p.member.id, type: "RAIDER", characterIds: [a.id, b.id], mainId: b.id });
    expect(pl).toMatchObject({ teamId: t.id, personId: p.member.id, type: "RAIDER", addedById: p.officer.id, endedAt: null, reviewBy: null });
    const rows = await prisma.rosterCharacter.findMany({ where: { teamMemberId: pl.id } });
    expect(rows.map((r) => [r.characterId, r.isMain]).sort()).toEqual([[a.id, false], [b.id, true]].sort());
    const [row] = await audit("roster.add");
    expect(row).toMatchObject({ guildId: guild.id, teamId: t.id, subjectIds: [p.member.id], targetIds: [pl.id] });
    expect(JSON.stringify(row)).not.toMatch(/Char|Person member|Stormborn/);
    await expectRostersValid();
  });

  it.each(["pending", "declined", "left", "visitor"] as const)("refuses a %s person (NotApprovedMember)", async (who) => {
    expect(await refusal(place(t, p[who]))).toBeInstanceOf(NotApprovedMember);
    expect(await prisma.teamMember.count()).toBe(0);
  });

  it("refuses a forgotten person, even with an APPROVED row", async () => {
    await prisma.person.update({ where: { id: p.member.id }, data: { forgottenAt: new Date() } });
    expect(await refusal(place(t, p.member))).toBeInstanceOf(NotApprovedMember);
  });

  it("refuses a second active place on one team, naming the first, and allows a rejoin after ending", async () => {
    const first = await place(t, p.member);
    const err = await refusal(place(t, p.member));
    expect(err).toBeInstanceOf(AlreadyOnTeam);
    expect((err as AlreadyOnTeam).teamMemberId).toBe(first.id);
    await endPlace(directory, officer(), first.id);
    const again = await place(t, p.member, "TRIAL");
    expect(again.id).not.toBe(first.id);
    expect(await prisma.teamMember.count({ where: { personId: p.member.id } })).toBe(2);
    await expectRostersValid();
  });

  // Feature 3: a character is the main on one team of a guild, so each place has its own main.
  it("puts one person on three teams as different types, and one on five", async () => {
    const teams = [t, await team("Two"), await team("Three"), await team("Four"), await team("Five")];
    for (const [i, x] of teams.slice(0, 3).entries()) await place(x, p.member, (["RAIDER", "TRIAL", "RAIDER"] as const)[i]);
    for (const x of teams) await place(x, p.member2, "RAIDER");
    expect(await prisma.teamMember.count({ where: { personId: p.member2.id, endedAt: null } })).toBe(5);
    await expectRostersValid();
  });

  it("refuses a removed team", async () => {
    await removeTeam(directory, officer(), t.id);
    expect(await refusal(place(t, p.member))).toBeInstanceOf(TeamRemoved);
  });

  it("places someone who has left Discord but is still APPROVED (the row decides)", async () => {
    await place(t, p.goneFromDiscord);
  });
});

describe("roster characters", () => {
  let t: Team;
  beforeEach(async () => {
    t = await team();
  });
  const add = (characterIds: string[], mainId: string, person = p.member) =>
    addToTeam(directory, officer(), { teamId: t.id, personId: person.id, type: "RAIDER", characterIds, mainId });
  const reason = async (work: Promise<unknown>) => ((await refusal(work)) as InvalidRoster).reason;

  it("refuses every bad set with its reason, and writes nothing", async () => {
    const mine = await char(p.member);
    const other = await char(p.member);
    const theirs = await char(p.member2);
    const gone = await char(p.member, { removedAt: new Date() });
    expect(await reason(add([], mine.id))).toBe("empty");
    expect(await reason(add([mine.id], other.id))).toBe("main-missing");
    expect(await reason(add([mine.id, theirs.id], mine.id))).toBe("not-theirs");
    expect(await reason(add([mine.id, "00000000-0000-4000-8000-00000000dead"], mine.id))).toBe("not-theirs");
    expect(await reason(add([mine.id, "not-a-uuid"], mine.id))).toBe("not-theirs");
    expect(await reason(add([mine.id, gone.id], mine.id))).toBe("removed");
    expect(await reason(add([mine.id, mine.id], mine.id))).toBe("duplicate");
    expect(await prisma.teamMember.count()).toBe(0);
    expect(await prisma.rosterCharacter.count()).toBe(0);
    expect(await audit("roster.add")).toHaveLength(0);
  });

  it("setRosterCharacters adds, removes and moves the main in one change", async () => {
    const [a, b, c] = [await char(p.member), await char(p.member), await char(p.member)];
    const pl = await add([a.id, b.id], a.id);
    await setRosterCharacters(directory, officer(), pl.id, { characterIds: [b.id, c.id], mainId: c.id });
    const live = await prisma.rosterCharacter.findMany({ where: { teamMemberId: pl.id, endedAt: null } });
    expect(live.map((r) => [r.characterId, r.isMain]).sort()).toEqual([[b.id, false], [c.id, true]].sort());
    // a's row is ended, not deleted: history keeps it.
    expect(await prisma.rosterCharacter.count({ where: { teamMemberId: pl.id, characterId: a.id, endedAt: { not: null } } })).toBe(1);
    const [row] = await audit("roster.characters");
    expect(JSON.stringify(row!.change)).toContain(c.id);
    await expectRostersValid();
  });

  it("setRosterCharacters with the same set and main is a no-op", async () => {
    const [a, b] = [await char(p.member), await char(p.member)];
    const pl = await add([a.id, b.id], a.id);
    await flush();
    events = [];
    await setRosterCharacters(directory, officer(), pl.id, { characterIds: [b.id, a.id], mainId: a.id });
    await flush();
    expect(await audit("roster.characters")).toHaveLength(0);
    expect(events).toEqual([]);
  });

  it("setRosterCharacters refuses a bad set and changes nothing", async () => {
    const [a, b] = [await char(p.member), await char(p.member)];
    const pl = await add([a.id], a.id);
    expect(await reason(setRosterCharacters(directory, officer(), pl.id, { characterIds: [b.id], mainId: a.id }))).toBe("main-missing");
    expect(await reason(setRosterCharacters(directory, officer(), pl.id, { characterIds: [], mainId: a.id }))).toBe("empty");
    const live = await prisma.rosterCharacter.findMany({ where: { teamMemberId: pl.id, endedAt: null } });
    expect(live.map((r) => r.characterId)).toEqual([a.id]);
  });

  it("hands off to E1: a rostered character can't be removed or change class; once its place ends, it can", async () => {
    const person = p.member;
    const self = as(person);
    const c = await createCharacter(directory, self, { personId: person.id, firstName: "Handoff", lastName: "Test", wowClass: "MAGE", main: "Frost" });
    await createCharacter(directory, self, { personId: person.id, firstName: "Spare", lastName: "Test", wowClass: "MAGE", main: "Fire" });
    const pl = await add([c.id], c.id, person);
    expect(await refusal(removeCharacter(directory, self, c.id))).toBeInstanceOf(CharacterOnRoster);
    expect(await refusal(editCharacter(directory, self, c.id, { wowClass: "PRIEST", main: "Holy", off: null }))).toBeInstanceOf(CharacterOnRoster);
    await endPlace(directory, officer(), pl.id);
    await editCharacter(directory, self, c.id, { wowClass: "PRIEST", main: "Holy", off: null });
    await removeCharacter(directory, self, c.id);
  });

  it("a character removed in a race with addToTeam never lands on a roster", async () => {
    for (let round = 0; round < 6; round++) {
      const self = as(p.member);
      const keep = await createCharacter(directory, self, { personId: p.member.id, firstName: "Keep", lastName: `Round${letters(round)}`, wowClass: "MAGE", main: "Frost" });
      const racing = await createCharacter(directory, self, { personId: p.member.id, firstName: "Race", lastName: `Round${letters(round)}`, wowClass: "MAGE", main: "Fire" });
      const t2 = await team(`Race ${letters(round)}`);
      const work = [
        addToTeam(directory, officer(), { teamId: t2.id, personId: p.member.id, type: "RAIDER", characterIds: [keep.id, racing.id], mainId: keep.id }),
        removeCharacter(directory, self, racing.id),
      ];
      const results = await Promise.allSettled(round % 2 ? work.reverse() : work);
      // Exactly one wins: either it's on the roster and wasn't removed, or it was removed and the add was refused.
      expect(results.filter((r) => r.status === "fulfilled"), `round ${round}`).toHaveLength(1);
      await expectRostersValid();
    }
  });
});

describe("Trials and review dates", () => {
  let t: Team;
  beforeEach(async () => {
    t = await team();
  });

  it("defaults a new Trial's review to 28 days from now", async () => {
    const before = Date.now();
    const pl = await place(t, p.member, "TRIAL");
    const at = pl.reviewBy!.getTime();
    expect(at).toBeGreaterThanOrEqual(before + 28 * DAY);
    expect(at).toBeLessThanOrEqual(Date.now() + 28 * DAY);
  });

  it("uses a given date, within the bounds", async () => {
    const reviewBy = new Date(Date.now() + 10 * DAY);
    const c = await char(p.member);
    const pl = await addToTeam(directory, officer(), { teamId: t.id, personId: p.member.id, type: "TRIAL", characterIds: [c.id], mainId: c.id, reviewBy });
    expect(pl.reviewBy!.getTime()).toBe(reviewBy.getTime());
  });

  it.each([["in the past", -DAY], ["now-ish (a second ago)", -1000], ["more than a year away", 367 * DAY]])("refuses a date %s", async (_, offset) => {
    const c = await char(p.member);
    const err = await refusal(addToTeam(directory, officer(), { teamId: t.id, personId: p.member.id, type: "TRIAL", characterIds: [c.id], mainId: c.id, reviewBy: new Date(Date.now() + offset) }));
    expect(err).toBeInstanceOf(InvalidReviewDate);
    expect(await prisma.teamMember.count()).toBe(0);
  });

  it("gives a Raider no review date", async () => {
    expect((await place(t, p.member, "RAIDER")).reviewBy).toBeNull();
  });

  it("clears the date when moving away from TRIAL, and gives a fresh 28 days moving back", async () => {
    const pl = await place(t, p.member, "TRIAL");
    await setReviewBy(directory, officer(), pl.id, new Date(Date.now() + 5 * DAY));
    const raider = await changeType(directory, officer(), pl.id, "RAIDER");
    expect(raider.reviewBy).toBeNull();
    expect(raider.id).toBe(pl.id); // updated in place
    const back = await changeType(directory, officer(), pl.id, "TRIAL");
    expect(back.reviewBy!.getTime()).toBeGreaterThan(Date.now() + 27 * DAY);
  });

  it("changeType to TRIAL uses a given date and checks it", async () => {
    const pl = await place(t, p.member, "RAIDER");
    expect(await refusal(changeType(directory, officer(), pl.id, "TRIAL", { reviewBy: new Date(Date.now() - DAY) }))).toBeInstanceOf(InvalidReviewDate);
    const at = new Date(Date.now() + 3 * DAY);
    expect((await changeType(directory, officer(), pl.id, "TRIAL", { reviewBy: at })).reviewBy!.getTime()).toBe(at.getTime());
  });

  it("audits a type change with before and after, and a same-type change is a no-op", async () => {
    const pl = await place(t, p.member, "TRIAL");
    await changeType(directory, officer(), pl.id, "TRIAL");
    expect(await audit("roster.type")).toHaveLength(0);
    // A Freelancer is someone with no place, never a type of one.
    expect(await refusal(changeType(directory, officer(), pl.id, "FREE_LANCER"))).toBeInstanceOf(InvalidPlaceType);
    await changeType(directory, officer(), pl.id, "RAIDER");
    const [row] = await audit("roster.type");
    expect(JSON.stringify(row!.change)).toContain("TRIAL");
    expect(JSON.stringify(row!.change)).toContain("RAIDER");
  });

  it("setReviewBy refuses a place that isn't a Trial, and checks bounds", async () => {
    const raider = await place(t, p.member, "RAIDER");
    expect(await refusal(setReviewBy(directory, officer(), raider.id, new Date(Date.now() + DAY)))).toBeInstanceOf(NotATrial);
    const trial = await place(t, p.member2, "TRIAL");
    expect(await refusal(setReviewBy(directory, officer(), trial.id, new Date(Date.now() - DAY)))).toBeInstanceOf(InvalidReviewDate);
    expect(await refusal(setReviewBy(directory, officer(), trial.id, new Date(Date.now() + 400 * DAY)))).toBeInstanceOf(InvalidReviewDate);
  });

  it("a review date given with any other type is refused, never silently dropped", async () => {
    const c = await char(p.member);
    const soon = new Date(Date.now() + DAY);
    const add = addToTeam(directory, officer(), { teamId: t.id, personId: p.member.id, type: "RAIDER", characterIds: [c.id], mainId: c.id, reviewBy: soon });
    expect(await refusal(add)).toBeInstanceOf(NotATrial);
    expect(await prisma.teamMember.count({ where: { teamId: t.id, personId: p.member.id } })).toBe(0);
    const trial = await place(t, p.member2, "TRIAL");
    expect(await refusal(changeType(directory, officer(), trial.id, "RAIDER", { reviewBy: soon }))).toBeInstanceOf(NotATrial);
    expect((await prisma.teamMember.findUniqueOrThrow({ where: { id: trial.id } })).type).toBe("TRIAL");
  });

  it("setReviewBy(null) on a Trial is allowed and audited", async () => {
    const trial = await place(t, p.member, "TRIAL");
    await setReviewBy(directory, officer(), trial.id, null);
    expect((await prisma.teamMember.findUniqueOrThrow({ where: { id: trial.id } })).reviewBy).toBeNull();
    expect(await audit("roster.reviewBy")).toHaveLength(1);
  });

  it("the database refuses a review date on a non-Trial (Rule team_member_review)", async () => {
    const raider = await place(t, p.member, "RAIDER");
    const err = await refusal(prisma.teamMember.update({ where: { id: raider.id }, data: { reviewBy: new Date(Date.now() + DAY) } }));
    expect(String(err)).toMatch(/team_member_review|23514|check/i);
  });
});

describe("ending places", () => {
  let t: Team;
  beforeEach(async () => {
    t = await team();
  });

  it("endPlace ends the place and its roster rows, with who and why, and keeps history", async () => {
    const pl = await place(t, p.member);
    await endPlace(directory, officer(), pl.id, { reason: "Benched for the season" });
    const row = await prisma.teamMember.findUniqueOrThrow({ where: { id: pl.id } });
    expect(row).toMatchObject({ endedById: p.officer.id, endReason: "REMOVED_FROM_TEAM" });
    expect(row.endedAt).not.toBeNull();
    expect(await prisma.rosterCharacter.count({ where: { teamMemberId: pl.id, endedAt: null } })).toBe(0);
    expect(await prisma.rosterCharacter.count({ where: { teamMemberId: pl.id } })).toBe(1);
    const [entry] = await audit("roster.end");
    expect(JSON.stringify(entry)).not.toContain("Benched");
    const texts = await prisma.auditText.findMany({ where: { auditLogId: entry!.id } });
    expect(texts).toEqual([expect.objectContaining({ kind: "reason", text: "Benched for the season" })]);
    await expectRostersValid();
  });

  it("ending twice is a no-op, and an ended place refuses every change", async () => {
    const pl = await place(t, p.member, "TRIAL");
    await endPlace(directory, officer(), pl.id);
    await endPlace(directory, officer(), pl.id);
    expect(await audit("roster.end")).toHaveLength(1);
    const c = await char(p.member);
    for (const work of [
      () => changeType(directory, officer(), pl.id, "RAIDER"),
      () => setReviewBy(directory, officer(), pl.id, null),
      () => setRosterCharacters(directory, officer(), pl.id, { characterIds: [c.id], mainId: c.id }),
    ]) {
      expect(await refusal(work())).toBeInstanceOf(PlaceEnded);
    }
  });

  it("removeTeam ends every active place with TEAM_REMOVED, names everyone in one audit row, and hides the team", async () => {
    const a = await place(t, p.member);
    const b = await place(t, p.member2, "TRIAL");
    const old = await place(t, p.officer2);
    await endPlace(directory, officer(), old.id);
    expect(await previewRemoveTeam(directory, officer(), t.id)).toEqual({ places: 2 });
    await removeTeam(directory, officer(), t.id);
    for (const id of [a.id, b.id]) {
      expect(await prisma.teamMember.findUniqueOrThrow({ where: { id } })).toMatchObject({ endReason: "TEAM_REMOVED" });
    }
    expect((await prisma.teamMember.findUniqueOrThrow({ where: { id: old.id } })).endReason).toBe("REMOVED_FROM_TEAM");
    const rows = await audit("team.remove");
    expect(rows).toHaveLength(1);
    expect([...rows[0]!.subjectIds].sort()).toEqual([p.member.id, p.member2.id].sort());
    expect(await listTeams(directory, officer(), guild.id)).toEqual([]);
    expect(await refusal(getRoster(directory, officer(), t.id))).toBeInstanceOf(TeamRemoved);
    await removeTeam(directory, officer(), t.id);
    expect(await audit("team.remove")).toHaveLength(1);
    await expectRostersValid();
  });

  it("a removed team refuses every change to it and its places", async () => {
    const pl = await place(t, p.member);
    await removeTeam(directory, officer(), t.id);
    for (const work of [
      () => renameTeam(directory, officer(), t.id, "Again"),
      () => place(t, p.member2),
      () => changeType(directory, officer(), pl.id, "TRIAL"),
      () => previewRemoveTeam(directory, officer(), t.id),
    ]) {
      const err = await refusal(work());
      expect(err instanceof TeamRemoved || err instanceof PlaceEnded, String(err)).toBe(true);
    }
  });
});

describe("restoreTeam", () => {
  let t: Team;
  beforeEach(async () => {
    t = await team();
  });

  it("brings back the team, the places it ended and their roster rows", async () => {
    const [a, b] = [await char(p.member), await char(p.member)];
    const pl = await place(t, p.member, "RAIDER", [a, b]);
    await place(t, p.member2, "TRIAL");
    await removeTeam(directory, officer(), t.id);
    const result = await restoreTeam(directory, officer(), t.id);
    expect(result).toMatchObject({ restored: 2, skipped: 0 });
    expect((await prisma.team.findUniqueOrThrow({ where: { id: t.id } })).removedAt).toBeNull();
    expect(await prisma.teamMember.findUniqueOrThrow({ where: { id: pl.id } })).toMatchObject({ endedAt: null, endReason: null });
    expect(await prisma.rosterCharacter.count({ where: { teamMemberId: pl.id, endedAt: null } })).toBe(2);
    const [row] = await audit("team.restore");
    expect([...row!.subjectIds].sort()).toEqual([p.member.id, p.member2.id].sort());
    await expectRostersValid();
  });

  it("doesn't bring back a place ended before the team was removed", async () => {
    const pl = await place(t, p.member);
    await endPlace(directory, officer(), pl.id);
    await removeTeam(directory, officer(), t.id);
    expect(await restoreTeam(directory, officer(), t.id)).toMatchObject({ restored: 0, skipped: 0 });
    expect((await prisma.teamMember.findUniqueOrThrow({ where: { id: pl.id } })).endReason).toBe("REMOVED_FROM_TEAM");
  });

  it("skips someone no longer APPROVED, and leaves out a character removed since", async () => {
    const keep = await createCharacter(directory, as(p.member), { personId: p.member.id, firstName: "Keep", lastName: "Main", wowClass: "MAGE", main: "Frost" });
    const goes = await createCharacter(directory, as(p.member), { personId: p.member.id, firstName: "Goes", lastName: "Away", wowClass: "MAGE", main: "Fire" });
    const pl = await place(t, p.member, "RAIDER", [keep, goes]);
    await place(t, p.member2);
    await removeTeam(directory, officer(), t.id);
    await removeCharacter(directory, as(p.member), goes.id);
    await removeFromGuild(directory, officer(), { guildId: guild.id, personId: p.member2.id });
    expect(await restoreTeam(directory, officer(), t.id)).toMatchObject({ restored: 1, skipped: 1 });
    const live = await prisma.rosterCharacter.findMany({ where: { teamMemberId: pl.id, endedAt: null } });
    expect(live.map((r) => r.characterId)).toEqual([keep.id]);
    await expectRostersValid();
  });

  it("is refused while a live team has the name", async () => {
    await removeTeam(directory, officer(), t.id);
    await team("MAIN RAID");
    expect(await refusal(restoreTeam(directory, officer(), t.id))).toBeInstanceOf(TeamNameTaken);
    expect((await prisma.team.findUniqueOrThrow({ where: { id: t.id } })).removedAt).not.toBeNull();
  });
});

describe("removing someone from the guild", () => {
  it("archives them with removedById, ends their places with REMOVED_FROM_GUILD, keeps their claims, and keeps decidedById", async () => {
    const t = await team();
    const t2 = await team("Second");
    const other = await team("Other guild", guildB);
    const c = await createCharacter(directory, as(p.member), { personId: p.member.id, firstName: "Removed", lastName: "Person", wowClass: "MAGE", main: "Frost" });
    await prisma.$transaction((tx) => claimNamesInGuild(tx, p.member.id, guild.id));
    await prisma.guildMember.update({ where: { guildId_personId: { guildId: guild.id, personId: p.member.id } }, data: { decidedById: p.leader.id } });
    await makeGuildMember(guildB, p.member);
    directory.join(OTHER, p.member.discordId);
    await place(t, p.member, "RAIDER", [c]);
    await place(t2, p.member, "TRIAL", [await char(p.member), c]);
    await addToTeam(directory, as(p.officerB), { teamId: other.id, personId: p.member.id, type: "RAIDER", characterIds: [c.id], mainId: c.id });
    await prisma.$transaction((tx) => claimNamesInGuild(tx, p.member.id, guildB.id));
    await prisma.$transaction((tx) => claimNamesInGuild(tx, p.member.id, guild.id));

    await removeFromGuild(directory, officer(), { guildId: guild.id, personId: p.member.id, reason: "Inactive" });
    const row = await prisma.guildMember.findUniqueOrThrow({ where: { guildId_personId: { guildId: guild.id, personId: p.member.id } } });
    expect(row).toMatchObject({ status: "ARCHIVED", removedById: p.officer.id, decidedById: p.leader.id });
    expect(row.leftAt).not.toBeNull();
    const places = await prisma.teamMember.findMany({ where: { personId: p.member.id }, include: { team: true } });
    for (const pl of places.filter((x) => x.team.guildId === guild.id)) expect(pl).toMatchObject({ endReason: "REMOVED_FROM_GUILD", endedById: p.officer.id });
    expect(places.find((x) => x.teamId === other.id)!.endedAt).toBeNull(); // the other guild is untouched
    await expectClaimsMatchMemberships();
    await expectRostersValid();
    const [entry] = await audit("member.remove");
    expect(entry).toMatchObject({ guildId: guild.id, subjectIds: [p.member.id] });
    expect(JSON.stringify(entry)).not.toContain("Inactive");
  });

  it("keeps an archived member's claims, and a rejoin keeps them", async () => {
    await createCharacter(directory, as(p.member), { personId: p.member.id, firstName: "Rejoin", lastName: "Test", wowClass: "MAGE", main: "Frost" });
    await prisma.$transaction((tx) => claimNamesInGuild(tx, p.member.id, guild.id));
    await removeFromGuild(directory, officer(), { guildId: guild.id, personId: p.member.id });
    await expectClaimsMatchMemberships();
    expect(await prisma.characterNameClaim.count({ where: { guildId: guild.id, character: { personId: p.member.id } } })).toBeGreaterThan(0);
    await prisma.$transaction(async (tx) => {
      await tx.guildMember.update({ where: { guildId_personId: { guildId: guild.id, personId: p.member.id } }, data: { status: "PENDING", leftAt: null } });
      await claimNamesInGuild(tx, p.member.id, guild.id);
    });
    await expectClaimsMatchMemberships();
  });

  it("never touches Discord roles", async () => {
    const before = JSON.stringify(directory.roles(SERVER, p.member.discordId));
    await removeFromGuild(directory, officer(), { guildId: guild.id, personId: p.member.id });
    expect(JSON.stringify(directory.roles(SERVER, p.member.discordId))).toBe(before);
  });

  describe("who can remove whom", () => {
    const remove = (by: keyof typeof p, who: keyof typeof p) => removeFromGuild(directory, as(p[by]), { guildId: guild.id, personId: p[who].id });
    const why = async (by: keyof typeof p, who: keyof typeof p) => {
      const err = await refusal(remove(by, who));
      if (err instanceof CannotRemove) return err.reason;
      if (err instanceof AccessDenied) return "access";
      throw err;
    };

    it.each([
      ["officer", "member"],
      ["officer", "pending"],
      ["officer", "goneFromDiscord"],
      ["leader", "member"],
      ["leader", "pending"],
      ["leader", "goneFromDiscord"],
    ] as const)("%s may remove %s", async (by, who) => {
      await remove(by, who);
      // An approved member is archived; a waiting request just ends.
      expect((await prisma.guildMember.findUniqueOrThrow({ where: { guildId_personId: { guildId: guild.id, personId: p[who].id } } })).status).toBe(who === "pending" ? "LEFT" : "ARCHIVED");
    });

    it.each([
      ["officer", "officer", "self"],
      ["leader", "leader", "self"],
      ["officer", "declined", "not-member"],
      ["officer", "left", "not-member"],
      ["officer", "visitor", "not-member"],
      ["officer", "officerB", "not-member"],
      ["officer", "officer2", "holds-role"],
      ["officer", "leader", "holds-role"],
      ["leader", "officer", "holds-role"],
    ] as const)("%s may not remove %s (%s)", async (by, who, reason) => {
      expect(await why(by, who)).toBe(reason);
    });

    it("refuses removing the server owner, even with a row and no role", async () => {
      await makeGuildMember(guild, p.owner);
      // The owner isn't an officer here, so a leader asks.
      expect(await why("leader", "owner")).toBe("owner");
    });

    it("refuses a guild leader removing another guild leader (holds-role)", async () => {
      directory.join(SERVER, p.officer2.discordId, [ROLE.leader]);
      expect(await why("leader", "officer2")).toBe("holds-role");
    });

    it("refuses someone who holds a mapped role but has no row (not-member comes first)", async () => {
      const noRow = await makePerson({ discordId: "900000000000000099" });
      directory.join(SERVER, noRow.discordId, [ROLE.officer]);
      const err = await refusal(removeFromGuild(directory, as(p.leader), { guildId: guild.id, personId: noRow.id }));
      expect((err as CannotRemove).reason).toBe("not-member");
    });

    it.each(["member", "pending", "visitor", "owner"] as const)("refuses a %s doing it at all (access)", async (by) => {
      expect(await why(by, "member2")).toBe("access");
    });

    it("refuses the agent, even for an officer (AGENT_REFUSED)", async () => {
      const err = await refusal(removeFromGuild(directory, { kind: "agent", officer: p.officer }, { guildId: guild.id, personId: p.member.id }));
      expect(err).toBeInstanceOf(AccessDenied);
      expect((err as AccessDenied).rule).toBe("agent-refused");
    });

    it("refuses an officer of another guild", async () => {
      expect(await why("officerB", "member")).toBe("access");
    });

    it("refuses while the cache is cold", async () => {
      directory.setReady(SERVER, false);
      expect(await why("officer", "member")).toBe("access");
    });

    it("refuses a guildId or personId that isn't a UUID, never crashing", async () => {
      for (const input of [{ guildId: "nope", personId: p.member.id }, { guildId: guild.id, personId: "nope" }]) {
        const err = await refusal(removeFromGuild(directory, officer(), input));
        expect(err instanceof AccessDenied || err instanceof CannotRemove, String(err)).toBe(true);
      }
    });
  });
});

describe("one lock per person: races", () => {
  it.each(["add first", "remove first"])("addToTeam racing removeFromGuild never leaves a place for a LEFT person (%s)", async (order) => {
    for (let round = 0; round < 6; round++) {
      const person = await makePerson({ discordId: `9100000000000000${String(round + 10)}` });
      directory.join(SERVER, person.discordId);
      await makeGuildMember(guild, person);
      const c = await char(person);
      const t = await team(`Race ${letters(round)} ${order}`);
      const add = addToTeam(directory, officer(), { teamId: t.id, personId: person.id, type: "RAIDER", characterIds: [c.id], mainId: c.id });
      const remove = removeFromGuild(directory, as(p.leader), { guildId: guild.id, personId: person.id });
      await Promise.allSettled(order === "add first" ? [add, remove] : [remove, add]);
      await expectRostersValid();
    }
  });

  it("removeTeam racing an add to that team leaves no active place on a removed team", async () => {
    for (let round = 0; round < 6; round++) {
      const t = await team(`Doomed ${letters(round)}`);
      await place(t, p.member);
      const c = await char(p.member2);
      await Promise.allSettled([
        removeTeam(directory, officer(), t.id),
        addToTeam(directory, officer(), { teamId: t.id, personId: p.member2.id, type: "RAIDER", characterIds: [c.id], mainId: c.id }),
      ]);
      await expectRostersValid();
    }
  });

  it("two removeTeams sharing members don't deadlock", async () => {
    for (let round = 0; round < 4; round++) {
      const [a, b] = [await team(`Left ${letters(round)}`), await team(`Right ${letters(round)}`)];
      for (const t of [a, b]) {
        await place(t, p.member, "TRIAL");
        await place(t, p.member2, "TRIAL");
      }
      const results = await Promise.allSettled([removeTeam(directory, officer(), a.id), removeTeam(directory, as(p.leader), b.id)]);
      expect(results.map((r) => r.status), `round ${round}`).toEqual(["fulfilled", "fulfilled"]);
    }
    await expectRostersValid();
  });

  it("setRosterCharacters racing endPlace leaves no active rows on an ended place", async () => {
    const t = await team();
    for (let round = 0; round < 6; round++) {
      const [a, b] = [await char(p.member), await char(p.member)];
      const pl = await place(t, p.member, "RAIDER", [a]);
      await Promise.allSettled([
        setRosterCharacters(directory, officer(), pl.id, { characterIds: [a.id, b.id], mainId: b.id }),
        endPlace(directory, as(p.leader), pl.id),
      ]);
      await expectRostersValid();
      await endPlace(directory, officer(), pl.id);
    }
  });
});

describe("reads", () => {
  it("listTeams gives live teams with counts by type", async () => {
    const t = await team("Main Raid");
    await team("Gone").then((g) => removeTeam(directory, officer(), g.id));
    await place(t, p.member, "RAIDER");
    await place(t, p.member2, "TRIAL");
    const ended = await place(t, p.leader, "RAIDER");
    await endPlace(directory, officer(), ended.id);
    // E6.1: officers only until E10.
    await expect(listTeams(directory, as(p.member), guild.id)).rejects.toThrow(AccessDenied);
    // Everyone else approved has no team, so they are the Freelancers, whoever ended a place included.
    const freelancers = (await prisma.guildMember.count({ where: { guildId: guild.id, status: "APPROVED" } })) - 2;
    expect(await listTeams(directory, officer(), guild.id)).toEqual([{ id: t.id, name: "Main Raid", counts: { raiders: 1, trials: 1, freelancers } }]);
  });

  it("getRoster gives active places only, without Discord ids, join notes or officer notes, and reviewBy only to officers", async () => {
    const t = await team();
    await prisma.guildMember.update({ where: { guildId_personId: { guildId: guild.id, personId: p.member2.id } }, data: { joinNote: "secret join note" } });
    const c = await char(p.member2);
    await prisma.guildCharacterNote.create({ data: { guildId: guild.id, characterId: c.id, officerNote: "secret officer note" } });
    await place(t, p.member2, "TRIAL", [c]);
    const ended = await place(t, p.member);
    await endPlace(directory, officer(), ended.id);

    const everyone = await getRoster(directory, officer(), t.id);
    // Taken off the team, they are listed with the Freelancers.
    expect(everyone.find((e) => e.personId === p.member.id)).toMatchObject({ type: "FREE_LANCER", teamMemberId: null });
    const forOfficer = everyone.filter((e) => e.type !== "FREE_LANCER");
    expect(forOfficer).toHaveLength(1);
    expect(forOfficer[0]).toMatchObject({ personId: p.member2.id, type: "TRIAL" });
    expect(forOfficer[0]!.characters).toEqual([expect.objectContaining({ id: c.id, isMain: true, class: c.class })]);
    expect((forOfficer[0] as { reviewBy?: Date }).reviewBy).toBeInstanceOf(Date);

    // E6.1: a member is refused outright until E10, so nothing reaches them.
    await expect(getRoster(directory, as(p.member2), t.id)).rejects.toThrow(AccessDenied);
    for (const view of [everyone]) {
      const text = JSON.stringify(view);
      for (const leak of [p.member2.discordId, "secret join note", "secret officer note", p.member.discordId]) expect(text).not.toContain(leak);
    }
  });

  it.each(["pending", "visitor", "officerB"] as const)("refuses the views to a %s", async (who) => {
    const t = await team();
    expect(await refusal(getRoster(directory, as(p[who]), t.id))).toBeInstanceOf(AccessDenied);
    expect(await refusal(listTeams(directory, as(p[who]), guild.id))).toBeInstanceOf(AccessDenied);
  });
});

describe("access and ids", () => {
  it.each(["member", "pending", "visitor", "owner"] as const)("refuses every change to a %s", async (who) => {
    const t = await team();
    const pl = await place(t, p.member2);
    const actor = as(p[who]);
    for (const work of [
      () => createTeam(directory, actor, { guildId: guild.id, name: "Nope" }),
      () => renameTeam(directory, actor, t.id, "Nope"),
      () => removeTeam(directory, actor, t.id),
      () => restoreTeam(directory, actor, t.id),
      () => previewRemoveTeam(directory, actor, t.id),
      () => changeType(directory, actor, pl.id, "TRIAL"),
      () => endPlace(directory, actor, pl.id),
    ]) {
      expect(await refusal(work())).toBeInstanceOf(AccessDenied);
    }
  });

  it("refuses an officer of guild B on guild A's team, place and person (the guild comes from the records)", async () => {
    const t = await team();
    const pl = await place(t, p.member);
    const b = as(p.officerB);
    const c = await char(p.member2);
    for (const work of [
      () => renameTeam(directory, b, t.id, "Hijack"),
      () => changeType(directory, b, pl.id, "TRIAL"),
      () => endPlace(directory, b, pl.id),
      () => addToTeam(directory, b, { teamId: t.id, personId: p.member2.id, type: "RAIDER", characterIds: [c.id], mainId: c.id }),
    ]) {
      expect(await refusal(work())).toBeInstanceOf(AccessDenied);
    }
  });

  it("refuses team.remove to the agent, and lets it create and rename", async () => {
    const agent: Actor = { kind: "agent", officer: p.officer };
    const t = await createTeam(directory, agent, { guildId: guild.id, name: "By agent" });
    await renameTeam(directory, agent, t.id, "Still agent");
    for (const work of [() => removeTeam(directory, agent, t.id), () => previewRemoveTeam(directory, agent, t.id)]) {
      const err = await refusal(work());
      expect((err as AccessDenied).rule).toBe("agent-refused");
    }
  });

  it("treats ids that aren't UUIDs as missing records: a refusal, never a crash", async () => {
    for (const work of [
      () => renameTeam(directory, officer(), "nope", "X Team"),
      () => removeTeam(directory, officer(), "' OR 1=1"),
      () => changeType(directory, officer(), "nope", "RAIDER"),
      () => endPlace(directory, officer(), ""),
      () => getRoster(directory, officer(), "nope"),
      () => listTeams(directory, officer(), "nope"),
      () => createTeam(directory, officer(), { guildId: "nope", name: "X Team" }),
    ]) {
      const err = await refusal(work());
      expect(err, String(err)).toBeInstanceOf(AccessDenied);
    }
  });

  it("refuses changes while the server's cache is cold", async () => {
    const t = await team();
    directory.setReady(SERVER, false);
    expect(await refusal(renameTeam(directory, officer(), t.id, "Cold"))).toBeInstanceOf(AccessDenied);
    expect(await refusal(createTeam(directory, officer(), { guildId: guild.id, name: "Cold" }))).toBeInstanceOf(AccessDenied);
  });
});

describe("no-ops write nothing and announce nothing", () => {
  it("covers every no-op", async () => {
    const t = await team();
    const pl = await place(t, p.member, "RAIDER");
    const c = (await prisma.rosterCharacter.findFirstOrThrow({ where: { teamMemberId: pl.id } })).characterId;
    const gone = await team("Gone");
    await removeTeam(directory, officer(), gone.id);
    const ended = await place(t, p.member2);
    await endPlace(directory, officer(), ended.id);
    await flush();
    const before = (await audit()).length;
    events = [];
    await changeType(directory, officer(), pl.id, "RAIDER");
    await setRosterCharacters(directory, officer(), pl.id, { characterIds: [c], mainId: c });
    await renameTeam(directory, officer(), t.id, "Main Raid");
    await endPlace(directory, officer(), ended.id);
    await removeTeam(directory, officer(), gone.id);
    await flush();
    expect((await audit()).length).toBe(before);
    expect(events).toEqual([]);
  });

  it("announces a real change after commit, with the guild", async () => {
    const t = await team();
    await flush();
    expect(events).toContainEqual(expect.objectContaining({ kind: "record", action: "team.create", guildId: guild.id }));
    events = [];
    await refusal(renameTeam(directory, as(p.member), t.id, "Refused"));
    await flush();
    expect(events).toEqual([]);
  });
});
