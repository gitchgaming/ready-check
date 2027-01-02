import { beforeEach, describe, expect, it } from "vitest";
import type { Guild, Person } from "@ready-check/core/generated/prisma/client.js";
import { prisma } from "@ready-check/core/db.js";
import { createSession } from "@ready-check/core/sessions.js";
import { createSite } from "../../src/app.js";
import { makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";
import { FakeSiteDirectory } from "../siteDirectory.js";

// E4: the setup page's join settings: the officer channel (in the guild's
// own server, where the bot can View, Send and Read Message History; a
// warning when @everyone can see it) and auto-approve, for guild leaders.

const S1 = "111111111111111111";
const S2 = "222222222222222222";
const LEADER_ROLE = "500000000000000501";
const OFFICER_ROLE = "500000000000000502";
const CH = { officers: "800000000000000801", general: "800000000000000802", readonly: "800000000000000803", other: "800000000000000809" };

let leader: Person;
let officer: Person;
let owner: Person;
let guild: Guild;
let directory: FakeSiteDirectory;

beforeEach(async () => {
  await resetForever();
  owner = await makePerson({ discordId: "900000000000000001" });
  leader = await makePerson({ discordId: "900000000000000002" });
  officer = await makePerson({ discordId: "900000000000000003" });
  guild = await makeGuild({ serverId: S1, name: "Ascend" });
  await makeGuildRole(guild, leader, { roleId: LEADER_ROLE, level: "GUILD_LEADER" });
  await makeGuildRole(guild, leader, { roleId: OFFICER_ROLE, level: "OFFICER" });
  await makeGuildMember(guild, leader);
  await makeGuildMember(guild, officer);
  directory = new FakeSiteDirectory()
    .setOwner(S1, owner.discordId)
    .join(S1, owner.discordId)
    .join(S1, leader.discordId, [LEADER_ROLE])
    .join(S1, officer.discordId, [OFFICER_ROLE])
    .defineChannel(S1, CH.officers, { name: "officers" })
    .defineChannel(S1, CH.general, { name: "general", everyone: true })
    .defineChannel(S1, CH.readonly, { name: "announcements", send: false, history: false })
    .defineChannel(S2, CH.other, { name: "elsewhere" });
  directory.server(S2);
});

const site = () => createSite({ directory, allowedServerIds: [S1, S2] } as Parameters<typeof createSite>[0]);

async function call(method: string, path: string, who: Person, body?: unknown) {
  const { token } = await createSession(who.id);
  const headers: Record<string, string> = { origin: "http://localhost", cookie: `__Host-rc_session=${token}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await site().request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, json: (text ? JSON.parse(text) : {}) as Record<string, any> };
}

const put = (who: Person, body: unknown) => call("PUT", `/api/guilds/${guild.id}/settings`, who, body);
const setup = (who: Person) => call("GET", `/api/guilds/${guild.id}/setup`, who);

describe("PUT /api/guilds/:guildId/settings", () => {
  it("a guild leader picks the officer channel and turns auto-approve on; setup shows them", async () => {
    expect((await put(leader, { alertsChannelId: CH.officers })).status).toBe(200);
    const on = await put(leader, { autoApprove: true });
    expect(on.json.settings).toEqual({ alertsChannelId: CH.officers, autoApprove: true });
    const { json } = await setup(leader);
    expect(json.settings).toEqual({
      autoApprove: true,
      raidersSignIn: false,
      channel: { id: CH.officers, name: "officers", missing: [], everyoneCanView: false, embedLinks: true, category: null, hiddenFrom: [] },
    });
    expect(json.channels.map((c: { name: string }) => c.name)).toEqual(["officers", "general", "announcements"]);
    expect(await prisma.auditLog.count({ where: { action: "guild.settings" } })).toBe(2);
  });

  it("refuses a channel where the bot can't post, saying what it's missing", async () => {
    const { status, json } = await put(leader, { alertsChannelId: CH.readonly });
    expect(status).toBe(422);
    expect(json).toEqual({ error: "bot_cannot_post", missing: ["send", "history"] });
    expect((await prisma.guild.findUniqueOrThrow({ where: { id: guild.id } })).alertsChannelId).toBeNull();
  });

  it.each([["another server's channel", CH.other], ["not an id", "general"], ["a mention", `<#${CH.officers}>`], ["a number", 800000000000000801]])(
    "refuses %s",
    async (_, alertsChannelId) => {
      const { status, json } = await put(leader, { alertsChannelId });
      expect(status).toBe(400);
      expect(json).toEqual({ error: "invalid", field: "alertsChannelId" });
    },
  );

  it("saves a channel @everyone can see, and setup warns about it", async () => {
    expect((await put(leader, { alertsChannelId: CH.general })).status).toBe(200);
    expect((await setup(leader)).json.settings.channel).toMatchObject({ name: "general", everyoneCanView: true });
  });

  it("clears the channel with null", async () => {
    await put(leader, { alertsChannelId: CH.officers });
    expect((await put(leader, { alertsChannelId: null })).json.settings.alertsChannelId).toBeNull();
    expect((await setup(leader)).json.settings.channel).toBeNull();
  });

  it("refuses officers and the server owner; they see the settings, and only officers the channel list (for Discord posts)", async () => {
    for (const who of [officer, owner]) {
      expect((await put(who, { autoApprove: true })).status).toBe(403);
      const { json } = await setup(who);
      expect(json.can.editSettings).toBe(false);
      expect(json.settings).toEqual({ autoApprove: false, raidersSignIn: false, channel: null });
      if (who === owner) expect(json.channels).toBeUndefined();
      else expect(json.channels).toHaveLength(3);
    }
  });

  it("refuses an autoApprove that isn't true or false", async () => {
    expect((await put(leader, { autoApprove: "yes" })).json).toEqual({ error: "invalid", field: "autoApprove" });
  });

  it("a saved channel the bot can no longer see reads as gone", async () => {
    await put(leader, { alertsChannelId: CH.officers });
    directory = new FakeSiteDirectory()
      .setOwner(S1, owner.discordId)
      .join(S1, leader.discordId, [LEADER_ROLE]);
    expect((await setup(leader)).json.settings.channel).toEqual({
      id: CH.officers,
      name: null,
      missing: ["view", "send", "history"],
      everyoneCanView: false,
      hiddenFrom: [],
    });
  });
});

