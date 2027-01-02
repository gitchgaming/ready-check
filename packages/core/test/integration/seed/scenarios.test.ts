// Staging's test scenarios (scenarios.ts, /ghosts scenario): each load clears
// the last one, fills the guild with ghosts and sets up its nights; a clear
// takes away only ghosts and the scenario's own nights.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { setFeatures } from "@ready-check/core/features.js";
import { GhostsNotAllowed } from "@ready-check/core/ghosts.js";
import { resetJoinAttempts } from "@ready-check/core/joins.js";
import { clearScenario, loadScenario, SCENARIO_NAMES } from "@ready-check/core/scenarios.js";
import { addOneOffNight } from "@ready-check/core/raidNights.js";
import type { Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { makeForeverTeam, makeGuild, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const STAGING = { GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "staging" };
const NO_LOCK = "/nonexistent/no-ghosts";
const SERVER = "111111111111111111";
let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let officer: Person;
const as = (person: Person): Actor => ({ kind: "person", person });
const load = (scenario: (typeof SCENARIO_NAMES)[number]) => loadScenario(directory, as(officer), { guildId: guild.id, serverId: SERVER, scenario }, STAGING, NO_LOCK);

const live = (raidNightId: string) => ({
  callOuts: prisma.callOut.count({ where: { raidNightId, endedAt: null } }),
  signUps: prisma.signUp.count({ where: { raidNightId, endedAt: null } }),
});
const raidsOf = (raidNightId: string) => prisma.raid.findMany({ where: { raidNightId, removedAt: null }, orderBy: [{ size: "desc" }, { title: "asc" }] });
const spots = (raidId: string, published: boolean, subs = false) =>
  prisma.lineupSpot.count({ where: { raidId, published, group: subs ? 0 : { not: 0 } } });

beforeEach(async () => {
  await resetForever();
  resetJoinAttempts();
  officer = await makePerson({ discordId: "920000000000000010", displayName: "officer" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend" });
  await makeGuildRole(guild, officer, { roleId: "502", level: "OFFICER" });
  directory = new FakeDirectory().join(SERVER, officer.discordId, ["502"]);
  // As on staging: every switch off, and the owner's own team.
  setFeatures({ multipleGuilds: false, multipleTeams: false, alts: false });
  team = await makeForeverTeam(guild, { name: "Ascend" });
});
afterEach(() => setFeatures());

describe("loading a scenario", () => {
  it("lineup-new: a raid night tomorrow with three raids, call-outs and a bench, and nobody placed", async () => {
    const result = await load("lineup-new");
    const night = await prisma.raidNight.findUniqueOrThrow({ where: { id: result.night.id } });
    expect(night.teamId).toBe(team.id);
    expect(night.kind).toBe("MANDATORY");
    expect(night.startsAt.getTime()).toBeGreaterThan(Date.now());
    expect((await raidsOf(night.id)).map((r) => [r.instance, r.title])).toEqual([
      ["HYJAL", "Main group"],
      ["BARROW", "Team A"],
      ["BARROW", "Team B"],
    ]);
    const counts = live(night.id);
    expect(await counts.callOuts).toBe(3);
    expect(await counts.signUps).toBe(3);
    expect(await prisma.signUp.count({ where: { raidNightId: night.id, broughtInAt: { not: null } } })).toBe(1);
    expect(await prisma.lineupSpot.count({ where: { raidNightId: night.id } })).toBe(0);
    // No join requests: the seed's pending people are left out.
    expect(await prisma.guildMember.count({ where: { guildId: guild.id, status: "PENDING" } })).toBe(0);
    expect(result.ghosts).toBeGreaterThan(40);
  });

  it("lineup-half-done: Hyjal locked in, Team A changed since its publish, Team B a draft of 6, and a call-out since the lock", async () => {
    const result = await load("lineup-half-done");
    const [hyjal, teamA, teamB] = await raidsOf(result.night.id);
    const lineup = await prisma.nightLineup.findUniqueOrThrow({ where: { raidNightId: result.night.id } });
    expect(lineup.finalRaidIds).toEqual([hyjal!.id]);
    expect(lineup.publishedOrder.sort()).toEqual([hyjal!.id, teamA!.id].sort());
    expect(await spots(hyjal!.id, true)).toBe(20);
    expect(await spots(teamA!.id, true)).toBe(10);
    expect(await spots(teamA!.id, true, true)).toBe(2);
    expect(await spots(teamB!.id, false)).toBe(6);
    expect(await spots(teamB!.id, true)).toBe(0);
    // Team A's draft differs from what raiders see by one person.
    const a = await prisma.lineupSpot.findMany({ where: { raidId: teamA!.id }, select: { personId: true, published: true } });
    const draft = new Set(a.filter((x) => !x.published).map((x) => x.personId));
    expect(a.filter((x) => x.published && !draft.has(x.personId))).toHaveLength(1);
    // Someone in the locked raid is out.
    const out = await prisma.callOut.findMany({ where: { raidNightId: result.night.id, endedAt: null }, select: { personId: true } });
    const inHyjal = await prisma.lineupSpot.findMany({ where: { raidId: hyjal!.id, published: true }, select: { personId: true } });
    expect(out.filter((o) => inHyjal.some((s) => s.personId === o.personId))).toHaveLength(1);
  });

  it("night-started: a raid night under way, with Hyjal and Team A locked in before the start and no marks", async () => {
    const result = await load("night-started");
    const night = await prisma.raidNight.findUniqueOrThrow({ where: { id: result.night.id } });
    expect(night.startsAt.getTime()).toBeLessThan(Date.now());
    expect(night.startsAt.getTime()).toBeGreaterThan(Date.now() - 60 * 60_000);
    const [hyjal, teamA, teamB] = await raidsOf(night.id);
    const lineup = await prisma.nightLineup.findUniqueOrThrow({ where: { raidNightId: night.id } });
    expect(lineup.finalRaidIds.sort()).toEqual([hyjal!.id, teamA!.id].sort());
    expect(lineup.publishedAt!.getTime()).toBeLessThan(night.startsAt.getTime());
    expect(await spots(hyjal!.id, true)).toBe(20);
    expect(await spots(teamA!.id, true)).toBe(10);
    expect(await spots(teamA!.id, true, true)).toBe(2);
    expect(await prisma.lineupSpot.count({ where: { raidId: teamB!.id } })).toBe(0);
    expect(await live(night.id).callOuts).toBe(3);
    expect(await prisma.nightMark.count({ where: { raidNightId: night.id } })).toBe(0);
    // The brought-in Freelancer plays in Team A.
    const brought = await prisma.signUp.findFirstOrThrow({ where: { raidNightId: night.id, broughtInAt: { not: null } } });
    expect(await prisma.lineupSpot.count({ where: { raidId: teamA!.id, personId: brought.personId, published: true } })).toBe(1);
  });

  it("optional-started: an Optional night under way, 30 signed up and 26 placed", async () => {
    const result = await load("optional-started");
    const night = await prisma.raidNight.findUniqueOrThrow({ where: { id: result.night.id } });
    expect(night.kind).toBe("OFF_NIGHT");
    expect(night.startsAt.getTime()).toBeLessThan(Date.now());
    expect(await live(night.id).signUps).toBe(30);
    expect(await prisma.lineupSpot.count({ where: { raidNightId: night.id, published: true } })).toBe(26);
  });

  it("each load clears the last one, and a clear leaves the owner's team and nights", async () => {
    const own = await addOneOffNight(directory, as(officer), { teamId: team.id, date: nextWeek(), hour: 19, minute: 0 });
    const first = await load("lineup-new");
    const second = await load("night-started");
    expect((await prisma.raidNight.findUniqueOrThrow({ where: { id: first.night.id } })).removedAt).not.toBeNull();
    expect(second.cleared.nights).toBe(1);
    expect(second.cleared.ghosts).toBeGreaterThan(40);
    const cleared = await clearScenario(directory, as(officer), { guildId: guild.id }, STAGING, NO_LOCK);
    expect(cleared.nights).toBe(1);
    expect(await prisma.raid.count({ where: { raidNightId: second.night.id, removedAt: null } })).toBe(0);
    expect(await prisma.guildMember.count({ where: { guildId: guild.id, status: "APPROVED", person: { isTest: true, forgottenAt: null } } })).toBe(0);
    expect((await prisma.raidNight.findUniqueOrThrow({ where: { id: own.id } })).removedAt).toBeNull();
    expect((await prisma.team.findUniqueOrThrow({ where: { id: team.id } })).removedAt).toBeNull();
    // And a load after a clear still works.
    await load("lineup-half-done");
  });

  it("is refused outside staging", async () => {
    await expect(loadScenario(directory, as(officer), { guildId: guild.id, serverId: SERVER, scenario: "lineup-new" }, {}, NO_LOCK)).rejects.toBeInstanceOf(GhostsNotAllowed);
    await expect(clearScenario(directory, as(officer), { guildId: guild.id }, { GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "production" }, NO_LOCK)).rejects.toBeInstanceOf(GhostsNotAllowed);
  });

  it("works with every switch on too", async () => {
    setFeatures();
    const result = await load("night-started");
    expect(await prisma.lineupSpot.count({ where: { raidNightId: result.night.id, published: true } })).toBe(32);
  });
});

function nextWeek(): string {
  return new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString().slice(0, 10);
}
