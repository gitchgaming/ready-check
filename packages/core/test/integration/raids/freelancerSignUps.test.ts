// Freelancers (anyone approved with no Raider or Trial place) signing up for
// nights, the bench of a Mandatory night, Bring in, and no-shows on sign-ups.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setFeatures } from "@ready-check/core/features.js";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { addRaid, addWeeklyNight, addWeeklyRaid, cancelNight, moveNight } from "@ready-check/core/raidNights.js";
import { answerNight, attendanceRefusal, myAttendance, setAttendance, setAttendanceFor, setBroughtIn, setSignUp, setSignUpFor } from "@ready-check/core/callOuts.js";
import { attendanceCard, MarkRefused, setNightMark, signUpCard } from "@ready-check/core/nightMarks.js";
import { nightPage, schedulePage } from "@ready-check/core/schedulePage.js";
import { schedulePostState } from "@ready-check/core/schedulePost.js";
import { addToTeam, endPlace, removeFromGuild } from "@ready-check/core/teams.js";
import { restorePlace, undoAdd } from "@ready-check/core/places.js";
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
let finn: Person;
let finnMember: GuildMember;
let wed: RaidNight; // Mandatory
let thu: RaidNight; // Optional
const as = (person: Person): Actor => ({ kind: "person", person });
const refused = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    if (err instanceof AccessDenied) return "access";
    if (err instanceof MarkRefused) return err.code;
    return attendanceRefusal(err) ?? String(err);
  }
  return "passed";
};
const signUp = (night: RaidNight, person = finn, on = true) => setSignUp(directory, as(person), { raidNightId: night.id, on });
const bring = (into = true, night = wed, actor: Actor = as(officer)) => setBroughtIn(directory, actor, { raidNightId: night.id, memberId: finnMember.id, in: into });
const page = (night: RaidNight, person = officer) => nightPage(directory, as(person), { raidNightId: night.id });
const rowOf = async (night: RaidNight) => (await page(night)).people.find((p) => p.memberId === finnMember.id);
const live = () => prisma.signUp.findFirst({ where: { raidNightId: wed.id, personId: finn.id, endedAt: null } });
const start = (night: RaidNight) => vi.setSystemTime(new Date(night.startsAt.getTime() + 3600_000));
const joinTeam = () => addToTeam(directory, as(officer), { teamId: team.id, personId: finn.id, type: "RAIDER" });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  officer = await makePerson({ discordId: "920000000000000010", displayName: "officer" });
  rae = await makePerson({ discordId: "920000000000000011", displayName: "rae" });
  finn = await makePerson({ discordId: "920000000000000012", displayName: "finn" });
  guild = await makeGuild({ serverId: SERVER });
  await makeGuildRole(guild, officer, { roleId: "502", level: "OFFICER" });
  team = await makeForeverTeam(guild);
  await makeGuildMember(guild, rae);
  finnMember = await makeGuildMember(guild, finn);
  raePlace = await makeTeamMember(team, rae, rae, { addedAt: new Date("2026-12-01T00:00:00Z") });
  await makeCharacter(finn, { firstName: "Finn", lastName: "Drift", class: "WARRIOR" });
  directory = new FakeDirectory().join(SERVER, officer.discordId, ["502"]).join(SERVER, rae.discordId).join(SERVER, finn.discordId);
  const weekly = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 3, hour: 19, minute: 0, lengthMinutes: 180 });
  await addWeeklyRaid(directory, as(officer), { teamNightId: weekly.id, instance: "ONY", size: 40 });
  wed = await prisma.raidNight.findFirstOrThrow({ where: { teamNightId: weekly.id }, orderBy: { startsAt: "asc" } });
  thu = (await addRaid(directory, as(officer), { teamId: team.id, kind: "OFF_NIGHT", date: "2027-01-07", hour: 20, minute: 0, instance: "BARROW" })).night;
});
afterEach(() => vi.useRealTimers());

