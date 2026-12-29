// Piece 4: /ghosts seed with every switch off looks like launch day: one
// team, one character each, no Freelancers; a remove and a new seed leave
// the guild with its one team, and never touch a team a real person made.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { setFeatures } from "@ready-check/core/features.js";
import { removeGhosts } from "@ready-check/core/ghosts.js";
import { seedGuild } from "@ready-check/core/seed.js";
import { resetJoinAttempts } from "@ready-check/core/joins.js";
import type { Guild, Person } from "@ready-check/core/generated/prisma/client.js";
import { makeForeverTeam, makeGuild, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const STAGING = { GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "staging" };
const SERVER = "111111111111111111";
let directory: FakeDirectory;
let guild: Guild;
let officer: Person;
const as = (person: Person): Actor => ({ kind: "person", person });

beforeEach(async () => {
  await resetForever();
  resetJoinAttempts();
  officer = await makePerson({ discordId: "920000000000000010", displayName: "officer" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend" });
  await makeGuildRole(guild, officer, { roleId: "502", level: "OFFICER" });
  directory = new FakeDirectory().join(SERVER, officer.discordId, ["502"]);
  setFeatures({ freelancers: false, multipleGuilds: false, multipleTeams: false, alts: false });
});
afterEach(() => setFeatures());

describe("/ghosts seed with every switch off", () => {
  it("puts everyone on the guild's one team with one character, and nobody freelances", async () => {
    const team = await makeForeverTeam(guild, { name: "Ascend" });
    await seedGuild(directory, as(officer), { guildId: guild.id, serverId: SERVER }, STAGING);
    expect((await prisma.team.findMany({ where: { guildId: guild.id } })).map((t) => t.id)).toEqual([team.id]);
    expect(await prisma.guildFreelancer.count()).toBe(0);
    expect(await prisma.guildMember.count({ where: { commitment: "WHEN_FREE" } })).toBe(0);
    const people = await prisma.person.findMany({ where: { isTest: true }, include: { characters: true } });
    expect(people.length).toBeGreaterThan(50);
    expect(people.every((p) => p.characters.length === 1)).toBe(true);
    expect(await prisma.rosterCharacter.count({ where: { endedAt: null, isMain: false } })).toBe(0);
    expect(await prisma.teamMember.count({ where: { teamId: team.id, endedAt: null } })).toBeGreaterThan(30);
  });

  it("a remove and a new seed leave the guild with its one team, and the owner's team stays", async () => {
    const owners = await makeForeverTeam(guild, { name: "Ascend" });
    await seedGuild(directory, as(officer), { guildId: guild.id, serverId: SERVER }, STAGING);
    await removeGhosts(directory, as(officer), { guildId: guild.id }, STAGING);
    await seedGuild(directory, as(officer), { guildId: guild.id, serverId: SERVER }, STAGING);
    const live = await prisma.team.findMany({ where: { guildId: guild.id, removedAt: null } });
    expect(live.map((t) => t.id)).toEqual([owners.id]);
  });

  it("with no team at all, makes Main Raid, and a remove leaves it (the guild's one team)", async () => {
    await seedGuild(directory, as(officer), { guildId: guild.id, serverId: SERVER }, STAGING);
    await removeGhosts(directory, as(officer), { guildId: guild.id }, STAGING);
    await seedGuild(directory, as(officer), { guildId: guild.id, serverId: SERVER }, STAGING);
    expect((await prisma.team.findMany({ where: { guildId: guild.id, removedAt: null } })).map((t) => t.name)).toEqual(["Main Raid"]);
  });
});
