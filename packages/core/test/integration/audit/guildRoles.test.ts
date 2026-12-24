import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { MappingConflict, RoleNotMappable, mapGuildRole, unmapGuildRole } from "@ready-check/core/guildRoles.js";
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
    await unmapGuildRole(directory, as(leader), { guildId: guild.id, roleId: "role-officer", level: "OFFICER" });

    expect((await mapped()).map((r) => r.roleId)).toEqual(["role-leader"]);
    const [log, ...others] = await audits();
    expect(others).toEqual([]);
    expect(log).toMatchObject({ action: "guild.unmapRole", guildId: guild.id, actor: "PERSON", actorPersonId: leader.id });
    expect(log.targetIds).toContain(officerRole.id);
  });

  it("of a guild leader role is allowed for the server owner, but an officer role isn't", async () => {
    await unmapGuildRole(directory, as(owner), { guildId: guild.id, roleId: "role-leader", level: "GUILD_LEADER" });
    expect((await mapped()).map((r) => r.roleId)).toEqual(["role-officer"]);
    expect(await refusalOf(unmapGuildRole(directory, as(owner), { guildId: guild.id, roleId: "role-officer", level: "OFFICER" }))).toBeInstanceOf(
      AccessDenied,
    );
  });

  it("is refused for an officer, leaving the mapping and writing nothing", async () => {
    const error = await refusalOf(unmapGuildRole(directory, as(officer), { guildId: guild.id, roleId: "role-officer", level: "OFFICER" }));
    expect(error).toBeInstanceOf(AccessDenied);
    expect(await mapped()).toHaveLength(2);
    expect(await audits()).toEqual([]);
  });

  it("works for a role Discord has since deleted, so a stale mapping can be cleaned up", async () => {
    await mapGuildRole(directory, as(leader), { guildId: guild.id, roleId: "role-raid-lead", level: "OFFICER" });
    directory.forgetRole("role-raid-lead");
    await unmapGuildRole(directory, as(leader), { guildId: guild.id, roleId: "role-raid-lead", level: "OFFICER" });
    expect((await mapped()).map((r) => r.roleId)).not.toContain("role-raid-lead");
  });
});

describe("unmapping by level (D5)", () => {
  it("leaves a mapping at the other level alone: a no-op, with no holders and no audit row", async () => {
    const holders = await unmapGuildRole(directory, as(leader), { guildId: guild.id, roleId: "role-officer", level: "GUILD_LEADER" });
    expect(holders).toEqual([]);
    expect((await mapped()).map((r) => r.roleId)).toEqual(["role-leader", "role-officer"]);
    expect(await audits()).toEqual([]);
  });

  it("is still authorized for the level asked, even when nothing is mapped at it", async () => {
    // The owner may unmap leader roles: a no-op on an officer mapping.
    await unmapGuildRole(directory, as(owner), { guildId: guild.id, roleId: "role-officer", level: "GUILD_LEADER" });
    // An officer may not, at either level.
    for (const level of ["GUILD_LEADER", "OFFICER"] as const) {
      expect(await refusalOf(unmapGuildRole(directory, as(officer), { guildId: guild.id, roleId: "role-nothing", level }))).toBeInstanceOf(
        AccessDenied,
      );
    }
    // And the owner can't unmap officer roles, mapped or not.
    expect(await refusalOf(unmapGuildRole(directory, as(owner), { guildId: guild.id, roleId: "role-nothing", level: "OFFICER" }))).toBeInstanceOf(
      AccessDenied,
    );
  });

  it("is idempotent: a second unmap does nothing and writes no second audit row", async () => {
    await unmapGuildRole(directory, as(leader), { guildId: guild.id, roleId: "role-officer", level: "OFFICER" });
    const again = await unmapGuildRole(directory, as(leader), { guildId: guild.id, roleId: "role-officer", level: "OFFICER" });
    expect(again).toEqual([]);
    expect(await audits()).toHaveLength(1);
  });

  it("returns the person ids of the role's holders, for ending their sessions", async () => {
    const holders = await unmapGuildRole(directory, as(leader), { guildId: guild.id, roleId: "role-officer", level: "OFFICER" });
    expect(holders).toEqual([officer.id]);
  });

  it("returns only holders with a Person, never ghosts", async () => {
    directory.join(SERVER, "unknown-discord-user", ["role-officer"]).join(SERVER, "ghost:00000000-0000-4000-8000-000000000001", ["role-officer"]);
    const holders = await unmapGuildRole(directory, as(leader), { guildId: guild.id, roleId: "role-officer", level: "OFFICER" });
    expect(holders).toEqual([officer.id]);
  });

  it("refuses a guild that doesn't exist with AccessDenied, never a database error", async () => {
    const missing = "00000000-0000-4000-8000-000000000999";
    for (const level of ["GUILD_LEADER", "OFFICER"] as const) {
      expect(await refusalOf(unmapGuildRole(directory, as(leader), { guildId: missing, roleId: "role-officer", level }))).toBeInstanceOf(
        AccessDenied,
      );
      expect(await refusalOf(mapGuildRole(directory, as(leader), { guildId: missing, roleId: "role-raid-lead", level }))).toBeInstanceOf(
        AccessDenied,
      );
    }
  });
});