describe("signing up", () => {
  it("lets a Freelancer sign up for either kind of night, and waits on the bench of a Mandatory one", async () => {
    expect(await signUp(wed)).toMatchObject({ signedUp: true, changed: true, bench: true });
    expect((await signUp(wed)).changed).toBe(false);
    expect(await signUp(thu)).toMatchObject({ signedUp: true, bench: false });
    expect((await page(wed)).night.counts).toEqual({ in: 1, out: 0, bench: 1, signedUp: 0 });
    expect((await page(thu)).night.counts).toEqual({ in: 0, out: 0, bench: 0, signedUp: 1 });
    expect(await rowOf(wed)).toMatchObject({ teamMemberId: null, type: "FREE_LANCER", name: "Finn Drift", broughtIn: false, signedUp: true, role: "TANK" });
    await signUp(wed, finn, false);
    expect(await rowOf(wed)).toBeUndefined();
  });

  it("lists every Freelancer on an Optional night, signed up or not, and those of the time once it has started", async () => {
    expect(await rowOf(thu)).toMatchObject({ memberId: finnMember.id, type: "FREE_LANCER", signedUp: false, broughtIn: false });
    expect(await rowOf(wed)).toBeUndefined();
    await signUp(thu);
    expect((await page(thu)).people.filter((p) => p.memberId === finnMember.id)).toHaveLength(1);
    await signUp(thu, finn, false);
    expect(await rowOf(thu)).toMatchObject({ signedUp: false });
    // Someone approved only after it started was never there to sign up.
    await prisma.guildMember.update({ where: { id: finnMember.id }, data: { decidedAt: thu.startsAt } });
    start(thu);
    expect(await rowOf(thu)).toMatchObject({ signedUp: false });
    await prisma.guildMember.update({ where: { id: finnMember.id }, data: { decidedAt: new Date(thu.startsAt.getTime() + 1) } });
    expect(await rowOf(thu)).toBeUndefined();
  });

  it("names a Freelancer who hasn't signed up on their own page only", async () => {
    await prisma.guild.update({ where: { id: guild.id }, data: { raidersSignIn: true } });
    setFeatures({ raidersOnSite: true });
    try {
      expect((await page(wed, finn)).notUp).toEqual({ name: "Finn Drift", wowClass: "WARRIOR" });
      expect((await page(wed)).notUp).toBeNull();
      await signUp(wed);
      expect((await page(wed, finn)).notUp).toBeNull();
    } finally {
      setFeatures();
    }
  });

  it("never lets a Freelancer call out, or a Raider sign up for a Mandatory night", async () => {
    expect(await refused(setAttendance(directory, as(finn), { raidNightId: wed.id, out: true }))).toBe("access");
    expect(await refused(signUp(wed, rae))).toBe("mandatory");
    expect(await refused(signUp(thu, rae))).toBe("passed");
  });

  it("refuses someone waiting, gone, on another team, or an Officer who never joined", async () => {
    expect(await refused(signUp(wed, officer))).toBe("access");
    const alt = await makeForeverTeam(guild, { name: "Alt Raid" });
    const place = await makeTeamMember(alt, finn);
    expect(await refused(signUp(wed))).toBe("other_team");
    await prisma.teamMember.delete({ where: { id: place.id } });
    for (const status of ["PENDING", "LEFT", "DECLINED"] as const) {
      await prisma.guildMember.update({ where: { id: finnMember.id }, data: { status } });
      expect(await refused(signUp(wed))).toBe("access");
      expect(await refused(setSignUpFor(directory, as(officer), { raidNightId: wed.id, memberId: finnMember.id, on: true }))).toBe("not_member");
    }
  });

  it("stops at the start, for a cancelled night and for the agent", async () => {
    expect(await refused(setSignUp(directory, { kind: "agent", officer: finn }, { raidNightId: wed.id, on: true }))).toBe("access");
    await signUp(wed);
    await cancelNight(directory, as(officer), wed.id);
    expect(await refused(signUp(wed, finn, false))).toBe("passed");
    expect(await refused(signUp(wed))).toBe("cancelled");
    start(thu);
    expect(await refused(signUp(thu))).toBe("started");
    expect(await refused(setSignUpFor(directory, as(officer), { raidNightId: thu.id, memberId: finnMember.id, on: true }))).toBe("passed");
  });

  it("answers the post's I'm in and Call out by who presses", async () => {
    expect(await answerNight(directory, as(finn), { raidNightId: wed.id, coming: true })).toMatchObject({ kind: "signup", result: { signedUp: true, changed: true } });
    expect(await answerNight(directory, as(finn), { raidNightId: wed.id, coming: false })).toMatchObject({ kind: "signup", result: { signedUp: false } });
    expect(await answerNight(directory, as(finn), { raidNightId: wed.id, coming: false })).toMatchObject({ kind: "signup", result: { changed: false } });
    expect(await answerNight(directory, as(rae), { raidNightId: wed.id, coming: false })).toMatchObject({ kind: "attendance", result: { out: true } });
    expect(await refused(answerNight(directory, as(rae), { raidNightId: thu.id, coming: true }))).toBe("off_night");
  });

  it("lists a Freelancer's nights in My attendance, as sign-ups", async () => {
    await signUp(wed);
    await bring();
    const [mine] = await myAttendance(directory, as(finn), { serverId: SERVER });
    expect(mine).toMatchObject({ type: "FREE_LANCER", teamName: "Main Raid" });
    expect(mine!.nights[0]).toMatchObject({ id: wed.id, out: false, signedUp: true, broughtIn: true });
    expect(mine!.offNights[0]).toMatchObject({ id: thu.id, signedUp: false });
  });
});

