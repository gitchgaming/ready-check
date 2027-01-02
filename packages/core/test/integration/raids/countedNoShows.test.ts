// Which no-shows on a sign-up count for attendance (owner, 2027-01-01: "No
// shows for optional raids are still important"): signed up, put in the
// lineup (a published spot, not a sub, in a raid that ran) and never came.
// The attendance card, the sign-up card and the lineup's Last 4 weeks all read
// core's countedNoShows.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setFeatures } from "@ready-check/core/features.js";
import { prisma } from "@ready-check/core/db.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { addRaid, addWeeklyNight, addWeeklyRaid } from "@ready-check/core/raidNights.js";
import { setBroughtIn, setSignUp, setSignUpFor } from "@ready-check/core/callOuts.js";
import { attendanceCard, setNightMark, signUpCard } from "@ready-check/core/nightMarks.js";
import { countedSignUpNoShows } from "@ready-check/core/countedNoShows.js";
import { lineupSheet, saveLineup, SUB_GROUP, undoLock } from "@ready-check/core/lineups.js";
import type { Guild, GuildMember, Person, RaidNight, Team, TeamMember } from "@ready-check/core/generated/prisma/client.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeTeamMember, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const SERVER = "111111111111111111";
const NOW = new Date("2027-01-04T15:00:00Z"); // Monday; the lockout turns on Tuesday
let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let officer: Person;
let rae: Person;
let raePlace: TeamMember;
let raeMember: GuildMember;
let finn: Person;
let finnMember: GuildMember;
let wed: RaidNight; // Mandatory
let thu: RaidNight; // Optional
let nextWed: RaidNight;
const as = (person: Person): Actor => ({ kind: "person", person });
const start = (night: RaidNight) => vi.setSystemTime(new Date(night.startsAt.getTime() + 3600_000));
const raidOf = async (night: RaidNight) => (await prisma.raid.findFirstOrThrow({ where: { raidNightId: night.id } })).id;
/** Puts someone in a night's lineup: published unless said, group 1 unless a sub. */
const place = async (night: RaidNight, person: Person, opts: { group?: number; published?: boolean; slot?: number } = {}) =>
  prisma.lineupSpot.create({
    data: { guildId: guild.id, teamId: team.id, raidNightId: night.id, raidId: await raidOf(night), personId: person.id, group: opts.group ?? 1, slot: opts.slot ?? 1, spec: "MAIN", published: opts.published ?? true },
  });
const noShow = (night: RaidNight, who: { memberId: string } | { teamMemberId: string }) => setNightMark(directory, as(officer), { raidNightId: night.id, ...who, mark: "NO_SHOW" });
/** Publishes a night's lineup through the sheet, as an officer does: these people in group 1. */
const publish = async (night: RaidNight, members: GuildMember[]) => {
  const sheet = await lineupSheet(directory, as(officer), { raidNightId: night.id });
  const order = sheet.raids.map((r) => r.id);
  return saveLineup(directory, as(officer), {
    raidNightId: night.id,
    version: sheet.version,
    order,
    spots: members.map((m, i) => ({ raidId: order[0]!, group: 1, slot: i + 1, key: m.id, spec: "MAIN" })),
    publishRaids: order,
  });
};
const raeUp = (night: RaidNight) => setSignUpFor(directory, as(officer), { raidNightId: night.id, teamMemberId: raePlace.id, on: true });

beforeEach(async () => {
  setFeatures();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  officer = await makePerson({ discordId: "920000000000000010", displayName: "officer" });
  rae = await makePerson({ discordId: "920000000000000011", displayName: "rae" });
  finn = await makePerson({ discordId: "920000000000000012", displayName: "finn" });
  guild = await makeGuild({ serverId: SERVER });
  await makeGuildRole(guild, officer, { roleId: "502", level: "OFFICER" });
  team = await makeForeverTeam(guild);
  raeMember = await makeGuildMember(guild, rae);
  finnMember = await makeGuildMember(guild, finn);
  raePlace = await makeTeamMember(team, rae, rae, { addedAt: new Date("2026-12-01T00:00:00Z") });
  await makeCharacter(finn, { firstName: "Finn", lastName: "Drift", class: "WARRIOR" });
  await makeCharacter(rae, { firstName: "Rae", lastName: "Stone", class: "WARRIOR" });
  directory = new FakeDirectory().join(SERVER, officer.discordId, ["502"]).join(SERVER, rae.discordId).join(SERVER, finn.discordId);
  const weekly = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 3, hour: 19, minute: 0, lengthMinutes: 180 });
  await addWeeklyRaid(directory, as(officer), { teamNightId: weekly.id, instance: "ONY", size: 40 });
  [wed, nextWed] = await prisma.raidNight.findMany({ where: { teamNightId: weekly.id }, orderBy: { startsAt: "asc" }, take: 2 }) as [RaidNight, RaidNight];
  thu = (await addRaid(directory, as(officer), { teamId: team.id, kind: "OFF_NIGHT", date: "2027-01-07", hour: 20, minute: 0, instance: "BARROW" })).night;
});
afterEach(() => {
  vi.useRealTimers();
  setFeatures();
});