// Owner feedback, 2026-12-28: warn when a mapped role can't see the officer channel,
// worked out from Discord's permissions at every load, so a later change shows.
describe("mapped roles that can't see the officer channel", () => {
  const SECOND_OFFICER = "500000000000000503";

  beforeEach(async () => {
    await makeGuildRole(guild, leader, { roleId: SECOND_OFFICER, level: "OFFICER" });
    directory
      .defineRole(S1, LEADER_ROLE, { position: 9 })
      .defineRole(S1, OFFICER_ROLE, { position: 5 })
      .defineRole(S1, SECOND_OFFICER, { position: 7 })
      .nameRole(S1, LEADER_ROLE, "Guild Master")
      .nameRole(S1, OFFICER_ROLE, "Officer")
      .nameRole(S1, SECOND_OFFICER, "Raid Lead");
    await put(leader, { alertsChannelId: CH.officers });
  });

  const hiddenFrom = async (who = leader) => (await setup(who)).json.settings.channel.hiddenFrom;

  it("names no role when every mapped role can see it", async () => {
    expect(await hiddenFrom()).toEqual([]);
  });

  it("names each mapped role that can't, guild leaders' first, then highest first", async () => {
    directory.hideChannelFrom(S1, CH.officers, OFFICER_ROLE).hideChannelFrom(S1, CH.officers, SECOND_OFFICER).hideChannelFrom(S1, CH.officers, LEADER_ROLE);
    expect(await hiddenFrom()).toEqual([
      { roleId: LEADER_ROLE, name: "Guild Master" },
      { roleId: SECOND_OFFICER, name: "Raid Lead" },
      { roleId: OFFICER_ROLE, name: "Officer" },
    ]);
  });

  it("follows Discord's permissions at every load, so a later change shows", async () => {
    directory.hideChannelFrom(S1, CH.officers, OFFICER_ROLE);
    expect(await hiddenFrom()).toEqual([{ roleId: OFFICER_ROLE, name: "Officer" }]);
  });

  it("follows the mappings: an unmapped role isn't named, a newly mapped one is", async () => {
    const OTHER = "500000000000000504";
    directory.defineRole(S1, OTHER, { position: 2 }).nameRole(S1, OTHER, "Recruiter").hideChannelFrom(S1, CH.officers, OTHER);
    expect(await hiddenFrom()).toEqual([]);
    await makeGuildRole(guild, leader, { roleId: OTHER, level: "OFFICER" });
    expect(await hiddenFrom()).toEqual([{ roleId: OTHER, name: "Recruiter" }]);
  });

  it("leaves out a mapped role the server no longer has", async () => {
    directory.hideChannelFrom(S1, CH.officers, "500000000000000599");
    await makeGuildRole(guild, leader, { roleId: "500000000000000599", level: "OFFICER" });
    expect(await hiddenFrom()).toEqual([]);
  });

  it("is a warning only: the channel still saves", async () => {
    directory.hideChannelFrom(S1, CH.general, OFFICER_ROLE);
    expect((await put(leader, { alertsChannelId: CH.general })).status).toBe(200);
    expect(await hiddenFrom()).toEqual([{ roleId: OFFICER_ROLE, name: "Officer" }]);
  });

  it("officers and the owner see the warning too", async () => {
    directory.hideChannelFrom(S1, CH.officers, SECOND_OFFICER);
    for (const who of [officer, owner]) expect(await hiddenFrom(who)).toEqual([{ roleId: SECOND_OFFICER, name: "Raid Lead" }]);
  });
});

