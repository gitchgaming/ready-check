// The Roster's quick look: what it says someone is saved to, from the published lineup for the guild and from the
// draft too for officers (Security and Engineering, PR 139).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setFeatures } from "@ready-check/core/features.js";
import { prisma } from "@ready-check/core/db.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { addWeeklyNight, addWeeklyRaid } from "@ready-check/core/raidNights.js";
import { setRaidResult } from "@ready-check/core/raidResults.js";
import { lineupSheet, saveLineup, type SheetSpot } from "@ready-check/core/lineups.js";
import { quickLook } from "@ready-check/core/quickLook.js";
import type { Person, TeamMember, GuildMember } from "@ready-check/core/generated/prisma/client.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeRosterCharacter, makeTeamMember, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const SERVER = "111111111111111111";
const BEFORE = new Date("2027-01-05T16:00:00Z");
const AFTER = new Date("2027-01-07T16:00:00Z");
let directory: FakeDirectory;
let officer: Person;
let people: { person: Person; place: TeamMember; member: GuildMember }[];
let published: string;
let draft: string;
let night: string;
const as = (person: Person): Actor => ({ kind: "person", person });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(BEFORE);
  setFeatures({ raidersOnSite: true });
  await resetForever();
  officer = await makePerson({ discordId: "930000000000000010", displayName: "officer" });
  const guild = await makeGuild({ serverId: SERVER, timezone: "America/Chicago" });
  await prisma.guild.update({ where: { id: guild.id }, data: { raidersSignIn: true } });
  await makeGuildRole(guild, officer, { roleId: "502", level: "OFFICER" });
  const team = await makeForeverTeam(guild);
  directory = new FakeDirectory().join(SERVER, officer.discordId, ["502"]);
  people = [];
  for (const [i, name] of ["Aldo", "Brumm", "Cedra"].entries()) {
    const person = await makePerson({ discordId: `93000000000000020${i}`, displayName: name });
    const member = await makeGuildMember(guild, person);
    const place = await makeTeamMember(team, person, person, { addedAt: new Date("2026-12-01T00:00:00Z") });
    const character = await makeCharacter(person, { firstName: name, lastName: "Vale", class: "WARRIOR" }, { spec: "Arms", role: "DAMAGE" });
    await makeRosterCharacter(place, character);
    directory.join(SERVER, person.discordId);
    people.push({ person, place, member });
  }
  const weekly = await addWeeklyNight(directory, as(officer), { teamId: team.id, weekday: 3, hour: 19, minute: 0, lengthMinutes: 180 });
  await addWeeklyRaid(directory, as(officer), { teamNightId: weekly.id, instance: "HYJAL" });
  await addWeeklyRaid(directory, as(officer), { teamNightId: weekly.id, instance: "ONY" });
  night = (await prisma.raidNight.findFirstOrThrow({ where: { teamNightId: weekly.id }, orderBy: { startsAt: "asc" } })).id;
  const sheet = await lineupSheet(directory, as(officer), { raidNightId: night });
  [published, draft] = sheet.raids.map((r) => r.id) as [string, string];
  const spot = (raidId: string, i: number, slot: number): SheetSpot => ({ raidId, group: 1, slot, key: people[i]!.member.id, spec: "MAIN" });
  // Both raids have Aldo and Brumm; only the first is published.
  await saveLineup(directory, as(officer), { raidNightId: night, version: 0, order: sheet.raids.map((r) => r.id), spots: [spot(published, 0, 1), spot(published, 1, 2), spot(draft, 0, 1), spot(draft, 1, 2)], publishRaids: [published] });
  vi.setSystemTime(AFTER);
  for (const raidId of [published, draft]) await setRaidResult(directory, as(officer), { raidId, raidNightId: night, bossesDown: 1 });
});
afterEach(() => {
  vi.useRealTimers();
  setFeatures();
});

it("shows a raider only saves from a published lineup, and an officer the draft's too", async () => {
  const raider = people[2]!.person;
  const ref = { teamMemberId: people[0]!.place.id };
  const mine = await quickLook(directory, as(raider), ref, AFTER);
  expect(mine.saves.map((s) => s.raidId)).toEqual([published]);
  expect(mine.saves[0]!.with.map((w) => w.firstName)).toEqual(["Brumm"]);
  expect(mine.saves[0]!.with[0]!.placeIds).toEqual([people[1]!.place.id]);
  const theirs = await quickLook(directory, as(officer), ref, AFTER);
  expect(theirs.saves.map((s) => s.raidId).sort()).toEqual([published, draft].sort());
  expect(JSON.stringify(mine)).not.toMatch(/"history"|"reviewBy":"|markedBy/);
});
