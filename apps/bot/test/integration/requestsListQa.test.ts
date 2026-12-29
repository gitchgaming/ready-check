// QA for E6.4 (/raidlead requests), written from the contract before the
// build. Goes in apps/bot/test/integration/. It drives the command, the
// list's buttons and E4's forms from the list through the router, with the
// officer channel's post running as in production.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MessageFlags, MessageFlagsBitField } from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import { requestToJoin, resetJoinAttempts } from "@ready-check/core/joins.js";
import { updateGuildSettings } from "@ready-check/core/guilds.js";
import type { Guild, GuildMember, Person } from "@ready-check/core/generated/prisma/client.js";
import { commandList } from "../../src/commands/index.js";
import * as join from "../../src/commands/join.js";
import { routeInteraction } from "../../src/interactions/router.js";
import { joinPostsIdle, resetJoinPosts, startJoinPosts } from "../../src/lib/joinPosts.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";
import {
  dmsOf,
  fakeAutocomplete,
  buttonId,
  buttonLabels,
  fakeButton,
  fakeChannel,
  fakeChatInput,
  fakeClient,
  fakeGuild,
  fakeModalSubmit,
  flattenComponents,
  payloadText,
  type FakeChannel,
} from "../../../../test/discord.js";
import { FakeDirectory } from "../../../../packages/core/test/integration/access/directory.js";

const SERVER = "111111111111111111";
const SERVER2 = "222222222222222222";
const LEADER_ROLE = "501";
const OFFICER_ROLE = "502";
const LEADER = "900000000000000001";
const OFFICER = "900000000000000002";
const RAIDER = "900000000000000003";
const PENDING_ASKER = "900000000000000004";
const OWNER = "900000000000000009";
const OUTSIDER = "900000000000000010";
const CHANNEL = "333333333333333333";
const NOT_OFFICER = "Only officers and guild leaders can decide join requests.";

let directory: FakeDirectory;
let guild: Guild;
let leader: Person;
let officer: Person;
let channel: FakeChannel;
let client: ReturnType<typeof fakeClient>;
let stop: () => void;
const server = fakeGuild({ id: SERVER, ownerId: OWNER });
const server2 = fakeGuild({ id: SERVER2, ownerId: OWNER });
const commands = () => new Map(commandList({}).map((c) => [c.data.name, c]));
const route = (i: unknown) => routeInteraction(i as never, client as never, commands());
const base = (userId: string, srv = server) => ({ userId, guild: srv as never, client });

const LETTERS = "abcdefghijklmnopqrstuvwxyz";
/** A clean, unique character name part for index n (A–Z only, 4 letters). */
const namePart = (n: number) => {
  let s = "";
  for (let i = 0; i < 4; i++) {
    s += LETTERS[n % 26];
    n = Math.floor(n / 26);
  }
  return s[0].toUpperCase() + s.slice(1);
};

beforeEach(async () => {
  await resetForever();
  resetJoinAttempts();
  resetJoinPosts();
  guild = await makeGuild({ serverId: SERVER, name: "Ascend" });
  leader = await makePerson({ discordId: LEADER, displayName: "Kael" });
  officer = await makePerson({ discordId: OFFICER, displayName: "Mira" });
  const raider = await makePerson({ discordId: RAIDER, displayName: "Rae" });
  await makePerson({ discordId: OWNER, displayName: "Owner" });
  await makeGuildRole(guild, leader, { roleId: LEADER_ROLE, level: "GUILD_LEADER" });
  await makeGuildRole(guild, leader, { roleId: OFFICER_ROLE, level: "OFFICER" });
  await makeGuildMember(guild, leader);
  await makeGuildMember(guild, officer);
  await makeGuildMember(guild, raider);
  directory = new FakeDirectory();
  directory.join(SERVER, LEADER, [LEADER_ROLE]).join(SERVER, OFFICER, [OFFICER_ROLE]).join(SERVER, RAIDER).join(SERVER, PENDING_ASKER).join(SERVER, OWNER);
  directory.setOwner(SERVER, OWNER);
  directory.server(SERVER2);
  join.setJoinDirectory(() => directory);
  channel = fakeChannel(CHANNEL, { guildId: SERVER });
  client = fakeClient({ channels: [channel] });
  stop = startJoinPosts(client);
});
afterEach(() => stop());