// QA: the warning's edges.
describe("QA: the hidden-channel warning's edges", () => {
  beforeEach(async () => {
    directory.defineRole(S1, LEADER_ROLE, { position: 9 }).defineRole(S1, OFFICER_ROLE, { position: 5 }).nameRole(S1, OFFICER_ROLE, "Officer");
    await put(leader, { alertsChannelId: CH.officers });
  });
  const hiddenFrom = async () => (await setup(leader)).json.settings.channel.hiddenFrom;

  it("never names another guild's roles in the same server", async () => {
    const other = await makeGuild({ serverId: S1, name: "Other" });
    const THEIRS = "500000000000000505";
    directory.defineRole(S1, THEIRS, { position: 3 }).nameRole(S1, THEIRS, "Their officers").hideChannelFrom(S1, CH.officers, THEIRS);
    await makeGuildRole(other, leader, { roleId: THEIRS, level: "OFFICER" });
    expect(await hiddenFrom()).toEqual([]);
  });
});

describe("a schedule post's channel without Embed Links", () => {
  it("still passes for the schedule post, and says embedLinks false so Settings warns about the lineup posts", async () => {
    const CH_NO_EMBED = "800000000000000804";
    directory.defineChannel(S1, CH_NO_EMBED, { name: "raids", everyone: true, embed: false });
    const team = await prisma.team.create({ data: { guildId: guild.id, name: "Main Raid", nameKey: "main raid", channelId: CH_NO_EMBED } });
    const { json } = await setup(leader);
    const teamPost = json.posts.teams.find((t: { id: string }) => t.id === team.id);
    expect(teamPost.channel).toMatchObject({ name: "raids", missing: [], embedLinks: false });
    expect(json.channels.find((c: { id: string }) => c.id === CH_NO_EMBED)).toMatchObject({ missing: [], embedLinks: false });
    expect(json.channels.find((c: { id: string }) => c.id === CH.general)).toMatchObject({ embedLinks: true });
  });
});
