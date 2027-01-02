// TESTS AND PLAYWRIGHT ONLY (never built): the seed. It sets the database up
// as the world's own people would, through core's audited functions and
// every check they make: the owner creates each guild and maps its Guild
// Leader role, the guild leader maps the Officer role and seeds E5's pool.
import { randomUUID } from "node:crypto";
import { characterNameKey } from "@ready-check/core/characters.js";
import type { MemberDirectory } from "@ready-check/core/accessControl.js";
import { prisma } from "@ready-check/core/db.js";
import { createGuild, recordSetupStep } from "@ready-check/core/guilds.js";
import { mapGuildRole } from "@ready-check/core/guildRoles.js";
import { personForDiscordUser } from "@ready-check/core/sessions.js";
import { seedGuild } from "@ready-check/core/seed.js";
import { SEED_PLAN } from "@ready-check/core/seedPool.js";
import { addToTeam, removeTeam } from "@ready-check/core/teams.js";
import { addWeeklyNight, addWeeklyRaid, syncTeam } from "@ready-check/core/raidNights.js";
import { DateTime } from "luxon";
import { lineupSheet, saveLineup, SUB_GROUP } from "@ready-check/core/lineups.js";
import { declineRequest, requestToJoin, withdrawRequest } from "@ready-check/core/joins.js";
import { ALLOWED_SERVER_IDS, GUILD, PEOPLE, ROLE, SERVER, seedDiscordId, type Who } from "./world.js";

export type Seeded = { guildIds: { main: string; second: string }; personIds: Record<Who, string> };

/** Empties the site's tables (never the audit log, which the app's user can't change) and seeds again. */
export async function resetAndSeed(directory: MemberDirectory): Promise<Seeded> {
  await emptyAll();
  return seed(directory);
}

/** No guilds, teams or people at all: a server owner's first visit. */
export async function emptyAll(): Promise<void> {
  await prisma.$transaction([
    prisma.session.deleteMany(),
    prisma.guildCharacterNote.deleteMany(),
    prisma.rosterCharacter.deleteMany(),
    prisma.teamMember.deleteMany(),
    prisma.team.deleteMany(),
    prisma.guildMember.deleteMany(),
    prisma.guildRole.deleteMany(),
    prisma.guild.deleteMany(),
    prisma.characterSpec.deleteMany(),
    prisma.character.deleteMany(),
    prisma.person.deleteMany(),
  ]);
}

/** The world's guilds and mappings; run on an empty database (resetAndSeed). */
export async function seed(directory: MemberDirectory): Promise<Seeded> {
  const personIds = {} as Record<Who, string>;
  for (const [who, p] of Object.entries(PEOPLE) as [Who, (typeof PEOPLE)[Who]][]) {
    personIds[who] = (await personForDiscordUser({ id: p.discordId, username: p.name, globalName: p.name })).id;
  }
  const as = (who: Who) => ({ kind: "person" as const, person: { id: personIds[who], discordId: PEOPLE[who].discordId } });
  const options = { allowedServerIds: ALLOWED_SERVER_IDS };

  const main = await createGuild(directory, as("owner"), GUILD.main, options);
  await mapGuildRole(directory, as("owner"), { guildId: main.id, roleId: ROLE.leader, level: "GUILD_LEADER" });
  await mapGuildRole(directory, as("leader"), { guildId: main.id, roleId: ROLE.officer, level: "OFFICER" });

  // E5: the realistic pool in the main guild, as the guild leader seeds it,
  // as ordinary people (the step checks this is a local test database).
  await seedGuild(directory, as("leader") as never, { guildId: main.id, serverId: SERVER.main, mode: { kind: "testWorld", discordIdFor: seedDiscordId } });

  const second = await createGuild(directory, as("owner"), GUILD.second, options);
  await mapGuildRole(directory, as("owner"), { guildId: second.id, roleId: ROLE.secondLeader, level: "GUILD_LEADER" });

  // Both guilds have been through the wizard, so setup carries on at Done (a test starts a new guild for the rest).
  await recordSetupStep(directory, as("leader"), main.id, "done");
  await recordSetupStep(directory, as("owner"), second.id, "done");

  return { guildIds: { main: main.id, second: second.id }, personIds };
}

