import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { GhostsNotAllowed, LeaderRoleNotHeld, serverTestGuild, setUpTestGuild } from "@ready-check/core/ghosts.js";
import { makeForeverTeam, makeGuild, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";
import { PRODUCTION, STAGING } from "./setup.js";

// /ghosts setup gives ghosts somewhere to go in the guild the ghost
// commands use (the server's oldest), never a second "Test Guild" beside it.

const SERVER = "server-setup";
const LEADER_ROLE = "role-leader";
const OTHER_ROLE = "role-other";

let directory: FakeDirectory;
let asOwner: Actor;
let ownerId: string;

beforeEach(async () => {
  await resetForever();
  const owner = await makePerson({ discordId: "200000000000000001", displayName: "Owner" });
  ownerId = owner.id;
  directory = new FakeDirectory();
  directory
    .setOwner(SERVER, owner.discordId)
    .defineRole(SERVER, LEADER_ROLE)
    .defineRole(SERVER, OTHER_ROLE)
    .join(SERVER, owner.discordId, [LEADER_ROLE, OTHER_ROLE]);
  asOwner = { kind: "person", person: owner };
});

const setUp = (leaderRoleId = LEADER_ROLE, env = STAGING) => setUpTestGuild(directory, asOwner, { serverId: SERVER, leaderRoleId }, env);
const roles = (guildId: string) => prisma.guildRole.findMany({ where: { guildId }, select: { roleId: true, level: true } });

describe("/ghosts setup", () => {
  it("adds Test Team to the server's own guild, whatever its name, and makes no second guild", async () => {
    const mine = await makeGuild({ serverId: SERVER, name: "Gitch's Guild" });
    const done = await setUp();

    expect(done).toMatchObject({ guildId: mine.id, guildName: "Gitch's Guild", teamName: "Test Team", madeGuild: false, madeTeam: true });
    expect(await prisma.guild.count({ where: { serverId: SERVER } })).toBe(1);
    const guild = await serverTestGuild(SERVER);
    expect(guild?.teams.map((t) => t.name)).toEqual(["Test Team"]);
    expect(await prisma.auditLog.count({ where: { action: "team.create", guildId: mine.id } })).toBe(1);
  });

  it("uses the oldest guild when the server has several, as /ghosts add does", async () => {
    const oldest = await makeGuild({ serverId: SERVER, name: "First", createdAt: new Date("2026-01-01") });
    await makeGuild({ serverId: SERVER, name: "Test Guild", createdAt: new Date("2026-06-01") });
    const done = await setUp();
    expect(done.guildId).toBe(oldest.id);
    expect((await serverTestGuild(SERVER))?.id).toBe(oldest.id);
  });

  it("leaves a guild that already has a team as it is, and doesn't map the role again", async () => {
    const owner = await prisma.person.findUniqueOrThrow({ where: { id: ownerId } });
    const mine = await makeGuild({ serverId: SERVER, name: "Mine" });
    await makeGuildRole(mine, owner, { roleId: LEADER_ROLE, level: "GUILD_LEADER" });
    const team = await makeForeverTeam(mine, { name: "Main Raid" });

    const done = await setUp(OTHER_ROLE);
    expect(done).toMatchObject({ teamId: team.id, teamName: "Main Raid", madeGuild: false, madeTeam: false });
    expect(await roles(mine.id)).toEqual([{ roleId: LEADER_ROLE, level: "GUILD_LEADER" }]);
  });

  it("skips a removed team and adds Test Team", async () => {
    const owner = await prisma.person.findUniqueOrThrow({ where: { id: ownerId } });
    const mine = await makeGuild({ serverId: SERVER, name: "Mine" });
    await makeGuildRole(mine, owner, { roleId: LEADER_ROLE, level: "GUILD_LEADER" });
    await makeForeverTeam(mine, { name: "Old", removedAt: new Date() });
    const done = await setUp();
    expect(done).toMatchObject({ teamName: "Test Team", madeTeam: true });
  });

  it("maps the leader role on an existing guild only when the owner can't manage teams yet", async () => {
    const mine = await makeGuild({ serverId: SERVER, name: "Mine" });
    await setUp();
    expect(await roles(mine.id)).toEqual([{ roleId: LEADER_ROLE, level: "GUILD_LEADER" }]);
  });

  it("makes Test Guild and Test Team when the server has no guild", async () => {
    const done = await setUp();
    expect(done).toMatchObject({ guildName: "Test Guild", teamName: "Test Team", madeGuild: true, madeTeam: true });
    expect(await roles(done.guildId)).toEqual([{ roleId: LEADER_ROLE, level: "GUILD_LEADER" }]);
  });

  it("does nothing the second time", async () => {
    const first = await setUp();
    const second = await setUp();
    expect(second).toMatchObject({ guildId: first.guildId, teamId: first.teamId, madeGuild: false, madeTeam: false });
    expect(await prisma.team.count()).toBe(1);
  });

  it("refuses a role they don't hold before saving anything", async () => {
    directory.defineRole(SERVER, "role-not-held");
    const mine = await makeGuild({ serverId: SERVER, name: "Mine" });
    await expect(setUp("role-not-held")).rejects.toBeInstanceOf(LeaderRoleNotHeld);
    expect(await roles(mine.id)).toEqual([]);
    expect(await prisma.team.count()).toBe(0);
    expect(await prisma.guild.count()).toBe(1);
  });

  it("is refused outside staging", async () => {
    await expect(setUp(LEADER_ROLE, PRODUCTION)).rejects.toBeInstanceOf(GhostsNotAllowed);
    expect(await prisma.guild.count()).toBe(0);
  });
});
