// QA for E6.3: one request decided from both doors. The site's route and
// Discord's form share one database and one member cache here, as in
// production. Goes in apps/bot/test/integration/. Written before the build:
// the site routes don't exist yet.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { requestToJoin, resetJoinAttempts } from "@ready-check/core/joins.js";
import { updateGuildSettings } from "@ready-check/core/guilds.js";
import { createSession } from "@ready-check/core/sessions.js";
import type { Guild, GuildMember, Person } from "@ready-check/core/generated/prisma/client.js";
import { createSite } from "@ready-check/web/app.js";
import * as join from "../../src/commands/join.js";
import { handleRequest } from "../../src/interactions/joinRequests.js";
import { joinPostsIdle, resetJoinPosts, startJoinPosts } from "../../src/lib/joinPosts.js";
import { makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";
import { buttonId, dmsOf, fakeButton, fakeChannel, fakeClient, fakeGuild, fakeModalSubmit, flattenComponents, payloadText, type FakeChannel } from "../../../../test/discord.js";
import { FakeSiteDirectory } from "../../../web/test/siteDirectory.js";

const SERVER = "111111111111111111";
const LEADER_ROLE = "501";
const OFFICER_ROLE = "502";
const LEADER = "900000000000000001"; // decides in Discord
const OFFICER = "900000000000000002"; // decides on the site
const ASKER = "900000000000000005";
const CHANNEL = "333333333333333333";

let directory: FakeSiteDirectory;
let guild: Guild;
let leader: Person;
let officer: Person;
let asker: Person;
let channel: FakeChannel;
let client: ReturnType<typeof fakeClient>;
let stop: () => void;
const discordGuild = fakeGuild({ id: SERVER });
const base = (userId: string) => ({ userId, guild: discordGuild as never, client });
const site = () => createSite({ directory, allowedServerIds: [SERVER], logError: () => {} });

beforeEach(async () => {
  await resetForever();
  resetJoinAttempts();
  resetJoinPosts();
  guild = await makeGuild({ serverId: SERVER, name: "Ascend" });
  leader = await makePerson({ discordId: LEADER, displayName: "Kael" });
  officer = await makePerson({ discordId: OFFICER, displayName: "Mira" });
  asker = await makePerson({ discordId: ASKER, displayName: "Lyra" });
  await makeGuildRole(guild, leader, { roleId: LEADER_ROLE, level: "GUILD_LEADER" });
  await makeGuildRole(guild, leader, { roleId: OFFICER_ROLE, level: "OFFICER" });
  await makeGuildMember(guild, leader);
  await makeGuildMember(guild, officer);
  directory = new FakeSiteDirectory();
  directory.join(SERVER, LEADER, [LEADER_ROLE]).join(SERVER, OFFICER, [OFFICER_ROLE]).join(SERVER, ASKER);
  join.setJoinDirectory(() => directory);
  await updateGuildSettings(directory, { kind: "person", person: leader }, guild.id, { alertsChannelId: CHANNEL });
  channel = fakeChannel(CHANNEL, { guildId: SERVER });
  client = fakeClient({ channels: [channel] });
  stop = startJoinPosts(client);
});
afterEach(() => stop());

const settle = async () => {
  await new Promise<void>((r) => setImmediate(() => setImmediate(r)));
  await joinPostsIdle();
};

async function ask(): Promise<GuildMember> {
  const r = await requestToJoin(directory, { kind: "person", person: asker }, {
    guildId: guild.id,
    fromServerId: SERVER,
    commitment: "EVERY_RAID",
    character: { firstName: "Zul", lastName: "Ky", wowClass: "ROGUE", main: "Subtlety", off: "Combat" },
  });
  await settle();
  return r;
}

const postPayloads = () => channel.sent[0]!.payloads;
const reqId = (action: "approve" | "decline") =>
  flattenComponents(postPayloads().at(-1) as never).map((c) => c.custom_id).find((i?: string) => i?.startsWith(`rc-req:${action}:`)) as string;

/** Opens Discord's form for `action` as `userId`, and returns a function that submits it. */
/** Option B: Approve opens a private picker; the returned step taps its Approve. */
async function discordPicker(userId: string) {
  const press = fakeButton(reqId("approve"), base(userId));
  await handleRequest(press);
  const view = press.replies[0] as never;
  expect(view, "the picker opens").toBeTruthy();
  return async () => {
    const done = fakeButton(buttonId(view, "Approve"), base(userId));
    await handleRequest(done);
    return done;
  };
}

async function discordForm(action: "approve" | "decline", userId: string, values: Record<string, string | null>) {
  const press = fakeButton(reqId(action), base(userId));
  await handleRequest(press);
  const form = press.modals[0];
  expect(form, "the form opens").toBeTruthy();
  return async () => {
    const done = fakeModalSubmit(form.custom_id, values, base(userId));
    await handleRequest(done);
    return done;
  };
}

async function siteDecide(action: "approve" | "decline", m: GuildMember, person: Person = officer) {
  const token = (await createSession(person.id)).token;
  const body = action === "approve" ? { requestedAt: m.requestedAt.getTime(), type: "FREE_LANCER", teamId: null } : { requestedAt: m.requestedAt.getTime(), askAgain: "week" };
  return site().request(`/api/requests/${m.id}/${action}`, {
    method: "POST",
    headers: { origin: "http://localhost", cookie: `__Host-rc_session=${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

// The leader's name as Discord last gave it: deciding there refreshes their Person from the (fake) user.
const leaderName = async () => (await prisma.person.findUniqueOrThrow({ where: { id: leader.id } })).displayName;
const decisions = (m: GuildMember) => prisma.auditLog.count({ where: { action: { in: ["join.approve", "join.decline"] }, targetIds: { has: m.id } } });
const discordSaid = (done: { replies: unknown[]; updates: unknown[]; followUps: unknown[] }) =>
  [...done.replies, ...done.updates, ...done.followUps].map((p) => payloadText(p as never)).join("\n");

describe("one after the other", () => {
  it("decided on the site: the post is redrawn to it, the asker gets one DM, and a later Discord press names who decided", async () => {
    const m = await ask();
    const before = postPayloads().length;
    const submit = await discordForm("decline", LEADER, { reason: null, askAgain: "now" });
    expect((await siteDecide("approve", m)).status).toBe(200);
    await settle();
    expect(postPayloads().length).toBe(before + 1);
    expect(payloadText(postPayloads().at(-1) as never)).toMatch(/Approved/i);
    expect((dmsOf(client).get(ASKER) ?? [])).toHaveLength(1);
    const done = await submit();
    await settle();
    expect(discordSaid(done)).toContain("Mira already approved them.");
    expect((await prisma.guildMember.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("APPROVED");
    expect(await decisions(m)).toBe(1);
    expect((dmsOf(client).get(ASKER) ?? [])).toHaveLength(1);
  });

  it("decided in Discord: the site's answer names who decided, and changes nothing", async () => {
    const m = await ask();
    await (await discordForm("decline", LEADER, { reason: null, askAgain: "now" }))();
    await settle();
    const res = await siteDecide("approve", m);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "already_decided", by: await leaderName() });
    expect((await prisma.guildMember.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("DECLINED");
    expect(await decisions(m)).toBe(1);
    expect((dmsOf(client).get(ASKER) ?? [])).toHaveLength(1);
  });
});

describe("at the same moment", () => {
  it.each([["site first", true], ["Discord first", false]])("%s: one wins, one audit row, one DM, one redraw, and the other is told who", async (_label, siteFirst) => {
    const m = await ask();
    const before = postPayloads().length;
    const submit = await discordForm("decline", LEADER, { reason: "Not this time", askAgain: "week" });
    const siteCall = () => siteDecide("approve", m);
    const [a, b] = siteFirst ? await Promise.all([siteCall(), submit()]) : (await Promise.all([submit(), siteCall()])).reverse();
    const res = a as Response;
    const done = b as Awaited<ReturnType<typeof submit>>;
    await settle();

    const final = await prisma.guildMember.findUniqueOrThrow({ where: { id: m.id } });
    expect(["APPROVED", "DECLINED"]).toContain(final.status);
    expect(await decisions(m)).toBe(1);
    expect((dmsOf(client).get(ASKER) ?? [])).toHaveLength(1);
    expect(postPayloads().length).toBe(before + 1);
    expect(payloadText(postPayloads().at(-1) as never)).toMatch(final.status === "APPROVED" ? /Approved/i : /Declined/i);

    if (final.status === "APPROVED") {
      expect(res.status).toBe(200);
      expect(discordSaid(done)).toContain("Mira already approved them.");
      // The losing decline's reason went nowhere.
      expect(await prisma.auditText.count({ where: { text: "Not this time" } })).toBe(0);
    } else {
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ error: "already_decided", by: await leaderName() });
      expect(await prisma.teamMember.count({ where: { personId: asker.id } })).toBe(0);
    }
  });

  it("five rounds in a row never decide twice", async () => {
    for (let round = 0; round < 5; round++) {
      await prisma.guildMember.deleteMany({ where: { personId: asker.id } });
      await prisma.characterNameClaim.deleteMany({ where: { personId: asker.id } } as never).catch(() => {});
      await prisma.characterSpec.deleteMany({ where: { character: { personId: asker.id } } });
      await prisma.character.deleteMany({ where: { personId: asker.id } });
      resetJoinPosts();
      channel.sent.length = 0;
      const m = await ask();
      const submit = await discordPicker(LEADER);
      await Promise.all([siteDecide("decline", m), submit()]);
      await settle();
      expect(await decisions(m), `round ${round}`).toBe(1);
    }
  });
});