/** E6.1: the leader places the first seeded member with no live place on Alt Raid, as Raider, with every live character. */
export async function placeOnAltRaid(directory: MemberDirectory): Promise<void> {
  const leader = await prisma.person.findUniqueOrThrow({ where: { discordId: PEOPLE.leader.discordId } });
  const team = await prisma.team.findFirstOrThrow({ where: { name: "Alt Raid", removedAt: null, guild: { serverId: SERVER.main } } });
  const keys = SEED_PLAN.filter((p) => p.status === "APPROVED" && p.places.every((pl) => pl.ended) && !p.leftDiscord).map((p) => seedDiscordId(p.key));
  const person = await prisma.person.findFirstOrThrow({ where: { discordId: { in: keys }, teamMembers: { none: { endedAt: null } } }, include: { characters: { where: { removedAt: null }, orderBy: { createdAt: "asc" } } } });
  const ids = person.characters.map((c) => c.id);
  await addToTeam(directory, { kind: "person", person: { id: leader.id, discordId: leader.discordId } }, { teamId: team.id, personId: person.id, type: "RAIDER", characterIds: ids, mainId: ids[0] });
}

/** Option B: the guild leader removes Alt Raid, as if from Discord (teams changing under an open Approve panel). */
export async function removeAltRaid(directory: MemberDirectory): Promise<void> {
  const leader = await prisma.person.findUniqueOrThrow({ where: { discordId: PEOPLE.leader.discordId } });
  const team = await prisma.team.findFirstOrThrow({ where: { name: "Alt Raid", removedAt: null, guild: { serverId: SERVER.main } } });
  await removeTeam(directory, { kind: "person", person: { id: leader.id, discordId: leader.discordId } }, team.id);
}

/** E6.3: the guild leader declines the oldest waiting request, as if from Discord (a decision made elsewhere). */
export async function declineOldest(directory: MemberDirectory): Promise<void> {
  const leader = await prisma.person.findUniqueOrThrow({ where: { discordId: PEOPLE.leader.discordId } });
  const oldest = await prisma.guildMember.findFirstOrThrow({
    where: { status: "PENDING", guild: { serverId: SERVER.main } },
    orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
  });
  await declineRequest(directory, { kind: "person", person: { id: leader.id, discordId: leader.discordId } }, { memberId: oldest.id, requestedAt: oldest.requestedAt, askAgain: "week" });
}

/** E6.3: the oldest waiting person withdraws and asks again at once, as if from Discord (a replaced request). */
export async function reaskOldest(directory: MemberDirectory): Promise<void> {
  const oldest = await prisma.guildMember.findFirstOrThrow({
    where: { status: "PENDING", guild: { serverId: SERVER.main } },
    orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
    include: { person: true },
  });
  const actor = { kind: "person" as const, person: { id: oldest.person.id, discordId: oldest.person.discordId } };
  await withdrawRequest(directory, actor, oldest.guildId);
  // A later millisecond, so the new request can't share the old one's time.
  await new Promise((r) => setTimeout(r, 5));
  await requestToJoin(directory, actor, { guildId: oldest.guildId, fromServerId: SERVER.main, commitment: oldest.commitment });
}

/** View as: three test people in the main guild, as /ghosts makes them: an Officer-marked one, a Raider and a Trial on Main Raid. */
export async function addTestPeople(): Promise<string[]> {
  const guild = await prisma.guild.findFirstOrThrow({ where: { serverId: SERVER.main }, orderBy: { createdAt: "asc" } });
  const team = await prisma.team.findFirstOrThrow({ where: { guildId: guild.id, name: "Main Raid", removedAt: null } });
  const people = [
    { first: "Morwen", last: "Ashveil", cls: "PRIEST", type: "RAIDER", officer: false },
    { first: "Tavish", last: "Brightwater", cls: "WARRIOR", type: "TRIAL", officer: false },
    { first: "Isolde", last: "Fennmark", cls: "MAGE", type: "RAIDER", officer: true },
  ] as const;
  const ids: string[] = [];
  for (const p of people) {
    const discordId = `ghost:${randomUUID()}`;
    const person = await prisma.person.create({ data: { discordId, displayName: p.first, isTest: true } });
    const character = await prisma.character.create({ data: { personId: person.id, firstName: p.first, lastName: p.last, nameKey: characterNameKey(p.first, p.last), class: p.cls } });
    await prisma.characterSpec.create({ data: { characterId: character.id, slot: "MAIN", spec: p.cls === "PRIEST" ? "Holy" : p.cls === "WARRIOR" ? "Protection" : "Frost", role: p.cls === "PRIEST" ? "HEALER" : p.cls === "WARRIOR" ? "TANK" : "DAMAGE" } });
    await prisma.guildMember.create({ data: { guildId: guild.id, personId: person.id, status: "APPROVED", commitment: "EVERY_RAID", testOfficer: p.officer } });
    const place = await prisma.teamMember.create({ data: { teamId: team.id, personId: person.id, addedById: person.id, type: p.type } });
    await prisma.rosterCharacter.create({ data: { teamMemberId: place.id, teamId: team.id, personId: person.id, guildId: guild.id, characterId: character.id, isMain: true } });
    ids.push(discordId);
  }
  return ids;
}