// The owner, 2027-01-02: Excused on a sign-up, for someone in the published lineup only.
describe("Excused on a sign-up", () => {
  const excuse = (night: RaidNight, who: { memberId: string } | { teamMemberId: string }) => setNightMark(directory, as(officer), { raidNightId: night.id, ...who, mark: "EXCUSED" });
  const code = (p: Promise<unknown>) => p.then(() => "passed", (e: { code?: string }) => e.code ?? "error");

  it("is only for someone in the published lineup, isn't counted, and leaves the night off the attendance card", async () => {
    await raeUp(thu);
    await setSignUp(directory, as(finn), { raidNightId: thu.id, on: true });
    await place(thu, rae);
    await place(thu, finn, { group: SUB_GROUP, slot: 2 });
    start(thu);
    expect(await code(excuse(thu, { memberId: finnMember.id }))).toBe("not_in_lineup");
    expect(await code(excuse(thu, { teamMemberId: raePlace.id }))).toBe("passed");
    expect((await attendanceCard(raePlace.id))!.nights.map((n) => n.kind)).toEqual(["MANDATORY"]);
    expect(await signUpCard(guild, rae.id)).toMatchObject({ signedUp: 1, noShows: 0, nights: [{ state: "EXCUSED", counted: false }] });
    expect(await countedSignUpNoShows({ guildId: guild.id, personIds: [rae.id] })).toEqual([]);
  });

  it("is open to a Freelancer in the lineup who was brought in on a Mandatory night", async () => {
    await setSignUp(directory, as(finn), { raidNightId: wed.id, on: true });
    await setBroughtIn(directory, as(officer), { raidNightId: wed.id, memberId: finnMember.id, in: true });
    await place(wed, finn);
    start(wed);
    expect(await code(excuse(wed, { memberId: finnMember.id }))).toBe("passed");
  });
});