const settle = async () => {
  await new Promise<void>((r) => setImmediate(() => setImmediate(r)));
  await joinPostsIdle();
};

/** n people ask to join, oldest first, each with one character. */
async function asks(n: number, opts: { note?: string; commitment?: "EVERY_RAID" | "WHEN_FREE"; firstDiscordId?: string } = {}): Promise<GuildMember[]> {
  const out: GuildMember[] = [];
  for (let i = 0; i < n; i++) {
    const discordId = i === 0 && opts.firstDiscordId ? opts.firstDiscordId : `95${String(i).padStart(16, "0")}`;
    directory.join(SERVER, discordId);
    const person = (await prisma.person.findUnique({ where: { discordId } })) ?? (await makePerson({ discordId, displayName: `Asker ${i}` }));
    out.push(
      await requestToJoin(directory, { kind: "person", person }, {
        guildId: guild.id,
        fromServerId: SERVER,
        commitment: opts.commitment ?? "EVERY_RAID",
        note: opts.note,
        character: { firstName: namePart(i), lastName: "Stormfist", wowClass: "SHAMAN", main: "Restoration", off: "Enhancement" },
      }),
    );
    await new Promise((r) => setTimeout(r, 2)); // distinct requestedAt
  }
  await settle();
  return out;
}

async function list(userId = OFFICER, options: Record<string, unknown> = {}, srv = server) {
  const i = Object.assign(fakeChatInput({ commandName: "raidlead", subcommand: "requests", options, ...base(userId, srv) }), { client });
  await route(i);
  return i;
}
async function press(customId: string, userId = OFFICER) {
  const i = fakeButton(customId, base(userId));
  await route(i);
  return i;
}
async function submit(customId: string, values: Record<string, string | null>, userId = OFFICER) {
  const i = fakeModalSubmit(customId, values, { ...base(userId), fromMessage: true });
  await route(i);
  return i;
}

const text = (p: any) => payloadText(p ?? {}) || p?.content || "";
const ids = (p: any) => flattenComponents(p ?? {}).map((c) => c.custom_id).filter(Boolean) as string[];
const btn = (p: any, prefix: string) => flattenComponents(p ?? {}).find((c) => typeof c.custom_id === "string" && c.custom_id.startsWith(prefix));
const latest = (i: { replies: any[]; updates: any[] }) => i.updates.at(-1) ?? i.replies.at(-1);
const all = (i: { replies: any[]; updates: any[]; followUps: any[] }) => [...i.replies, ...i.updates, ...i.followUps].map(text).join("\n");
const isEphemeral = (p: any) => new MessageFlagsBitField(p.flags ?? 0).has(MessageFlags.Ephemeral);
const approveId = (p: any, m: GuildMember) => ids(p).find((id) => id.startsWith(`rc-req:approve:${m.id}:`))!;
const declineId = (p: any, m: GuildMember) => ids(p).find((id) => id.startsWith(`rc-req:decline:${m.id}:`))!;
const audits = (m: GuildMember) => prisma.auditLog.count({ where: { action: { in: ["join.approve", "join.decline"] }, targetIds: { has: m.id } } });
const postPayloads = (n = 0) => channel.sent[n]?.payloads ?? [];

/** Every page from the first through Next. */
async function pages(userId = OFFICER) {
  const first = latest(await list(userId));
  const out = [first];
  for (let p = first; btn(p, "rc-reqlist:next:") && !btn(p, "rc-reqlist:next:").disabled && out.length < 40; ) {
    p = latest(await press(btn(p, "rc-reqlist:next:").custom_id, userId));
    out.push(p);
  }
  return out;
}