/**
 * Main Raid halfway through its lockout, whatever today is: last night's
 * Onyxia's Lair and two Hyjal Summits are over with nothing filled in, and two
 * Barrow Deeps are the night after tomorrow. The guild's reset moves to three
 * days ago so both stay in one lockout. Two lockouts before it had the same.
 */
export async function lockoutUnderWay(directory: MemberDirectory): Promise<void> {
  const leader = await prisma.person.findUniqueOrThrow({ where: { discordId: PEOPLE.leader.discordId } });
  const actor = { kind: "person" as const, person: { id: leader.id, discordId: leader.discordId } };
  const team = await prisma.team.findFirstOrThrow({ where: { name: "Main Raid", removedAt: null, guild: { serverId: SERVER.main } }, include: { guild: true } });
  const now = DateTime.now().setZone(team.guild.timezone);
  await prisma.guild.update({ where: { id: team.guildId }, data: { resetWeekday: now.minus({ days: 3 }).weekday, resetHour: 0, resetMinute: 0, resetTimezone: team.guild.timezone } });
  for (const [day, raids] of [[now.minus({ days: 1 }), ["ONY", "HYJAL", "HYJAL"]], [now.plus({ days: 2 }), ["BARROW", "BARROW"]]] as const) {
    const night = await addWeeklyNight(directory, actor, { teamId: team.id, weekday: day.weekday, hour: 20, minute: 0 });
    for (const instance of raids) await addWeeklyRaid(directory, actor, { teamNightId: night.id, instance });
  }
  await syncTeam(team.id, now.minus({ days: 16 }).toJSDate());
}

/**
 * The lockout under way, and an Optional night two days ago with one Barrow Deeps, which 12 of Main Raid signed up
 * for (the started-night page's Optional pictures).
 */
export async function optionalUnderWay(directory: MemberDirectory): Promise<void> {
  await lockoutUnderWay(directory);
  const leader = await prisma.person.findUniqueOrThrow({ where: { discordId: PEOPLE.leader.discordId } });
  const actor = { kind: "person" as const, person: { id: leader.id, discordId: leader.discordId } };
  const team = await prisma.team.findFirstOrThrow({ where: { name: "Main Raid", removedAt: null, guild: { serverId: SERVER.main } }, include: { guild: true } });
  const now = DateTime.now().setZone(team.guild.timezone);
  const day = now.minus({ days: 2 });
  const weekly = await addWeeklyNight(directory, actor, { teamId: team.id, weekday: day.weekday, hour: 19, minute: 0 });
  await addWeeklyRaid(directory, actor, { teamNightId: weekly.id, instance: "BARROW" });
  await syncTeam(team.id, now.minus({ days: 16 }).toJSDate());
  const night = await prisma.raidNight.findFirstOrThrow({ where: { teamNightId: weekly.id, startsAt: { lte: now.toJSDate(), gte: now.minus({ days: 3 }).toJSDate() } } });
  await prisma.raidNight.update({ where: { id: night.id }, data: { kind: "OFF_NIGHT" } });
  const places = await prisma.teamMember.findMany({ where: { teamId: team.id, endedAt: null }, orderBy: { id: "asc" }, take: 12, select: { personId: true } });
  await prisma.signUp.createMany({ data: places.map((p) => ({ guildId: team.guildId, teamId: team.id, raidNightId: night.id, personId: p.personId, createdAt: now.minus({ days: 3 }).toJSDate() })) });
  // Published the day before: nine of them in the lineup and one sub, so a no-show or excused among them counts.
  const before = new Date(night.startsAt.getTime() - 24 * 3600_000);
  const sheet = await lineupSheet(directory, actor, { raidNightId: night.id }, before);
  const raidId = sheet.raids[0]!.id;
  const members = await prisma.guildMember.findMany({ where: { guildId: team.guildId, personId: { in: places.map((p) => p.personId) } }, select: { id: true, personId: true } });
  const keyOf = (personId: string) => members.find((m) => m.personId === personId)!.id;
  const spots = [
    ...places.slice(0, 9).map((p, i) => ({ raidId, group: 1 + Math.floor(i / 5), slot: (i % 5) + 1, key: keyOf(p.personId), spec: "MAIN" })),
    { raidId, group: SUB_GROUP, slot: 1, key: keyOf(places[9]!.personId), spec: "MAIN" },
  ];
  await saveLineup(directory, actor, { raidNightId: night.id, version: sheet.version, order: [raidId], spots, publishRaids: [raidId] }, before);
}
