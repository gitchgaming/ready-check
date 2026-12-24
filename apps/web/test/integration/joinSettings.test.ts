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
      channel: { id: CH.officers, name: "officers", missing: [], everyoneCanView: false },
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

  it("refuses officers and the server owner; they see the settings but not the channel list", async () => {
    for (const who of [officer, owner]) {
      expect((await put(who, { autoApprove: true })).status).toBe(403);
      const { json } = await setup(who);
      expect(json.can.editSettings).toBe(false);
      expect(json.settings).toEqual({ autoApprove: false, channel: null });
      expect(json.channels).toBeUndefined();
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
    expect((await setup(leader)).json.settings.channel).toEqual({ id: CH.officers, name: null, missing: ["view", "send", "history"], everyoneCanView: false });
  });
});
