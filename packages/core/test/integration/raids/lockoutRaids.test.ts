// Lockout planning, step 3: a lockout's raids as the site's pages show them.
// A raid is on the night it's on now and on every night it ran, and waits
// under No night yet when it has none.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { addRaid, addWeeklyNight, addWeeklyRaid, cancelNight, moveNight, removeOneOffNight, syncTeam } from "@ready-check/core/raidNights.js";
import { moveRaid } from "@ready-check/core/raidMoves.js";
import { closeRaid, reopenRaid, setRaidResult } from "@ready-check/core/raidResults.js";
import { nightPage, schedulePage } from "@ready-check/core/schedulePage.js";
import type { Guild, Person, Raid, RaidNight, Team } from "@ready-check/core/generated/prisma/client.js";
import { makeForeverTeam, makeGuild, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const SERVER = "111111111111111111";
const NOW = new Date("2027-01-05T16:00:00Z"); // Tuesday 10:00 AM Central, an hour into the lockout
const WED_NIGHT = new Date("2027-01-07T03:00:00Z"); // Wednesday 9:00 PM Central: its night is on
const THURSDAY = new Date("2027-01-07T16:00:00Z");
const TUESDAY = new Date("2027-01-12T03:00:00Z"); // Monday 9:00 PM Central: Monday's night is on
const NEXT_WEEK = new Date("2027-01-13T16:00:00Z");
let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let officer: Actor;
let wed: RaidNight;
let mon: RaidNight;
let hyjal: Raid;

const inLockout = async (raid: Raid = hyjal) => {
  const page = await schedulePage(directory, officer, team.id);
  return page.weeks.flatMap((w) => w.raids).find((r) => r.id === raid.id)!;
};
const on = async (night: RaidNight, raid: Raid = hyjal) => (await nightPage(directory, officer, { raidNightId: night.id })).night.raids.find((r) => r.id === raid.id);
const result = (night: RaidNight, bossesDown: number | null, raid = hyjal) => setRaidResult(directory, officer, { raidId: raid.id, raidNightId: night.id, bossesDown });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  const person: Person = await makePerson({ discordId: "920000000000000010", displayName: "officer" });
  officer = { kind: "person", person };
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago" });
  await makeGuildRole(guild, person, { roleId: "501", level: "GUILD_LEADER" });
  team = await makeForeverTeam(guild);
  directory = new FakeDirectory().join(SERVER, person.discordId, ["501"]);
  const wedWeekly = await addWeeklyNight(directory, officer, { teamId: team.id, weekday: 3, hour: 20, minute: 0 });
  const monWeekly = await addWeeklyNight(directory, officer, { teamId: team.id, weekday: 1, hour: 20, minute: 0 });
  await addWeeklyRaid(directory, officer, { teamNightId: wedWeekly.id, instance: "HYJAL" });
  await addWeeklyRaid(directory, officer, { teamNightId: monWeekly.id, instance: "ONY" });
  [wed, mon] = (await prisma.raidNight.findMany({ where: { teamId: team.id }, orderBy: { startsAt: "asc" } })) as [RaidNight, RaidNight];
  hyjal = await prisma.raid.findFirstOrThrow({ where: { raidNightId: wed.id } });
});
afterEach(() => vi.useRealTimers());

describe("a raid across its lockout", () => {
  it("not started, on its usual night", async () => {
    expect(await inLockout()).toMatchObject({ usual: 3, state: "NOT_STARTED", down: null, bosses: 13, now: { nightId: wed.id }, movedFrom: null, controls: "OPEN", backTo: null, removable: false });
  });

  it("moved on by its result: on both nights, each with its own bosses", async () => {
    vi.setSystemTime(WED_NIGHT);
    expect(await on(wed)).toMatchObject({ here: true, down: null, result: "NOT_FILLED_IN" });
    await result(wed, 9);
    expect(await on(wed)).toMatchObject({ here: false, down: 9, before: null, result: "NOT_FINISHED", now: { nightId: mon.id } });
    expect(await on(mon)).toMatchObject({ here: true, down: null, before: 9, result: null, movedFrom: wed.startsAt });
    expect(await inLockout()).toMatchObject({ state: "NOT_FINISHED", down: 9, now: { nightId: mon.id }, backTo: wed.id, controls: "OPEN" });
    // Once Wednesday is over there's no going back to it.
    vi.setSystemTime(THURSDAY);
    expect(await inLockout()).toMatchObject({ now: { nightId: mon.id }, backTo: null });
    vi.setSystemTime(TUESDAY);
    await result(mon, 13);
    expect(await on(mon)).toMatchObject({ before: 9, down: 13, result: "CLEARED", controls: null });
    expect(await inLockout()).toMatchObject({ state: "CLEARED", down: 13, controls: null, backTo: null });
  });

  it("moved by an officer before it ran: only on its new night, from its usual one", async () => {
    await moveRaid(directory, officer, { raidId: hyjal.id, toNightId: mon.id });
    expect(await on(wed)).toBeUndefined();
    expect(await on(mon)).toMatchObject({ movedFrom: wed.startsAt, before: null });
  });

  it("no controls after the reset", async () => {
    vi.setSystemTime(THURSDAY);
    await result(wed, 9);
    vi.setSystemTime(NEXT_WEEK);
    expect(await on(wed)).toMatchObject({ controls: null, down: 9 });
  });

  it("closed, then reopened", async () => {
    await closeRaid(directory, officer, hyjal.id);
    expect(await inLockout()).toMatchObject({ state: "CLOSED", controls: "CLOSED" });
    expect(await on(wed)).toMatchObject({ closed: true, cancelled: true });
    await reopenRaid(directory, officer, hyjal.id);
    expect(await inLockout()).toMatchObject({ state: "NOT_STARTED", controls: "OPEN" });
  });

  it("only one added by hand that never ran can be removed", async () => {
    await addRaid(directory, officer, { teamId: team.id, date: "2027-01-06", hour: 20, minute: 0, instance: "BARROW", kind: "MANDATORY" });
    const barrow = await prisma.raid.findFirstOrThrow({ where: { instance: "BARROW" } });
    expect(await inLockout(barrow)).toMatchObject({ usual: null, removable: true });
    vi.setSystemTime(THURSDAY);
    await result(wed, 3, barrow);
    expect(await inLockout(barrow)).toMatchObject({ removable: false });
  });
});