describe("Bring in", () => {
  it("moves a Freelancer from the bench into the count, and back", async () => {
    await signUp(wed);
    expect(await bring()).toMatchObject({ in: true, changed: true });
    expect((await bring()).changed).toBe(false);
    expect((await page(wed)).night.counts).toEqual({ in: 2, out: 0, bench: 0, signedUp: 0 });
    expect((await schedulePage(directory, as(officer), team.id)).weeks.flatMap((w) => w.nights).find((n) => n.id === wed.id)!.counts.in).toBe(2);
    expect((await schedulePostState(team.id))!.next).toMatchObject({ id: wed.id, broughtIn: [finn.id], bench: [] });
    await bring(false);
    expect((await page(wed)).night.counts).toMatchObject({ in: 1, bench: 1 });
    expect(await live()).toMatchObject({ broughtInAt: null, broughtInById: null });
    const log = await prisma.auditLog.findMany({ where: { action: { in: ["signup.bringIn", "signup.bench"] } }, orderBy: { at: "asc" } });
    expect(log.map((l) => [l.action, l.actorPersonId, l.subjectIds, l.change])).toEqual([
      ["signup.bringIn", officer.id, [finn.id], null],
      ["signup.bench", officer.id, [finn.id], null],
    ]);
  });

  it("is only officers', never the Freelancer's, a Raider's or the agent's, and never another guild's member", async () => {
    await signUp(wed);
    for (const actor of [as(finn), as(rae), { kind: "agent", officer } as Actor]) expect(await refused(bring(true, wed, actor))).toBe("access");
    const other = await makeGuild({ serverId: SERVER, name: "Other" });
    const theirs = await makeGuildMember(other, await makePerson({ discordId: "920000000000000020" }));
    for (const memberId of [theirs.id, "nobody", undefined]) {
      expect(await refused(setBroughtIn(directory, as(officer), { raidNightId: wed.id, memberId, in: true }))).toBe("access");
      expect(await refused(setNightMark(directory, as(officer), { raidNightId: wed.id, memberId: memberId ?? "x", mark: "NO_SHOW" }))).toBe("access");
    }
  });

  it("needs a live sign-up on a Mandatory night that's on, from someone who's still a Freelancer", async () => {
    expect(await refused(bring())).toBe("not_signed_up");
    await signUp(thu);
    expect(await refused(bring(true, thu))).toBe("no_bench");
    await signUp(wed);
    await joinTeam();
    expect(await refused(bring())).toBe("not_freelancer");
    const place = await prisma.teamMember.findFirstOrThrow({ where: { personId: finn.id, endedAt: null } });
    await endPlace(directory, as(officer), place.id);
    await cancelNight(directory, as(officer), wed.id);
    expect(await refused(bring())).toBe("cancelled");
  });

  it("ends with the sign-up, so signing up again starts on the bench", async () => {
    await signUp(wed);
    await bring();
    await signUp(wed, finn, false);
    await signUp(wed);
    expect((await live())!.broughtInAt).toBeNull();
    expect(await prisma.signUp.count({ where: { broughtInAt: { not: null } } })).toBe(0);
  });

  it("is kept through a switch to Optional and back, and read only on Mandatory nights", async () => {
    await signUp(wed);
    await bring();
    await moveNight(directory, as(officer), { raidNightId: wed.id, kind: "OFF_NIGHT" });
    expect((await page(wed)).night.counts).toEqual({ in: 0, out: 0, bench: 0, signedUp: 1 });
    expect(await rowOf(wed)).toMatchObject({ broughtIn: false });
    expect((await page(wed, officer)).night.mine).toBeNull();
    await moveNight(directory, as(officer), { raidNightId: wed.id, kind: "MANDATORY" });
    expect((await page(wed)).night.counts).toEqual({ in: 2, out: 0, bench: 0, signedUp: 0 });
  });
});