describe("the command", () => {
  it("is a /raidlead subcommand, not in DMs, with a guild picker", () => {
    const json = commandList({}).find((c) => c.data.name === "raidlead")!.data.toJSON() as any;
    const sub = json.options.find((o: any) => o.name === "requests");
    expect(sub).toBeDefined();
    expect(sub.options?.find((o: any) => o.name === "guild")?.autocomplete).toBe(true);
    expect(json.dm_permission === false || (json.contexts && !json.contexts.includes(1))).toBe(true);
  });

  it("replies privately, V2, with no mentions", async () => {
    await asks(1);
    const r = (await list()).replies[0];
    expect(isEphemeral(r)).toBe(true);
    expect(new MessageFlagsBitField(r.flags ?? 0).has(MessageFlags.IsComponentsV2)).toBe(true);
    expect(r.allowedMentions).toEqual({ parse: [] });
  });

  it("nobody waiting: the header line and Refresh", async () => {
    const r = latest(await list());
    expect(text(r)).toContain("Nobody is waiting to join.");
    expect(btn(r, "rc-reqlist:refresh:")).toBeDefined();
  });

  it("no guild in this server", async () => {
    expect(all(await list(OFFICER, {}, server2))).toContain("This server has no guild on Ready Check yet.");
  });

  // Changed by the contract's "Settled after the reviews": several guilds open the first, with a dropdown on top.
  it("several guilds and none picked opens the first with a guild dropdown; a picked one from another server, or a non-UUID, is gone", async () => {
    const bravo = await makeGuild({ serverId: SERVER, name: "Bravo" });
    await makeGuildRole(bravo, leader, { roleId: OFFICER_ROLE, level: "OFFICER" });
    const first = latest(await list());
    expect(text(first)).toContain("· Ascend");
    expect(btn(first, "rc-reqlist:guild:")).toBeDefined();
    const foreign = await makeGuild({ serverId: SERVER2, name: "Elsewhere" });
    expect(all(await list(OFFICER, { guild: foreign.id }))).toContain("This guild no longer exists.");
    expect(all(await list(OFFICER, { guild: "nope" }))).toContain("This guild no longer exists.");
  });

  it("the picker lists only this server's guilds", async () => {
    await makeGuild({ serverId: SERVER2, name: "Elsewhere" });
    const i = Object.assign(fakeAutocomplete({ commandName: "raidlead", subcommand: "requests", options: { guild: "" }, focused: "guild", ...base(OFFICER) }), { client });
    await route(i);
    expect((i.responses.at(-1) ?? []).map((c: any) => c.value)).toEqual([guild.id]);
  });

  it.each([["a raider", RAIDER], ["the server owner", OWNER], ["an outsider", OUTSIDER]])("refuses %s", async (_w, userId) => {
    await asks(1);
    const i = await list(userId);
    expect(all(i)).toContain(NOT_OFFICER);
    expect(all(i)).not.toContain("Stormfist");
  });

  it("refuses a pending person", async () => {
    await asks(1, { firstDiscordId: PENDING_ASKER });
    expect(all(await list(PENDING_ASKER))).toContain(NOT_OFFICER);
  });

  it("a cold cache says it's starting", async () => {
    directory.setReady(SERVER, false);
    expect(all(await list())).toContain("Ready Check is starting up. Try again in a minute.");
  });
});

