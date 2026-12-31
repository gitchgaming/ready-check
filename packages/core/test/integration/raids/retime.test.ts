// Piece 4's follow-up: a guild's new timezone moves its coming nights so
// each keeps its local date and time; started nights stay as history; a
// night that would land on another, leave its lockout week or start in the
// past refuses the change, moving nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { updateGuildBasics } from "@ready-check/core/guilds.js";
import { addOneOffNight, addWeeklyNight, addWeeklyRaid, NightsWontMove } from "@ready-check/core/raidNights.js";
import type { Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const SERVER = "111111111111111111";
const NOW = new Date("2027-01-04T15:00:00Z"); // Monday 9:00 AM Central
let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let leader: Person;
const as = (p: Person): Actor => ({ kind: "person", person: p });
const nights = () => prisma.raidNight.findMany({ where: { teamId: team.id, removedAt: null }, orderBy: { startsAt: "asc" } });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  leader = await makePerson({ discordId: "920000000000000010", displayName: "leader" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago" });
  await makeGuildRole(guild, leader, { roleId: "501", level: "GUILD_LEADER" });
  await makeGuildMember(guild, leader);
  team = await makeForeverTeam(guild);
  directory = new FakeDirectory().join(SERVER, leader.discordId, ["501"]);
});
afterEach(() => vi.useRealTimers());

describe("changing the guild's timezone", () => {
  it("keeps weekly and one-off nights at their local times, with their raids", async () => {
    const weekly = await addWeeklyNight(directory, as(leader), { teamId: team.id, weekday: 1, hour: 19, minute: 0 });
    await addWeeklyRaid(directory, as(leader), { teamNightId: weekly.id, instance: "ONY", size: 40 });
    await addOneOffNight(directory, as(leader), { teamId: team.id, date: "2027-01-07", hour: 20, minute: 30 });
    await updateGuildBasics(directory, as(leader), { guildId: guild.id, timezone: "America/New_York" });
    const after = await nights();
    expect(after[0]!.startsAt.toISOString()).toBe("2027-01-05T00:00:00.000Z"); // Mon 7:00 PM Eastern
    expect(after.find((n) => n.teamNightId === null)!.startsAt.toISOString()).toBe("2027-01-08T01:30:00.000Z"); // Thu 8:30 PM Eastern
    expect(await prisma.raid.count({ where: { raidNightId: after[0]!.id, removedAt: null } })).toBe(1);
  });

  it("leaves a night that has started where it was", async () => {
    await addWeeklyNight(directory, as(leader), { teamId: team.id, weekday: 1, hour: 19, minute: 0 });
    vi.setSystemTime(new Date("2027-01-05T01:30:00Z")); // tonight's night is running
    await updateGuildBasics(directory, as(leader), { guildId: guild.id, timezone: "America/New_York" });
    const after = await nights();
    expect(after[0]!.startsAt.toISOString()).toBe("2027-01-05T01:00:00.000Z");
    expect(after[1]!.startsAt.toISOString()).toBe("2027-01-12T00:00:00.000Z");
  });

  it("refuses, moving nothing, when a night would land on another's start", async () => {
    // In Phoenix (no daylight saving) 2:30 and 3:30 AM on 2027-03-14 both exist; in Chicago
    // 2:30 doesn't, so it moves forward to 3:30, onto the other night.
    vi.setSystemTime(new Date("2027-03-08T15:00:00Z"));
    await prisma.guild.update({ where: { id: guild.id }, data: { timezone: "America/Phoenix" } });
    await addOneOffNight(directory, as(leader), { teamId: team.id, date: "2027-03-14", hour: 2, minute: 30, lengthMinutes: 60 });
    await addOneOffNight(directory, as(leader), { teamId: team.id, date: "2027-03-14", hour: 3, minute: 30 });
    const before = (await nights()).map((n) => n.startsAt.toISOString());
    const err = await updateGuildBasics(directory, as(leader), { guildId: guild.id, timezone: "America/Chicago" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NightsWontMove);
    expect([(err as NightsWontMove).why, (err as NightsWontMove).teamName, (err as NightsWontMove).date]).toEqual(["clash", "Main Raid", "2027-03-14"]);
    expect((await nights()).map((n) => n.startsAt.toISOString())).toEqual(before);
    expect((await prisma.guild.findUniqueOrThrow({ where: { id: guild.id } })).timezone).toBe("America/Phoenix");
  });

  it("refuses a night that would start in the past", async () => {
    await addOneOffNight(directory, as(leader), { teamId: team.id, date: "2027-01-04", hour: 10, minute: 0 }); // 10:00 AM Central, an hour away
    const err = await updateGuildBasics(directory, as(leader), { guildId: guild.id, timezone: "Asia/Tokyo" }).catch((e: unknown) => e);
    expect((err as NightsWontMove).why).toBe("past");
  });

  it("refuses a night that would leave its lockout week", async () => {
    // Tuesday 8:00 AM Central is just before the US reset (15:00 UTC); in Tokyo it'd be the Monday before.
    await addOneOffNight(directory, as(leader), { teamId: team.id, date: "2027-01-12", hour: 8, minute: 0 });
    const err = await updateGuildBasics(directory, as(leader), { guildId: guild.id, timezone: "Pacific/Honolulu" }).catch((e: unknown) => e);
    expect((err as NightsWontMove).why).toBe("other_week");
  });
});
