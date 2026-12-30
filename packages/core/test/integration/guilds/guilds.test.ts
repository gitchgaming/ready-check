import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { GuildNameTaken, InvalidGuildInput, createGuild, recordSetupStep, updateGuildBasics } from "@ready-check/core/guilds.js";
import type { Guild, Person } from "@ready-check/core/generated/prisma/client.js";
import { makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

// D5: creating a guild (the server owner, in a listed server) and fixing its
// name and timezone (the owner or a guild leader). Names are trimmed, NFC,
// inner spaces collapsed, 2 to 50 code points, no control, zero-width or
// bidi characters, and unique per server ignoring case. Timezones are any
// zone Intl accepts, stored as Intl resolves them. Audited with no name in
// `change`; the name goes in AuditText.

const SERVER = "111111111111111111";
const OTHER = "222222222222222222";
const LEADER_ROLE = "501";
const OFFICER_ROLE = "502";

let directory: FakeDirectory;
let owner: Person;
let leader: Person;
let officer: Person;
let member: Person;
const as = (person: Person): Actor => ({ kind: "person", person });
const listed = { allowedServerIds: [SERVER] };
const input = (over: Partial<{ serverId: string; name: string; timezone: string }> = {}) => ({
  serverId: SERVER,
  name: "Ascend",
  timezone: "America/Chicago",
  ...over,
});

beforeEach(async () => {
  await resetForever();
  owner = await makePerson({ discordId: "900000000000000001" });
  leader = await makePerson({ discordId: "900000000000000002" });
  officer = await makePerson({ discordId: "900000000000000003" });
  member = await makePerson({ discordId: "900000000000000004" });
  directory = new FakeDirectory()
    .join(SERVER, owner.discordId)
    .setOwner(SERVER, owner.discordId)
    .join(SERVER, leader.discordId, [LEADER_ROLE])
    .join(SERVER, officer.discordId, [OFFICER_ROLE])
    .join(SERVER, member.discordId)
    .join(OTHER, owner.discordId)
    .setOwner(OTHER, owner.discordId);
});

async function refusal(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (err) {
    return err;
  }
  throw new Error("expected a refusal");
}

async function invalidField(work: Promise<unknown>): Promise<string> {
  const err = await refusal(work);
  expect(err).toBeInstanceOf(InvalidGuildInput);
  return (err as InvalidGuildInput & { field: string }).field;
}

describe("createGuild: who may", () => {
  it("lets the server owner create a guild in a listed server", async () => {
    const guild = await createGuild(directory, as(owner), input(), listed);
    expect(guild).toMatchObject({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago" });
    expect(await prisma.guild.count()).toBe(1);
  });

  it.each(["leader", "officer", "member"] as const)("refuses a %s who doesn't own the server", async (who) => {
    const person = { leader, officer, member }[who];
    expect(await refusal(createGuild(directory, as(person), input(), listed))).toBeInstanceOf(AccessDenied);
    expect(await prisma.guild.count()).toBe(0);
  });

  it("refuses an unlisted server, even to its owner", async () => {
    const err = await refusal(createGuild(directory, as(owner), input({ serverId: OTHER }), listed));
    expect(err).toBeInstanceOf(AccessDenied);
    expect((err as AccessDenied).rule).toBe("server-not-listed");
    expect(await prisma.guild.count()).toBe(0);
  });

  it("refuses when nothing is listed", async () => {
    expect(await refusal(createGuild(directory, as(owner), input(), { allowedServerIds: [] }))).toBeInstanceOf(AccessDenied);
  });

  it("refuses while the server's cache is cold", async () => {
    directory.setReady(SERVER, false);
    const err = await refusal(createGuild(directory, as(owner), input(), listed));
    expect((err as AccessDenied).rule).toBe("cache-not-ready");
  });

  it("refuses an agent and the system", async () => {
    expect(await refusal(createGuild(directory, { kind: "agent", officer: owner }, input(), listed))).toBeInstanceOf(AccessDenied);
    expect(await refusal(createGuild(directory, { kind: "system", job: "made-up-job" }, input(), listed))).toBeInstanceOf(
      AccessDenied,
    );
    expect(await prisma.guild.count()).toBe(0);
  });

  it("checks access before the input, so a stranger learns nothing from validation", async () => {
    expect(await refusal(createGuild(directory, as(member), input({ name: "x" }), listed))).toBeInstanceOf(AccessDenied);
  });
});

describe("createGuild: the name", () => {
  it.each([
    ["  Ascend  ", "Ascend"],
    ["Night   Watch", "Night Watch"],
    ["Night\u00a0 Watch", "Night Watch"],
    ["Ae", "Ae"],
    ["x".repeat(50), "x".repeat(50)],
    ["🐉".repeat(50), "🐉".repeat(50)], // 50 code points, 100 UTF-16 units
    ["Arthás", "Arthás"],
    ["Artha\u0301s", "Arthás"], // decomposed, stored NFC
  ])("stores %j as %j", async (name, stored) => {
    const guild = await createGuild(directory, as(owner), input({ name }), listed);
    expect(guild.name).toBe(stored);
    expect((await prisma.guild.findUniqueOrThrow({ where: { id: guild.id } })).name).toBe(stored);
  });

  it.each([
    ["empty", ""],
    ["blank", "    "],
    ["one letter", "A"],
    ["one letter after trimming", "  A  "],
    ["51 characters", "x".repeat(51)],
    ["51 code points", "🐉".repeat(51)],
    ["a newline", "Night\nWatch"],
    ["a tab", "Night\tWatch"],
    ["a bell", "Night\u0007Watch"],
    ["DEL", "Night\u007fWatch"],
    ["a C1 control", "Night\u0085Watch"],
    ["a zero-width space", "Night\u200bWatch"],
    ["a zero-width joiner", "Night\u200dWatch"],
    ["a right-to-left mark", "Night\u200fWatch"],
    ["a bidi override", "Night\u202eWatch"],
    ["a bidi embedding", "Night\u202aWatch"],
    ["a bidi isolate", "Night\u2066Watch"],
    ["a pop isolate", "Night\u2069Watch"],
    ["a soft hyphen", "Night\u00adWatch"],
    ["Hangul fillers", "\u3164\u3164"],
    ["marks only", "\ufe0f\ufe0f"],
    ["combining marks only", "\u0301\u0301\u0301"],
  ])("refuses %s", async (_what, name) => {
    expect(await invalidField(createGuild(directory, as(owner), input({ name }), listed))).toBe("name");
    expect(await prisma.guild.count()).toBe(0);
  });

  it("refuses a name already used in the server, ignoring capitals", async () => {
    await createGuild(directory, as(owner), input({ name: "Ascend" }), listed);
    expect(await refusal(createGuild(directory, as(owner), input({ name: "ASCEND" }), listed))).toBeInstanceOf(GuildNameTaken);
    expect(await refusal(createGuild(directory, as(owner), input({ name: "  ascend " }), listed))).toBeInstanceOf(GuildNameTaken);
    expect(await prisma.guild.count()).toBe(1);
  });

  it("refuses the same name decomposed (NFC before comparing)", async () => {
    await createGuild(directory, as(owner), input({ name: "Arthás" }), listed);
    expect(await refusal(createGuild(directory, as(owner), input({ name: "ARTHA\u0301S" }), listed))).toBeInstanceOf(
      GuildNameTaken,
    );
  });

  it("allows a name that differs only by an accent", async () => {
    await createGuild(directory, as(owner), input({ name: "Arthas" }), listed);
    await createGuild(directory, as(owner), input({ name: "Arthás" }), listed);
    expect(await prisma.guild.count()).toBe(2);
  });

  it("allows the same name in another server", async () => {
    await createGuild(directory, as(owner), input({ name: "Ascend" }), listed);
    await createGuild(directory, as(owner), input({ serverId: OTHER, name: "ascend" }), { allowedServerIds: [SERVER, OTHER] });
    expect(await prisma.guild.count()).toBe(2);
  });

  it("refuses with GuildNameTaken when two creates race", async () => {
    const results = await Promise.allSettled([
      createGuild(directory, as(owner), input({ name: "Ascend" }), listed),
      createGuild(directory, as(owner), input({ name: "ascend" }), listed),
    ]);
    const failed = results.filter((r) => r.status === "rejected");
    expect(failed).toHaveLength(1);
    expect((failed[0] as PromiseRejectedResult).reason).toBeInstanceOf(GuildNameTaken);
    expect(await prisma.guild.count()).toBe(1);
  });
});

describe("createGuild: the timezone", () => {
  it.each([
    ["America/Chicago", "America/Chicago"],
    ["Europe/London", "Europe/London"],
    ["europe/london", "Europe/London"],
    ["UTC", "UTC"],
    ["utc", "UTC"],
    ["Etc/UTC", "UTC"],
  ])("stores %j as %j", async (timezone, stored) => {
    const guild = await createGuild(directory, as(owner), input({ timezone }), listed);
    expect(guild.timezone).toBe(stored);
  });

  it("stores an alias as Intl resolves it", async () => {
    const guild = await createGuild(directory, as(owner), input({ timezone: "US/Eastern" }), listed);
    expect(guild.timezone).toBe(new Intl.DateTimeFormat("en", { timeZone: "US/Eastern" }).resolvedOptions().timeZone);
  });

  it.each(["", "Mars/Olympus", "America/Chicago ", "GMT+25", "<script>"])("refuses %j", async (timezone) => {
    expect(await invalidField(createGuild(directory, as(owner), input({ timezone }), listed))).toBe("timezone");
    expect(await prisma.guild.count()).toBe(0);
  });
});

describe("createGuild: the audit row", () => {
  it("is guild.create, with the server and timezone in change and the name only in AuditText", async () => {
    const guild = await createGuild(directory, as(owner), input({ name: "Night Watch" }), listed);
    const rows = await prisma.auditLog.findMany({ include: { texts: true } });
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row).toMatchObject({ action: "guild.create", guildId: guild.id, targetIds: [guild.id] });
    expect(row!.change).toMatchObject({ serverId: SERVER, timezone: "America/Chicago" });
    expect(JSON.stringify(row!.change)).not.toContain("Night Watch");
    expect(row!.texts.map((t) => t.text)).toContain("Night Watch");
  });

  it("writes nothing when refused or invalid", async () => {
    await refusal(createGuild(directory, as(member), input(), listed));
    await refusal(createGuild(directory, as(owner), input({ name: "x" }), listed));
    expect(await prisma.auditLog.count()).toBe(0);
  });
});

describe("updateGuildBasics", () => {
  let guild: Guild;
  beforeEach(async () => {
    guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago" });
    await makeGuildRole(guild, owner, { roleId: LEADER_ROLE, level: "GUILD_LEADER" });
    await makeGuildRole(guild, owner, { roleId: OFFICER_ROLE, level: "OFFICER" });
    for (const p of [leader, officer, member]) await makeGuildMember(guild, p);
  });

  it.each(["owner", "leader"] as const)("lets the %s rename the guild and change its timezone", async (who) => {
    const person = { owner, leader }[who];
    const updated = await updateGuildBasics(directory, as(person), { guildId: guild.id, name: " Night  Watch ", timezone: "europe/london" });
    expect(updated).toMatchObject({ id: guild.id, name: "Night Watch", timezone: "Europe/London" });
  });

  it("changes only what's given", async () => {
    await updateGuildBasics(directory, as(leader), { guildId: guild.id, timezone: "UTC" });
    expect(await prisma.guild.findUniqueOrThrow({ where: { id: guild.id } })).toMatchObject({ name: "Ascend", timezone: "UTC" });
    await updateGuildBasics(directory, as(leader), { guildId: guild.id, name: "Dawn" });
    expect(await prisma.guild.findUniqueOrThrow({ where: { id: guild.id } })).toMatchObject({ name: "Dawn", timezone: "UTC" });
  });

  it.each(["officer", "member"] as const)("refuses an %s", async (who) => {
    const person = { officer, member }[who];
    expect(await refusal(updateGuildBasics(directory, as(person), { guildId: guild.id, name: "Dawn" }))).toBeInstanceOf(AccessDenied);
    expect((await prisma.guild.findUniqueOrThrow({ where: { id: guild.id } })).name).toBe("Ascend");
  });

  it("refuses the owner of another server", async () => {
    const other = await makePerson({ discordId: "900000000000000009" });
    directory.join(OTHER, other.discordId).setOwner(OTHER, other.discordId);
    expect(await refusal(updateGuildBasics(directory, as(other), { guildId: guild.id, name: "Dawn" }))).toBeInstanceOf(AccessDenied);
  });

  it("refuses a guild that doesn't exist with AccessDenied, not a database error", async () => {
    const missing = "00000000-0000-4000-8000-000000000999";
    expect(await refusal(updateGuildBasics(directory, as(owner), { guildId: missing, name: "Dawn" }))).toBeInstanceOf(AccessDenied);
  });

  it("validates like createGuild", async () => {
    expect(await invalidField(updateGuildBasics(directory, as(leader), { guildId: guild.id, name: "A" }))).toBe("name");
    expect(await invalidField(updateGuildBasics(directory, as(leader), { guildId: guild.id, name: "Night\u202eWatch" }))).toBe("name");
    expect(await invalidField(updateGuildBasics(directory, as(leader), { guildId: guild.id, timezone: "Mars/Olympus" }))).toBe(
      "timezone",
    );
  });

  it("refuses another guild's name in the server, ignoring capitals, but allows recasing its own", async () => {
    await makeGuild({ serverId: SERVER, name: "Dawn" });
    expect(await refusal(updateGuildBasics(directory, as(leader), { guildId: guild.id, name: "DAWN" }))).toBeInstanceOf(GuildNameTaken);
    await updateGuildBasics(directory, as(leader), { guildId: guild.id, name: "ASCEND" });
    expect((await prisma.guild.findUniqueOrThrow({ where: { id: guild.id } })).name).toBe("ASCEND");
  });

  it("is audited as guild.editBasics, with the timezone in change and the name only in AuditText", async () => {
    await updateGuildBasics(directory, as(leader), { guildId: guild.id, name: "Night Watch", timezone: "UTC" });
    const rows = await prisma.auditLog.findMany({ include: { texts: true } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "guild.editBasics", guildId: guild.id });
    expect(JSON.stringify(rows[0]!.change)).toContain("UTC");
    expect(JSON.stringify(rows[0]!.change)).not.toContain("Night Watch");
    expect(JSON.stringify(rows[0]!.change)).not.toContain("Ascend");
    expect(rows[0]!.texts.map((t) => t.text)).toContain("Night Watch");
  });
});

// The wizard's place (owner, 2026-12-30): setup carries on at the step they left off at.
describe("recordSetupStep", () => {
  it("starts at Roles, only moves forward, and Done ends it; each move is audited", async () => {
    const guild = await createGuild(directory, as(owner), input(), listed);
    expect(guild.setupStep).toBe("roles");
    await makeGuildRole(guild, owner, { roleId: LEADER_ROLE, level: "GUILD_LEADER" });
    expect(await recordSetupStep(directory, as(leader), guild.id, "posts")).toBe("posts");
    expect(await recordSetupStep(directory, as(leader), guild.id, "roles")).toBe("posts");
    expect(await recordSetupStep(directory, as(leader), guild.id, "done")).toBeNull();
    // Done is the end: opening a step afterwards changes nothing.
    expect(await recordSetupStep(directory, as(leader), guild.id, "team")).toBeNull();
    const rows = await prisma.auditLog.findMany({ where: { action: "guild.setupStep" }, orderBy: { at: "asc" } });
    expect(rows.map((r) => r.change)).toEqual([
      { before: { setupStep: "roles" }, after: { setupStep: "posts" } },
      { before: { setupStep: "posts" }, after: { setupStep: null } },
    ]);
  });

  it("refuses a step that isn't one, and anyone who can't open setup", async () => {
    const guild = await createGuild(directory, as(owner), input(), listed);
    expect((await refusal(recordSetupStep(directory, as(owner), guild.id, "lineup"))) as InvalidGuildInput).toMatchObject({ field: "setupStep" });
    expect(await refusal(recordSetupStep(directory, as(member), guild.id, "roles"))).toBeInstanceOf(AccessDenied);
    // The server owner opens setup, so they move it on.
    expect(await recordSetupStep(directory, as(owner), guild.id, "team")).toBe("team");
  });

  it("leaves a guild from before it was kept (null) alone", async () => {
    const guild = await makeGuild({ serverId: SERVER, name: "Old" });
    await makeGuildRole(guild, owner, { roleId: LEADER_ROLE, level: "GUILD_LEADER" });
    expect(await recordSetupStep(directory, as(leader), guild.id, "raids")).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: "guild.setupStep" } })).toBe(0);
  });
});