describe("joining and leaving the team", () => {
  it("counts someone who joined once, through their place, and not as in again when they're taken off", async () => {
    await signUp(wed);
    await bring();
    const place = await joinTeam();
    expect((await page(wed)).night.counts).toEqual({ in: 2, out: 0, bench: 0, signedUp: 0 });
    expect((await page(wed)).people).toHaveLength(2);
    await endPlace(directory, as(officer), place.id);
    expect((await page(wed)).night.counts).toEqual({ in: 1, out: 0, bench: 1, signedUp: 0 });
    const ended = await prisma.teamMember.findUniqueOrThrow({ where: { id: place.id } });
    await bring();
    await restorePlace(directory, as(officer), place.id, ended.version);
    expect((await live())!.broughtInAt).toBeNull();
  });

  it("ends the sign-up when they call out, so they aren't coming once they leave the team", async () => {
    await signUp(wed);
    const place = await joinTeam();
    await setAttendanceFor(directory, as(officer), { raidNightId: wed.id, teamMemberId: place.id, out: true });
    await endPlace(directory, as(officer), place.id);
    expect((await page(wed)).night.counts).toEqual({ in: 1, out: 0, bench: 0, signedUp: 0 });
  });

  it("ends coming sign-ups when they're removed from the guild, and keeps past ones", async () => {
    await signUp(wed);
    await bring();
    await signUp(thu);
    start(wed);
    await removeFromGuild(directory, as(officer), { guildId: guild.id, personId: finn.id });
    expect(await prisma.signUp.findMany({ where: { personId: finn.id }, orderBy: { night: { startsAt: "asc" } }, select: { raidNightId: true, endedAt: true } })).toEqual([
      { raidNightId: wed.id, endedAt: null },
      { raidNightId: thu.id, endedAt: expect.any(Date) },
    ]);
    expect(await rowOf(wed)).toMatchObject({ left: true, placeEnded: true, broughtIn: true, name: "Finn Drift" });
  });

  it("goes by who they were when the night started", async () => {
    await signUp(wed);
    await bring();
    start(wed);
    const place = await joinTeam();
    expect((await page(wed)).night.counts).toEqual({ in: 2, out: 0, bench: 0, signedUp: 0 });
    expect(await rowOf(wed)).toMatchObject({ type: "FREE_LANCER" });
    expect(await refused(bring(false))).toBe("passed");
    expect(await refused(bring())).toBe("passed");
    // An undone Add never counts as having been on the team.
    await prisma.teamMember.update({ where: { id: place.id }, data: { addedAt: new Date(wed.startsAt.getTime() - 1000) } });
    expect(await rowOf(wed)).toBeUndefined();
    await undoAdd(directory, as(officer), place.id, place.version);
    expect(await rowOf(wed)).toMatchObject({ type: "FREE_LANCER" });
  });
});