describe("mapping again and racing (D5)", () => {
  it("is idempotent: mapping the same role at the same level writes no audit row", async () => {
    const before = (await mapped()).find((r) => r.roleId === "role-officer");
    const row = await mapGuildRole(directory, as(leader), { guildId: guild.id, roleId: "role-officer", level: "OFFICER" });
    expect(row.id).toBe(before!.id);
    expect(await audits()).toEqual([]);
  });

  it("a move needs both rights: the owner can't move an officer role up to leader", async () => {
    expect(
      await refusalOf(mapGuildRole(directory, as(owner), { guildId: guild.id, roleId: "role-officer", level: "GUILD_LEADER" })),
    ).toBeInstanceOf(AccessDenied);
    expect((await mapped()).find((r) => r.roleId === "role-officer")?.level).toBe("OFFICER");
  });

  it("two people mapping the same role at the same level at once both get the one row", async () => {
    const [a, b] = await Promise.all([
      mapGuildRole(directory, as(leader), { guildId: guild.id, roleId: "role-raid-lead", level: "OFFICER" }),
      mapGuildRole(directory, as(leader), { guildId: guild.id, roleId: "role-raid-lead", level: "OFFICER" }),
    ]);
    expect(a.id).toBe(b.id);
    expect((await mapped()).filter((r) => r.roleId === "role-raid-lead")).toHaveLength(1);
    expect((await audits()).filter((l) => l.action === "guild.mapRole")).toHaveLength(1);
  });

  it("two people mapping it at different levels at once: one wins, the other gets MappingConflict", async () => {
    const results = await Promise.allSettled([
      mapGuildRole(directory, as(leader), { guildId: guild.id, roleId: "role-raid-lead", level: "OFFICER" }),
      mapGuildRole(directory, as(leader), { guildId: guild.id, roleId: "role-raid-lead", level: "GUILD_LEADER" }),
    ]);
    const rows = (await mapped()).filter((r) => r.roleId === "role-raid-lead");
    expect(rows).toHaveLength(1);
    const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    // Either they serialized (a move, both fine) or one lost the race.
    for (const f of failed) expect(f.reason).toBeInstanceOf(MappingConflict);
    const won = results.filter((r) => r.status === "fulfilled") as PromiseFulfilledResult<{ level: string }>[];
    expect(won.length).toBeGreaterThan(0);
    if (failed.length === 1) expect(won[0]!.value.level).toBe(rows[0]!.level);
  });

  it("many concurrent maps of one role never overwrite or leave two rows", async () => {
    const levels = ["OFFICER", "GUILD_LEADER", "OFFICER", "GUILD_LEADER", "OFFICER", "OFFICER"] as const;
    const results = await Promise.allSettled(
      levels.map((level) => mapGuildRole(directory, as(leader), { guildId: guild.id, roleId: "role-council", level })),
    );
    for (const r of results) if (r.status === "rejected") expect(r.reason).toBeInstanceOf(MappingConflict);
    expect((await mapped()).filter((r) => r.roleId === "role-council")).toHaveLength(1);
  });
});