describe("a no-show on an Optional night", () => {
  it("counts on the attendance card when they were in the lineup, and lowers Showed up", async () => {
    await raeUp(thu);
    await place(thu, rae);
    start(thu);
    await noShow(thu, { teamMemberId: raePlace.id });
    const card = (await attendanceCard(raePlace.id))!;
    expect(card.nights.map((n) => [n.kind, n.state])).toEqual([
      ["MANDATORY", "THERE"],
      ["OFF_NIGHT", "NO_SHOW"],
    ]);
    expect(card).toMatchObject({ there: 1, noShows: 1, showedUp: 50, since: { nights: 2, showedUp: 50 } });
    expect(await signUpCard(guild, rae.id)).toMatchObject({ signedUp: 1, noShows: 1, nights: [{ state: "NO_SHOW", counted: true }] });
  });

  it("doesn't count when they weren't in the lineup, were only a sub, or the lineup was never published", async () => {
    await raeUp(thu);
    await setSignUp(directory, as(finn), { raidNightId: thu.id, on: true });
    await place(thu, rae, { group: SUB_GROUP });
    await place(thu, finn, { published: false });
    start(thu);
    await noShow(thu, { teamMemberId: raePlace.id });
    await noShow(thu, { memberId: finnMember.id });
    expect((await attendanceCard(raePlace.id))!).toMatchObject({ noShows: 0, there: 1, showedUp: 100 });
    for (const p of [rae, finn]) expect(await signUpCard(guild, p.id)).toMatchObject({ signedUp: 1, noShows: 0, nights: [{ state: "NO_SHOW", counted: false }] });
    expect(await countedSignUpNoShows({ guildId: guild.id, personIds: [rae.id, finn.id] })).toEqual([]);
  });

  it("never counts coming to one, or not signing up: Optional nights show only as a counted no-show", async () => {
    await raeUp(thu);
    await place(thu, rae);
    start(thu);
    expect((await attendanceCard(raePlace.id))!.nights.map((n) => n.kind)).toEqual(["MANDATORY"]);
    expect(await countedSignUpNoShows({ teamId: team.id, personIds: [rae.id] })).toEqual([]);
  });

  it("counts for a Freelancer in the lineup, on an Optional night and brought in on a Mandatory one", async () => {
    await setSignUp(directory, as(finn), { raidNightId: wed.id, on: true });
    await setSignUp(directory, as(finn), { raidNightId: thu.id, on: true });
    await place(wed, finn);
    await place(thu, finn);
    start(wed);
    await setBroughtIn(directory, as(officer), { raidNightId: wed.id, memberId: finnMember.id, in: true });
    await noShow(wed, { memberId: finnMember.id });
    start(thu);
    await noShow(thu, { memberId: finnMember.id });
    expect(await signUpCard(guild, finn.id)).toMatchObject({ signedUp: 2, noShows: 2, nights: [{ counted: true }, { counted: true }] });
    expect((await countedSignUpNoShows({ teamId: team.id, personIds: [finn.id] })).map((n) => n.kind)).toEqual(["MANDATORY", "OFF_NIGHT"]);
  });

  it("shows on the lineup's Last 4 weeks, with place marks, and never a sign-up no-show from outside the lineup", async () => {
    await raeUp(thu);
    await setSignUp(directory, as(finn), { raidNightId: thu.id, on: true });
    await place(thu, rae);
    start(thu);
    await noShow(thu, { teamMemberId: raePlace.id });
    await noShow(thu, { memberId: finnMember.id });
    await setSignUp(directory, as(finn), { raidNightId: nextWed.id, on: true }).catch(() => undefined);
    const sheet = await lineupSheet(directory, as(officer), { raidNightId: nextWed.id });
    const att = (m: GuildMember) => sheet.people.find((p) => p.key === m.id)?.attendance;
    expect(att(raeMember)).toMatchObject({ noShows: 1, noShowLast: thu.startsAt, held: 1 });
    // Finn wasn't in the lineup, so his mark doesn't count.
    if (att(finnMember)) expect(att(finnMember)).toMatchObject({ noShows: 0 });
  });

  it("goes by the lineup as it stood at the start: swapping a no-show out after it keeps theirs counting, in either order", async () => {
    await raeUp(thu);
    await setSignUp(directory, as(finn), { raidNightId: thu.id, on: true });
    await publish(thu, [raeMember]);
    start(thu);
    await noShow(thu, { teamMemberId: raePlace.id });
    await publish(thu, [finnMember]);
    const counted = async () => (await countedSignUpNoShows({ teamId: team.id, personIds: [rae.id, finn.id] })).map((n) => n.personId);
    expect(await counted()).toEqual([rae.id]);
    // A second publish later on never moves it either.
    await publish(thu, [finnMember, raeMember]);
    await publish(thu, [finnMember]);
    expect(await counted()).toEqual([rae.id]);
    // Marked after the swap: still theirs, and Finn, who came in later, isn't counted for a mark.
    await noShow(thu, { memberId: finnMember.id });
    expect(await counted()).toEqual([rae.id]);
    expect((await attendanceCard(raePlace.id))!).toMatchObject({ noShows: 1 });
  });

  it("keeps the lineup as it stood at the start through a lock's Undo just after it", async () => {
    await raeUp(thu);
    await setSignUp(directory, as(finn), { raidNightId: thu.id, on: true });
    // Locked in (so published) a minute before the start, with Rae in it.
    vi.setSystemTime(new Date(thu.startsAt.getTime() - 60_000));
    const sheet = await lineupSheet(directory, as(officer), { raidNightId: thu.id });
    const raidId = sheet.raids[0]!.id;
    const locked = await saveLineup(directory, as(officer), { raidNightId: thu.id, version: sheet.version, order: [raidId], spots: [{ raidId, group: 1, slot: 1, key: raeMember.id, spec: "MAIN" }], finalOn: [raidId] });
    // Undone a minute after it: raiders see nothing again, but the start had Rae.
    vi.setSystemTime(new Date(thu.startsAt.getTime() + 60_000));
    await undoLock(directory, as(officer), { raidNightId: thu.id, raidId, version: locked.version });
    expect(await prisma.nightLineup.findUniqueOrThrow({ where: { raidNightId: thu.id } })).toMatchObject({ startSpots: [{ raidId, personId: rae.id }] });
    await publish(thu, [finnMember]);
    await noShow(thu, { teamMemberId: raePlace.id });
    await noShow(thu, { memberId: finnMember.id });
    expect((await countedSignUpNoShows({ teamId: team.id, personIds: [rae.id, finn.id] })).map((n) => n.personId)).toEqual([rae.id]);
  });

  it("counts nobody from a lineup first published after the night started", async () => {
    await raeUp(thu);
    start(thu);
    await publish(thu, [raeMember]);
    await noShow(thu, { teamMemberId: raePlace.id });
    expect(await countedSignUpNoShows({ teamId: team.id, personIds: [rae.id] })).toEqual([]);
    expect(await prisma.nightLineup.findUniqueOrThrow({ where: { raidNightId: thu.id } })).toMatchObject({ startSpots: [] });
  });
});