describe("joining another team with a sign-up left behind", () => {
  it("hides it, lets it be cancelled, and tells them nothing when the night moves", async () => {
    await signUp(thu);
    const alt = await makeForeverTeam(guild, { name: "Alt Raid" });
    await addToTeam(directory, as(officer), { teamId: alt.id, personId: finn.id, type: "RAIDER" });
    expect((await page(thu)).night.counts.signedUp).toBe(0);
    await prisma.personNotice.deleteMany();
    await moveNight(directory, as(officer), { raidNightId: thu.id, date: "2027-01-08", hour: 20, minute: 0 });
    expect(await prisma.personNotice.count()).toBe(0);
    expect(await refused(signUp(thu, finn, false))).toBe("passed");
    expect(await refused(signUp(thu, finn, false))).toBe("other_team");
    expect(await refused(signUp(thu))).toBe("other_team");
  });
});

describe("names on a past night", () => {
  it("never shows a character from another guild once they've left this one", async () => {
    await signUp(wed);
    start(wed);
    await removeFromGuild(directory, as(officer), { guildId: guild.id, personId: finn.id });
    expect((await rowOf(wed))!.name).toBe("Finn Drift");
    await makeGuildMember(await makeGuild({ serverId: "222222222222222222" }), finn);
    expect((await rowOf(wed))!.name).toBeNull();
  });
});