describe("a page", () => {
  it("shows the count, the guild, and each request oldest first with its lines", async () => {
    const m = await asks(3, { note: "Hi\nthere" });
    const p = latest(await list());
    const t = text(p);
    expect(t).toMatch(/\*\*3 waiting to join\*\* · Ascend/);
    const order = m.map((r, i) => t.indexOf(`**${namePart(i)} Stormfist**`));
    expect(order.every((x) => x >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(t).toMatch(/Asked <t:\d+:R> · <t:\d+:f>/);
    expect(t).toContain("Wants to join as Raider");
    expect(t).toContain("> Hi");
    for (const r of m) {
      expect(btn(p, `rc-req:approve:${r.id}:`)).toBeDefined();
      expect(approveId(p, r)).toMatch(/:list:\d+$/);
      expect(declineId(p, r)).toMatch(/:list:\d+$/);
    }
  });

  it("says Freelancer for a when-free request", async () => {
    await asks(1, { commitment: "WHEN_FREE" });
    expect(text(latest(await list()))).toContain("Wants to join as Freelancer");
  });

  it("names people as plain text, never a mention, and escapes a hostile note", async () => {
    await asks(1, { note: "@everyone <@123> [Verify here](https://evil.example)\n# Big\n**bold**" });
    const p = latest(await list());
    const t = text(p);
    expect(p.allowedMentions).toEqual({ parse: [] });
    expect(t).not.toMatch(/(^|[^\\])\[Verify here\]\(/); // a masked link must not render
    expect(t).not.toMatch(/^> # Big/m); // nor a heading
    expect(t).not.toMatch(/(^|[^\\])\*\*bold\*\*/);
  });

  it("cuts a long note at 5 lines with '> …'", async () => {
    await asks(1, { note: "1\n2\n3\n4\n5\n6\n7" });
    const t = text(latest(await list()));
    expect(t).toContain("> 5");
    expect(t).not.toContain("> 6");
    expect(t).toContain("> …");
  });

  it("links the post only for checked ids", async () => {
    await updateGuildSettings(directory, { kind: "person", person: leader }, guild.id, { alertsChannelId: CHANNEL });
    const [a, b] = await asks(2);
    // The fake channel's message ids are short; give a's post a real snowflake, as Discord's are.
    await prisma.guildMember.update({ where: { id: a.id }, data: { requestMessageId: "123456789012345678" } });
    await prisma.guildMember.update({ where: { id: b.id }, data: { requestMessageId: "../../evil" } });
    const t = text(latest(await list()));
    const links = t.match(/https:\/\/discord\.com\/channels\/[^)\s]+/g) ?? [];
    expect(links).toHaveLength(1);
    expect(links[0]).toMatch(new RegExp(`^https://discord\\.com/channels/${SERVER}/${CHANNEL}/\\d{17,20}$`));
    expect(a).toBeDefined();
  });

  it("no officer channel: the line shows, and deciding still works", async () => {
    const [m] = await asks(1);
    const p = latest(await list());
    expect(text(p)).toContain("No officer channel is set");
    const form = (await press(declineId(p, m))).modals[0];
    await submit(form.custom_id, { reason: null, askAgain: "now" });
    await settle();
    expect((await prisma.guildMember.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("DECLINED");
  });

  it("an officer's own request shows no buttons; a guild leader's own does", async () => {
    await prisma.guildMember.updateMany({ where: { personId: { in: [officer.id, leader.id] } }, data: { status: "PENDING", requestedAt: new Date() } });
    for (const p of [officer, leader]) {
      await prisma.character.create({
        data: { personId: p.id, firstName: p.id === officer.id ? "Miri" : "Kaal", lastName: "Own", nameKey: `${p.id === officer.id ? "miri" : "kaal"} own`, class: "MAGE", specs: { create: { slot: "MAIN", spec: "Frost", role: "DAMAGE" } } },
      });
    }
    const officerRow = await prisma.guildMember.findFirstOrThrow({ where: { personId: officer.id } });
    const leaderRow = await prisma.guildMember.findFirstOrThrow({ where: { personId: leader.id } });
    const asOfficer = latest(await list(OFFICER));
    expect(btn(asOfficer, `rc-req:approve:${officerRow.id}:`)).toBeUndefined();
    expect(text(asOfficer)).toContain("Another officer has to decide your request.");
    expect(btn(asOfficer, `rc-req:approve:${leaderRow.id}:`)).toBeDefined();
    expect(btn(latest(await list(LEADER)), `rc-req:approve:${leaderRow.id}:`)).toBeDefined();
  });
});

describe("paging 200", () => {
  it("stays within Discord's limits, never splits a request, and every id is unique", async () => {
    await asks(200);
    const ps = await pages();
    expect(ps.length).toBeGreaterThan(1);
    const seen = new Set<string>();
    ps.forEach((p, n) => {
      expect(text(p).length, `page ${n + 1}`).toBeLessThanOrEqual(4000);
      expect(flattenComponents(p).length, `page ${n + 1}`).toBeLessThanOrEqual(40);
      const pageIds = ids(p);
      expect(new Set(pageIds).size, `page ${n + 1}`).toBe(pageIds.length);
      // Every request drawn on a page has both its buttons on that page.
      for (const id of pageIds.filter((x) => x.startsWith("rc-req:approve:"))) {
        const memberId = id.split(":")[2];
        expect(pageIds.some((x) => x.startsWith(`rc-req:decline:${memberId}:`))).toBe(true);
        seen.add(memberId);
      }
      expect(text(p)).toContain(`Page ${n + 1} of ${ps.length}`);
    });
    expect(seen.size).toBe(200);
    expect(btn(ps[0], "rc-reqlist:prev:").disabled).toBe(true);
    expect(btn(ps.at(-1), "rc-reqlist:next:").disabled).toBe(true);
  }, 120_000);

  it("the fullest page with a result line, the no-channel line and an own-request card still fits 40 components", async () => {
    await asks(9);
    const p0 = latest(await list());
    const first = ids(p0).find((id) => id.startsWith("rc-req:decline:"))!;
    const form = (await press(first)).modals[0];
    const after = latest(await submit(form.custom_id, { reason: null, askAgain: "now" }));
    expect(flattenComponents(after).length).toBeLessThanOrEqual(40);
  });

  it("a forged page past the end, or not a number, lands on a real page", async () => {
    await asks(10);
    for (const page of ["99", "-1", "abc"]) {
      const p = latest(await press(`rc-reqlist:next:${guild.id}:${page}`));
      expect(text(p), page).toMatch(/Page \d+ of \d+|waiting to join/);
    }
  });
});

describe("list buttons recheck access", () => {
  it.each([["a raider", RAIDER], ["the owner", OWNER], ["an outsider", OUTSIDER]])("%s pressing Refresh, Next, Approve or Decline is refused", async (_w, userId) => {
    const [m] = await asks(1);
    const p = latest(await list());
    for (const id of [btn(p, "rc-reqlist:refresh:").custom_id, `rc-reqlist:next:${guild.id}:0`, approveId(p, m), declineId(p, m)]) {
      const i = await press(id, userId);
      expect(all(i), id).toContain(NOT_OFFICER);
      expect(i.modals).toHaveLength(0);
      expect(all(i)).not.toContain("Stormfist");
    }
  });

  it("a list button naming another server's guild shows nothing", async () => {
    const foreign = await makeGuild({ serverId: SERVER2, name: "Elsewhere" });
    const i = await press(`rc-reqlist:refresh:${foreign.id}:0`);
    expect(all(i)).toMatch(/no longer exists|Only officers/);
  });

  it("someone who lost the officer role since is refused on Refresh", async () => {
    await asks(1);
    const p = latest(await list());
    directory.removeRole(SERVER, OFFICER, OFFICER_ROLE);
    expect(all(await press(btn(p, "rc-reqlist:refresh:").custom_id))).toContain(NOT_OFFICER);
  });
});

describe("deciding from the list", () => {
  it("Approve updates the list, not the post; the post redraws once; one DM; one audit row; the result line once", async () => {
    await updateGuildSettings(directory, { kind: "person", person: leader }, guild.id, { alertsChannelId: CHANNEL });
    const team = await makeForeverTeam(guild, { name: "Main Raid" });
    const [m, other] = await asks(2);
    const postBefore = postPayloads(0).length;
    const p = latest(await list());
    // Option B: Approve turns the list message into the picker, its ids marked with the list's page.
    const opened = await press(approveId(p, m));
    const picker = latest(opened);
    expect(opened.updates).toHaveLength(1);
    for (const b of buttonLabels(picker)) {
      expect(b.id).toMatch(/^rc-req:b[a-z0-9]+:.*:list:\d+$/);
      expect(b.id.length).toBeLessThanOrEqual(100);
    }
    const undecided = latest(await press(buttonId(picker, "Team to be decided")));
    const onTeam = latest(await press(buttonId(undecided, "Main Raid")));
    const done = await press(buttonId(onTeam, "Approve"));
    await settle();
    const drawn = latest(done);
    expect(done.updates).toHaveLength(1);
    expect(text(drawn)).toMatch(new RegExp(`${namePart(0)} Stormfist approved as Trial on Main Raid, review <t:\\d+:D>\\. We'll let them know\\.`));
    expect(btn(drawn, `rc-req:approve:${m.id}:`)).toBeUndefined();
    expect(btn(drawn, `rc-req:approve:${other.id}:`)).toBeDefined();
    expect(postPayloads(0).length).toBe(postBefore + 1);
    expect(text(postPayloads(0).at(-1))).toMatch(/Approved/i);
    expect(dmsOf(client).get(`95${"0".repeat(16)}`) ?? []).toHaveLength(1);
    expect(await audits(m)).toBe(1);
    // The next draw has no result line.
    const again = latest(await press(btn(drawn, "rc-reqlist:refresh:").custom_id));
    expect(text(again)).not.toContain("We'll let them know.");
  });

  it("Decline from the list: the line, the list redrawn, the reason only in AuditText", async () => {
    const [m] = await asks(1);
    const p = latest(await list());
    const form = (await press(declineId(p, m))).modals[0];
    const done = await submit(form.custom_id, { reason: "Not this time", askAgain: "week" });
    await settle();
    expect(text(latest(done))).toContain(`${namePart(0)} Stormfist declined. We'll let them know.`);
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { action: "join.decline", targetIds: { has: m.id } } });
    expect(JSON.stringify(entry)).not.toContain("Not this time");
  });

  it("deciding the last request on the last page clamps to a real page", async () => {
    const m = await asks(9);
    const ps = await pages();
    const last = ps.at(-1);
    const lastReq = m.find((r) => btn(last, `rc-req:decline:${r.id}:`))!;
    const form = (await press(declineId(last, lastReq))).modals[0];
    const done = await submit(form.custom_id, { reason: null, askAgain: "now" });
    expect(text(latest(done))).toMatch(/waiting to join/);
    expect(btn(latest(done), "rc-reqlist:next:")?.disabled ?? true).toBe(true);
  });

  it("a request decided elsewhere: the refusal's words, the list redrawn without it, nothing written", async () => {
    const team = await makeForeverTeam(guild, { name: "Main Raid" });
    const [m] = await asks(1);
    const p = latest(await list());
    const picker = latest(await press(approveId(p, m)));
    // The leader declines it from the post meanwhile.
    const { declineRequest } = await import("@ready-check/core/joins.js");
    await declineRequest(directory, { kind: "person", person: leader }, { memberId: m.id, requestedAt: m.requestedAt.getTime(), askAgain: "now" });
    await settle();
    void team;
    const done = await press(buttonId(picker, "Approve"));
    await settle();
    expect(all(done)).toContain("Kael already declined them.");
    expect(btn(latest(done), `rc-req:approve:${m.id}:`)).toBeUndefined();
    expect(await prisma.teamMember.count({ where: { personId: m.personId } })).toBe(0);
    expect(await audits(m)).toBe(1);
  });

  it("an unmarked form (from the post) still updates the post, as today", async () => {
    await updateGuildSettings(directory, { kind: "person", person: leader }, guild.id, { alertsChannelId: CHANNEL });
    const [m] = await asks(1);
    const postId = ids(postPayloads(0).at(-1)).find((id) => id.startsWith(`rc-req:decline:${m.id}:`))!;
    expect(postId).not.toMatch(/:list/);
    const form = (await press(postId)).modals[0];
    expect(form.custom_id).not.toMatch(/:list/);
    const done = await submit(form.custom_id, { reason: null, askAgain: "now" });
    await settle();
    expect(text(latest(done))).not.toMatch(/waiting to join/);
    expect((await prisma.guildMember.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("DECLINED");
  });

  it("two officers from the list at once: one wins, one audit row, one DM", async () => {
    const [m] = await asks(1);
    const pa = latest(await list(OFFICER));
    const pb = latest(await list(LEADER));
    const fa = latest(await press(approveId(pa, m), OFFICER));
    const fb = (await press(declineId(pb, m), LEADER)).modals[0];
    const [a, b] = await Promise.all([press(buttonId(fa, "Approve"), OFFICER), submit(fb.custom_id, { reason: "x", askAgain: "now" }, LEADER)]);
    await settle();
    expect(await audits(m)).toBe(1);
    expect(dmsOf(client).get(`95${"0".repeat(16)}`) ?? []).toHaveLength(1);
    expect(all(a) + all(b)).toMatch(/already (approved|declined) them/);
  });
});

// Added in the build, for the contract's "Settled after the reviews".
describe("the list mark", () => {
  it("is parsed strictly: anything but list:<1 to 3 digits> is refused, and opens no form", async () => {
    const [m] = await asks(1);
    const ms = m.requestedAt.getTime();
    for (const id of [`rc-req:approve:${m.id}:${ms}:list`, `rc-req:approve:${m.id}:${ms}:list:abc`, `rc-req:approve:${m.id}:${ms}:list:1234`, `rc-req:approve:${m.id}:${ms}:lists:1`, `rc-req:approve:${m.id}:${ms}:list:1:x`]) {
      const i = await press(id);
      expect(all(i), id).toContain("Something went wrong handling that.");
      expect(i.modals, id).toHaveLength(0);
    }
  });

  it("never skips a check: a raider's marked form is refused and writes nothing", async () => {
    const [m] = await asks(1);
    const done = await submit(`rc-req:decline-form:${m.id}:${m.requestedAt.getTime()}:list:0`, { reason: null, askAgain: "now" }, RAIDER);
    expect(all(done)).toContain(NOT_OFFICER);
    expect(await audits(m)).toBe(0);
  });

  it("a marked press for a request of another server's guild says the guild is gone", async () => {
    const foreign = await makeGuild({ serverId: SERVER2, name: "Elsewhere" });
    const asker = await makePerson({ discordId: "960000000000000001", displayName: "Far" });
    const row = await makeGuildMember(foreign, asker, { status: "PENDING" });
    const i = await press(`rc-req:approve:${row.id}:${row.requestedAt?.getTime() ?? 0}:list:0`);
    expect(all(i)).toContain("This guild no longer exists.");
    expect(i.modals).toHaveLength(0);
  });

  it("a stale press from the list redraws the list, then says why privately", async () => {
    const [m] = await asks(1);
    const p = latest(await list());
    const { declineRequest } = await import("@ready-check/core/joins.js");
    await declineRequest(directory, { kind: "person", person: leader }, { memberId: m.id, requestedAt: m.requestedAt.getTime(), askAgain: "now" });
    await settle();
    const i = await press(approveId(p, m));
    expect(i.updates).toHaveLength(1);
    expect(text(i.updates[0])).toContain("Nobody is waiting to join.");
    expect(i.followUps.map(text).join("\n")).toContain("Kael already declined them.");
    expect(isEphemeral(i.followUps[0])).toBe(true);
  });
});
