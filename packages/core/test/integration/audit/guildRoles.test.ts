import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { RoleNotMappable, mapGuildRole, unmapGuildRole } from "@ready-check/core/guildRoles.js";
import type { Guild, Person } from "@ready-check/core/generated/prisma/client.js";
import { makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

// C3 task 7: mapping and unmapping guild roles, with the guard (no
// @everyone, no bot-managed role, none at or above the bot's own top role)
// and one audit row per change. Who may do it is C2's: guild leaders map
// both levels, the server owner only the guild leader level, officers
// neither.

const SERVER = "server-1";
const BOT_TOP = 50;

/** The member cache, plus the role facts the guard needs. */
class RoleDirectory extends FakeDirectory {
  private facts = new Map<string, { managed: boolean; everyone: boolean; position: number }>();
  describeRole(roleId: string, facts: Partial<{ managed: boolean; everyone: boolean; position: number }> = {}): this {
    this.facts.set(roleId, { managed: false, everyone: false, position: 10, ...facts });
    return this;
  }
  forgetRole(roleId: string): this {
    this.facts.delete(roleId);
    return this;
  }
  role(_serverId: string, roleId: string) {
    return this.facts.get(roleId);
  }
  botTopPosition(_serverId: string) {
    return BOT_TOP;
  }
}

let directory: RoleDirectory;
let guild: Guild;
let leader: Person;
let officer: Person;
let owner: Person;
let member: Person;
const as = (person: Person): Actor => ({ kind: "person", person });

beforeEach(async () => {
  await resetForever();
  leader = await makePerson({ discordId: "leader" });
  officer = await makePerson({ discordId: "officer" });
  owner = await makePerson({ discordId: "owner" });
  member = await makePerson({ discordId: "member" });
  guild = await makeGuild({ serverId: SERVER });
  await makeGuildRole(guild, leader, { roleId: "role-leader", level: "GUILD_LEADER" });
  await makeGuildRole(guild, leader, { roleId: "role-officer", level: "OFFICER" });
  for (const p of [leader, officer, member]) await makeGuildMember(guild, p);

  directory = new RoleDirectory();
  directory
    .join(SERVER, leader.discordId, ["role-leader"])
    .join(SERVER, officer.discordId, ["role-officer"])
    .join(SERVER, member.discordId)
    .join(SERVER, owner.discordId)
    .setOwner(SERVER, owner.discordId);
  directory
    .describeRole("role-leader", { position: 40 })
    .describeRole("role-officer", { position: 30 })
    .describeRole("role-raid-lead", { position: 20 })
    .describeRole("role-council", { position: 25 })
    .describeRole("role-everyone", { everyone: true, position: 0 })
    .describeRole("role-bot", { managed: true, position: 5 })
    .describeRole("role-above", { position: BOT_TOP + 1 })
    .describeRole("role-bots-own", { position: BOT_TOP });
});

const mapped = () => prisma.guildRole.findMany({ where: { guildId: guild.id }, orderBy: { roleId: "asc" } });
const audits = () => prisma.auditLog.findMany({ orderBy: { at: "asc" } });

async function refusalOf(run: Promise<unknown>) {
  return run.then(
    () => undefined,
    (e: unknown) => e,
  );
}

describe("mapping a role", () => {
  it("adds the mapping and one audit row naming who did it", async () => {
    await mapGuildRole(directory, as(leader), { guildId: guild.id, roleId: "role-raid-lead", level: "OFFICER" });

    const row = (await mapped()).find((r) => r.roleId === "role-raid-lead");
    expect(row).toMatchObject({ level: "OFFICER", mappedById: leader.id });
    const [log, ...others] = await audits();
    expect(others).toEqual([]);
    expect(log).toMatchObject({ action: "guild.mapRole", guildId: guild.id, actor: "PERSON", actorPersonId: leader.id });
    expect(log.targetIds).toContain(row!.id);
    expect(JSON.stringify(log.change)).toContain("role-raid-lead");
  });

  it("lets the server owner map a guild leader role, and nothing else", async () => {
    await mapGuildRole(directory, as(owner), { guildId: guild.id, roleId: "role-council", level: "GUILD_LEADER" });
    expect((await mapped()).find((r) => r.roleId === "role-council")?.level).toBe("GUILD_LEADER");
    expect(await refusalOf(mapGuildRole(directory, as(owner), { guildId: guild.id, roleId: "role-raid-lead", level: "OFFICER" }))).toBeInstanceOf(
      AccessDenied,
    );
  });

  it.each([
    ["an officer", () => officer, "OFFICER"],
    ["an officer", () => officer, "GUILD_LEADER"],
    ["a member", () => member, "OFFICER"],
  ] as const)("is refused for %s (%s level)", async (_who, person, level) => {
    const error = await refusalOf(mapGuildRole(directory, as(person()), { guildId: guild.id, roleId: "role-raid-lead", level }));
    expect(error).toBeInstanceOf(AccessDenied);
    expect(await mapped()).toHaveLength(2);
    expect(await audits()).toEqual([]);
  });

  it("is refused for the agent, even acting for the guild leader", async () => {
    const error = await refusalOf(
      mapGuildRole(directory, { kind: "agent", officer: leader }, { guildId: guild.id, roleId: "role-raid-lead", level: "OFFICER" }),
    );
    expect(error).toBeInstanceOf(AccessDenied);
    expect(await audits()).toEqual([]);
  });

  it.each([
    ["@everyone", "role-everyone", "everyone"],
    ["a bot-managed role", "role-bot", "managed"],
    ["a role the server doesn't have", "role-gone", "missing"],
  ] as const)("refuses %s, writing nothing", async (_what, roleId, reason) => {
    for (const level of ["OFFICER", "GUILD_LEADER"] as const) {
      const error = await refusalOf(mapGuildRole(directory, as(leader), { guildId: guild.id, roleId, level }));
      expect(error, level).toBeInstanceOf(RoleNotMappable);
      expect((error as RoleNotMappable).reason, level).toBe(reason);
    }
    expect(await mapped()).toHaveLength(2);
    expect(await audits()).toEqual([]);
  });

  it("maps a role above the bot's, since the bot only reads these roles", async () => {
    // Decided 2026-12-23: position matters only for a role the bot hands out.
    for (const roleId of ["role-above", "role-bots-own"]) {
      await mapGuildRole(directory, as(leader), { guildId: guild.id, roleId, level: "OFFICER" });
    }
    expect(await mapped()).toHaveLength(4);
  });

  it("refuses a guild leader of another guild on the same server", async () => {
    const other = await makeGuild({ serverId: SERVER, name: "Other" });
    const otherLeader = await makePerson({ discordId: "other-leader" });
    await makeGuildRole(other, otherLeader, { roleId: "role-other-leader", level: "GUILD_LEADER" });
    directory.join(SERVER, otherLeader.discordId, ["role-other-leader"]).describeRole("role-other-leader", { position: 35 });
    const error = await refusalOf(
      mapGuildRole(directory, as(otherLeader), { guildId: guild.id, roleId: "role-raid-lead", level: "OFFICER" }),
    );
    expect(error).toBeInstanceOf(AccessDenied);
  });
});

describe("unmapping a role", () => {
  it("removes the mapping and writes one audit row", async () => {
    const [, officerRole] = await mapped();
    expect(officerRole.roleId).toBe("role-officer");
    await unmapGuildRole(directory, as(leader), { guildId: guild.id, roleId: "role-officer" });

    expect((await mapped()).map((r) => r.roleId)).toEqual(["role-leader"]);
    const [log, ...others] = await audits();
    expect(others).toEqual([]);
    expect(log).toMatchObject({ action: "guild.unmapRole", guildId: guild.id, actor: "PERSON", actorPersonId: leader.id });
    expect(log.targetIds).toContain(officerRole.id);
  });

  it("of a guild leader role is allowed for the server owner, but an officer role isn't", async () => {
    await unmapGuildRole(directory, as(owner), { guildId: guild.id, roleId: "role-leader" });
    expect((await mapped()).map((r) => r.roleId)).toEqual(["role-officer"]);
    expect(await refusalOf(unmapGuildRole(directory, as(owner), { guildId: guild.id, roleId: "role-officer" }))).toBeInstanceOf(
      AccessDenied,
    );
  });

  it("is refused for an officer, leaving the mapping and writing nothing", async () => {
    const error = await refusalOf(unmapGuildRole(directory, as(officer), { guildId: guild.id, roleId: "role-officer" }));
    expect(error).toBeInstanceOf(AccessDenied);
    expect(await mapped()).toHaveLength(2);
    expect(await audits()).toEqual([]);
  });

  it("works for a role Discord has since deleted, so a stale mapping can be cleaned up", async () => {
    await mapGuildRole(directory, as(leader), { guildId: guild.id, roleId: "role-raid-lead", level: "OFFICER" });
    directory.forgetRole("role-raid-lead");
    await unmapGuildRole(directory, as(leader), { guildId: guild.id, roleId: "role-raid-lead" });
    expect((await mapped()).map((r) => r.roleId)).not.toContain("role-raid-lead");
  });
});