describe("no-shows", () => {
  const mark = (night: RaidNight, who: { memberId: string } | { teamMemberId: string }, value: string) => refused(setNightMark(directory, as(officer), { raidNightId: night.id, ...who, mark: value }));

  it("marks a Freelancer who was brought in, never one on the bench, and never Excused", async () => {
    await signUp(wed);
    start(wed);
    expect(await mark(wed, { memberId: finnMember.id }, "NO_SHOW")).toBe("on_bench");
    await bring();
    expect(await mark(wed, { memberId: finnMember.id }, "EXCUSED")).toBe("only_no_show");
    expect(await mark(wed, { memberId: finnMember.id }, "NO_SHOW")).toBe("passed");
    expect((await page(wed)).marks).toEqual({ [finnMember.id]: "NO_SHOW" });
    // The bench never loses a No-show: it's refused until the officer changes it.
    expect(await refused(bring(false))).toBe("marked_no_show");
    expect((await page(wed)).marks).toEqual({ [finnMember.id]: "NO_SHOW" });
    expect(await mark(wed, { memberId: finnMember.id }, "THERE")).toBe("passed");
    expect(await refused(bring(false))).toBe("passed");
  });

  it("leaves a night that started before they joined as it was: their new place can't be marked or called out of it", async () => {
    await signUp(wed);
    start(wed);
    const place = await joinTeam();
    expect(await mark(wed, { teamMemberId: place.id }, "NO_SHOW")).toBe("joined_since");
    expect(await refused(setAttendanceFor(directory, as(officer), { raidNightId: wed.id, teamMemberId: place.id, out: true }))).toBe("joined_since");
    expect(await live()).not.toBeNull();
    expect(await signUpCard(guild, finn.id)).toMatchObject({ noShows: 0, nights: [{ state: "BENCH" }] });
    // Someone who was on the team is marked as before.
    expect(await mark(wed, { teamMemberId: raePlace.id }, "NO_SHOW")).toBe("passed");
  });

  it("marks anyone who signed up for an Optional night, not counted while they weren't in the lineup", async () => {
    await signUp(thu);
    start(thu);
    expect(await mark(thu, { teamMemberId: raePlace.id }, "NO_SHOW")).toBe("not_signed_up");
    await setSignUpFor(directory, as(officer), { raidNightId: thu.id, teamMemberId: raePlace.id, on: true });
    expect(await mark(thu, { teamMemberId: raePlace.id }, "EXCUSED")).toBe("only_no_show");
    expect(await mark(thu, { teamMemberId: raePlace.id }, "NO_SHOW")).toBe("passed");
    expect(await mark(thu, { memberId: finnMember.id }, "NO_SHOW")).toBe("passed");
    expect((await attendanceCard(raePlace.id))!).toMatchObject({ noShows: 0, there: 1, showedUp: 100 });
    expect(await signUpCard(guild, rae.id)).toMatchObject({ signedUp: 1, noShows: 0, nights: [{ state: "NO_SHOW", counted: false }] });
    // Taking them off never loses it: it's refused until the officer changes it.
    const takeOff = (who: { memberId: string } | { teamMemberId: string }) => refused(setSignUpFor(directory, as(officer), { raidNightId: thu.id, ...who, on: false }));
    expect(await takeOff({ memberId: finnMember.id })).toBe("marked_no_show");
    expect(await takeOff({ teamMemberId: raePlace.id })).toBe("marked_no_show");
    expect(await signUpCard(guild, finn.id)).toMatchObject({ signedUp: 1, noShows: 0, nights: [{ state: "NO_SHOW" }] });
    expect(await mark(thu, { memberId: finnMember.id }, "THERE")).toBe("passed");
    expect(await takeOff({ memberId: finnMember.id })).toBe("passed");
    expect(await signUpCard(guild, finn.id)).toEqual({ nights: [], signedUp: 0, noShows: 0 });
  });

  it("keeps each night on the person's own card, with the bench told apart", async () => {
    await signUp(wed);
    await signUp(thu);
    start(thu);
    expect((await signUpCard(guild, finn.id)).nights.map((n) => [n.kind, n.state])).toEqual([
      ["MANDATORY", "BENCH"],
      ["OFF_NIGHT", "THERE"],
    ]);
  });
});

describe("the database's own rules", () => {
  it("refuses a second live sign-up, a leftover choice, and an Excused with no place", async () => {
    await signUp(wed);
    const row = (await live())!;
    const same = { guildId: guild.id, teamId: team.id, raidNightId: wed.id, personId: finn.id };
    await expect(prisma.signUp.create({ data: same })).rejects.toThrow();
    await expect(prisma.signUp.update({ where: { id: row.id }, data: { broughtInById: officer.id } })).rejects.toThrow("sign_up_brought_in");
    await expect(prisma.signUp.update({ where: { id: row.id }, data: { endedAt: new Date(), broughtInAt: new Date() } })).rejects.toThrow("sign_up_brought_in");
    await expect(prisma.nightMark.create({ data: { ...same, mark: "EXCUSED" } })).rejects.toThrow("night_mark_sign_up");
    await expect(prisma.nightMark.create({ data: { ...same, personId: officer.id, mark: "NO_SHOW" } })).rejects.toThrow();
  });
});

describe("races", () => {
  it("never leaves someone in without a live sign-up and a choice", async () => {
    for (const other of [
      () => signUp(wed, finn, false),
      () => joinTeam(),
      () => removeFromGuild(directory, as(officer), { guildId: guild.id, personId: finn.id }),
    ]) {
      await signUp(wed);
      await Promise.allSettled([bring(), other()]);
      const stray = await prisma.signUp.count({ where: { personId: finn.id, broughtInAt: { not: null }, night: { startsAt: { gt: NOW } } } });
      expect(stray).toBe(0);
      const place = await prisma.teamMember.findFirst({ where: { personId: finn.id, endedAt: null } });
      if (place) await endPlace(directory, as(officer), place.id);
    }
  });
});