describe("No night yet", () => {
  it("on a cancelled night", async () => {
    await cancelNight(directory, officer, wed.id);
    expect(await inLockout()).toMatchObject({ now: null, state: "NOT_STARTED", backTo: null });
  });

  it("after a night it moved on to is cancelled, with its bosses", async () => {
    vi.setSystemTime(THURSDAY);
    await result(wed, 9);
    await cancelNight(directory, officer, mon.id);
    expect(await inLockout()).toMatchObject({ now: null, down: 9, state: "NOT_FINISHED", backTo: null });
  });

  it("on a removed night", async () => {
    await addRaid(directory, officer, { teamId: team.id, date: "2027-01-09", hour: 20, minute: 0, instance: "BARROW", kind: "OFF_NIGHT" });
    const sat = await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id, kind: "OFF_NIGHT" } });
    await moveRaid(directory, officer, { raidId: hyjal.id, toNightId: sat.id });
    await removeOneOffNight(directory, officer, sat.id);
    expect(await inLockout()).toMatchObject({ now: null });
  });

  it("not finished with a later Mandatory night to go to, but not with none left", async () => {
    vi.setSystemTime(THURSDAY);
    await cancelNight(directory, officer, mon.id);
    await result(wed, 9);
    // Nowhere to go, so it's still Wednesday's.
    expect(await inLockout()).toMatchObject({ now: { nightId: wed.id } });
    await prisma.raidNight.update({ where: { id: mon.id }, data: { cancelledAt: null } });
    expect(await inLockout()).toMatchObject({ now: null });
  });

  it("a blank result stays on its night", async () => {
    vi.setSystemTime(THURSDAY);
    expect(await inLockout()).toMatchObject({ now: { nightId: wed.id }, state: "NOT_FILLED_IN" });
  });
});

describe("the pages' nights", () => {
  it("a night has ended an hour past its end", async () => {
    const ended = async () => (await nightPage(directory, officer, { raidNightId: wed.id })).night;
    vi.setSystemTime(new Date(wed.startsAt.getTime() + 3.5 * 3600_000));
    expect(await ended()).toMatchObject({ started: true, ended: false });
    vi.setSystemTime(new Date(wed.startsAt.getTime() + 4 * 3600_000));
    expect(await ended()).toMatchObject({ started: true, ended: true });
  });

  it("the Night page lists the lockout's nights for moves, cancelled ones too, and no other week's", async () => {
    await cancelNight(directory, officer, mon.id);
    const { nights } = await nightPage(directory, officer, { raidNightId: wed.id });
    expect(nights.map((n) => [n.id, n.cancelled, n.raids])).toEqual([[wed.id, false, 1], [mon.id, true, 1]]);
  });

  it("keeps every lockout's nights when the clocks change", async () => {
    vi.setSystemTime(new Date("2027-03-02T16:00:00Z")); // clocks go forward on Sunday March 14
    await syncTeam(team.id);
    const page = await schedulePage(directory, officer, team.id);
    expect(page.weeks.map((w) => w.nights.length)).toEqual(page.weeks.map(() => 2));
    expect(page.weeks.map((w) => w.raids.length)).toEqual(page.weeks.map(() => 2));
    expect(page.weeks.length).toBeGreaterThanOrEqual(3);
  });
});

describe("Edit night's kind", () => {
  it("changes alone without touching its time, or with a new time, once each", async () => {
    await moveNight(directory, officer, { raidNightId: wed.id, kind: "OFF_NIGHT" });
    expect(await prisma.raidNight.findUniqueOrThrow({ where: { id: wed.id } })).toMatchObject({ kind: "OFF_NIGHT", startsAt: wed.startsAt, editedAt: null, movedFrom: null });
    await moveNight(directory, officer, { raidNightId: wed.id, kind: "MANDATORY", date: "2027-01-07", hour: 19, minute: 30 });
    expect(await prisma.raidNight.findUniqueOrThrow({ where: { id: wed.id } })).toMatchObject({ kind: "MANDATORY", startsAt: new Date("2027-01-08T01:30:00Z"), movedFrom: wed.startsAt });
    const actions = (await prisma.auditLog.findMany({ where: { targetIds: { has: wed.id } }, orderBy: { at: "asc" } })).map((r) => r.action);
    expect(actions.slice(-2)).toEqual(["raid.night.kind", "raid.night.move"]);
  });

  it("changes on a weekly night that overlaps another", async () => {
    await addWeeklyNight(directory, officer, { teamId: team.id, weekday: 3, hour: 21, minute: 0 });
    await moveNight(directory, officer, { raidNightId: wed.id, kind: "OFF_NIGHT" });
    expect(await prisma.raidNight.findUniqueOrThrow({ where: { id: wed.id } })).toMatchObject({ kind: "OFF_NIGHT" });
  });
});
