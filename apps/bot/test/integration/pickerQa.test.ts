import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import { approveRequest, declineRequest, requestToJoin, resetJoinAttempts, withdrawRequest } from "@ready-check/core/joins.js";
import { createCharacter } from "@ready-check/core/characters.js";
import { updateGuildSettings } from "@ready-check/core/guilds.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import type { Guild, GuildMember, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import type { Command } from "../../src/commands/index.js";
import * as join from "../../src/commands/join.js";
import { handleRequest } from "../../src/interactions/joinRequests.js";
import { routeInteraction } from "../../src/interactions/router.js";
import { joinPostsIdle, resetJoinPosts, startJoinPosts, sweepJoinPosts } from "../../src/lib/joinPosts.js";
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

// QA for Approve's picker on Discord, on top of the build's own
// joinRequestsQa.test.ts: teams changing while it's open, 0, 1, 20 and 21
// teams, another server's tap, and pickers left open from before. Goes in
// apps/bot/test/integration/.

const SERVER = "111111111111111111";
const LEADER_ROLE = "501";
const OFFICER_ROLE = "502";
const LEADER = "900000000000000001";
const OFFICER = "900000000000000002";
const ASKER = "900000000000000005";
const OTHER = "900000000000000006";
const CHANNEL = "333333333333333333";

let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let leader: Person;
let officer: Person;
let asker: Person;
let channel: FakeChannel;
let client: ReturnType<typeof fakeClient>;
let stop: (() => void) | undefined;
const discordGuild = fakeGuild({ id: SERVER });
const as = (person: Person): Actor => ({ kind: "person", person });
const base = (userId: string) => ({ userId, guild: discordGuild as never, client });

function setup({ closedDms = [] as string[], channelServer = SERVER } = {}) {
  channel = fakeChannel(CHANNEL, { guildId: channelServer });
  client = fakeClient({ channels: [channel], closedDms });
  stop = startJoinPosts(client);
}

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
  team = await makeForeverTeam(guild, { name: "Main Raid" });
  directory = new FakeDirectory()
    .join(SERVER, LEADER, [LEADER_ROLE])
    .join(SERVER, OFFICER, [OFFICER_ROLE])
    .join(SERVER, ASKER)
    .join(SERVER, OTHER);
  join.setJoinDirectory(() => directory);
  await updateGuildSettings(directory, as(leader), guild.id, { alertsChannelId: CHANNEL });
});
afterEach(() => {
  stop?.();
  stop = undefined;
});

const settle = async () => {
  await new Promise<void>((r) => setImmediate(() => setImmediate(r)));
  await joinPostsIdle();
};
const ids = (payload: unknown) => flattenComponents(payload as never).map((c) => c.custom_id ?? c.customId).filter(Boolean) as string[];
const reqIds = (payload: unknown) => ids(payload).filter((i) => i.startsWith("rc-req:"));
const latest = () => channel.sent[0]!.payloads.at(-1) as never;
const row = () => prisma.guildMember.findFirstOrThrow({ where: { personId: asker.id, guildId: guild.id } });

async function ask(opts: { note?: string; commitment?: "EVERY_RAID" | "WHEN_FREE"; settled?: boolean } = {}): Promise<GuildMember> {
  const r = await requestToJoin(directory, as(asker), {
    guildId: guild.id,
    fromServerId: SERVER,
    commitment: opts.commitment ?? "EVERY_RAID",
    note: opts.note,
    character: { firstName: "Zul", lastName: "Ky", wowClass: "ROGUE", main: "Subtlety", off: "Combat" },
  });
  if (opts.settled !== false) await settle();
  return r;
}

const idFor = (action: "approve" | "decline") => reqIds(latest()).find((i) => i.startsWith(`rc-req:${action}:`))!;

async function press(action: "approve" | "decline", userId = OFFICER, id = idFor(action)) {
  const button = fakeButton(id, base(userId));
  await handleRequest(button);
  return button;
}

/** The form's fields by custom id (each label's component). */
const fieldsOf = (form: { components: { component?: { custom_id?: string } }[] }) =>
  new Map(form.components.map((c) => c.component).filter(Boolean).map((c) => [c!.custom_id!, c as any]));

// Option B (2026-12-28): Approve answers with a private picker, not a form.
// The form tests below were rewritten for it, keeping what each checked.

/** Approve's picker, as the post's press answers it. */
async function picker(userId = OFFICER) {
  const button = await press("approve", userId);
  const view = button.replies[0] as never;
  expect(view, "Approve answered with the picker").toBeTruthy();
  return view;
}

/** One tap on the picker by its label; returns the redrawn message. */
async function tap(view: never, label: string, userId = OFFICER) {
  const b = fakeButton(buttonId(view, label), base(userId));
  await handleRequest(b);
  await settle();
  return b.updates[0] as never;
}

async function approveVia(taps: string[], userId = OFFICER) {
  let view = await picker(userId);
  for (const label of [...taps, "Approve"]) view = await tap(view, label, userId);
  return view;
}


const labels = (view: never) => buttonLabels(view).map((b) => b.label);
const teams = async (n: number) => {
  for (let i = 2; i <= n; i++) await makeForeverTeam(guild, { name: `Team ${String(i).padStart(2, "0")}` });
};

/** The team they were placed on, or null when they're a Freelancer. */
const placedOn = async () => (await prisma.teamMember.findFirst({ where: { personId: asker.id, endedAt: null } }))?.teamId ?? null;
const gone = () => prisma.team.update({ where: { id: team.id }, data: { removedAt: new Date() } });
const approveButton = (view: never) => buttonLabels(view).find((b) => b.label.startsWith("Approve "))!;

describe("QA: teams changing while the picker is open", () => {
  it("a team added: the pick resets and nothing is decided", async () => {
    setup();
    await ask();
    const view = await picker();
    await makeForeverTeam(guild, { name: "Alt Raid" });
    const after = await tap(view, "Approve");
    expect(payloadText(after)).toContain("The guild's teams changed, so the pick was reset.");
    expect((await row()).status).toBe("PENDING");
    expect(labels(after)).toEqual(["Raider", "✓ Trial", "Freelancer", "Alt Raid", "Main Raid", "Approve Zul", "Cancel"]);
  });

  it("a team renamed: the pick stays, the new name shows", async () => {
    setup();
    await makeForeverTeam(guild, { name: "Alt Raid" });
    await ask();
    const view = await tap(await picker(), "Main Raid");
    await prisma.team.update({ where: { id: team.id }, data: { name: "Core Raid", nameKey: "core raid" } });
    const redrawn = await tap(view, "Raider");
    expect(payloadText(redrawn)).not.toContain("pick was reset");
    expect(labels(redrawn)).toEqual(expect.arrayContaining(["✓ Core Raid", "Alt Raid"]));
    await tap(redrawn, "Approve");
    expect(await placedOn()).toBe(team.id);
  });

  it("the picked team removed: reset, nothing decided", async () => {
    setup();
    await makeForeverTeam(guild, { name: "Alt Raid" });
    await ask();
    const view = await tap(await picker(), "Main Raid");
    await gone();
    const after = await tap(view, "Approve");
    expect(payloadText(after)).toContain("pick was reset");
    expect((await row()).status).toBe("PENDING");
  });
});

describe("QA: 0, 1, 20 and 21 teams", () => {
  it("0 teams: a Freelancer is approved; a Trial can't be, and it says why", async () => {
    await gone();
    setup();
    await ask({ commitment: "WHEN_FREE" });
    const free = await picker();
    const trial = await tap(free, "Trial");
    expect(payloadText(trial)).toContain("This guild has no team yet.");
    expect(approveButton(trial).disabled).toBe(true);
    // Discord never sends a disabled button's press, so this one is forged.
    const forged = fakeButton(approveButton(trial).id, base(OFFICER));
    await handleRequest(forged);
    expect((await row()).status).toBe("PENDING");
    expect(payloadText(await tap(trial, "Freelancer"))).toContain("They can sign up for any raid.");
    await tap(free, "Approve");
    expect(await row()).toMatchObject({ status: "APPROVED", decidedType: "FREE_LANCER", decidedTeamId: null });
  });

  it("several teams, none picked: a forged Approve decides nothing", async () => {
    await makeForeverTeam(guild, { name: "Alt Raid" });
    setup();
    await ask();
    const forged = fakeButton(approveButton(await picker()).id, base(OFFICER));
    await handleRequest(forged);
    expect((await row()).status).toBe("PENDING");
    expect(await placedOn()).toBeNull();
  });

  it("20 teams: every one can be picked, and the last is recorded", async () => {
    setup();
    await teams(20);
    await ask();
    const view = await tap(await picker(), "Team 20");
    expect(flattenComponents(view).length).toBeLessThanOrEqual(40);
    await tap(view, "Approve");
    expect((await prisma.team.findUniqueOrThrow({ where: { id: (await placedOn())! } })).name).toBe("Team 20");
  });

  it("21 teams: a Trial goes to the website, a Freelancer is approved here", async () => {
    setup();
    await teams(21);
    await ask();
    const view = await picker();
    expect(payloadText(view)).toContain("approve on the website");
    await handleRequest(fakeButton(approveButton(view).id, base(OFFICER)));
    expect((await row()).status).toBe("PENDING");
    await tap(await tap(view, "Freelancer"), "Approve");
    expect((await row()).decidedType).toBe("FREE_LANCER");
  });
});

describe("QA: a picker left open from before", () => {
  it.each(["ok", "l", "f"])("an older one's tap (c%s) redraws today's choices and decides nothing", async (old) => {
    setup();
    await ask();
    const r = await row();
    const b = fakeButton(`rc-req:c${old}:${r.id}:${r.requestedAt.getTime()}:fL0:abcdef`, base(OFFICER));
    await handleRequest(b);
    expect(payloadText(b.updates[0] as never)).toContain("Approve has changed. Pick again.");
    expect(labels(b.updates[0] as never)).toEqual(["Raider", "✓ Trial", "Freelancer", "Approve Zul", "Cancel"]);
    expect((await row()).status).toBe("PENDING");
  });
});

describe("QA: who may tap", () => {
  it("a tap from another server decides nothing", async () => {
    setup();
    await ask();
    const view = await picker();
    const b = fakeButton(buttonId(view, "Approve"), { userId: OFFICER, guild: fakeGuild({ id: "444444444444444444" }) as never, client });
    await handleRequest(b);
    expect((await row()).status).toBe("PENDING");
  });

  it("a request decided from the site while the picker is open: Approve says so and decides nothing more", async () => {
    setup();
    await ask();
    const view = await picker();
    const r = await row();
    await approveRequest(directory, as(leader), { memberId: r.id, requestedAt: r.requestedAt, type: "RAIDER", teamId: team.id });
    const after = await tap(view, "Approve");
    expect(payloadText(after)).toContain("already approved them");
    expect(await prisma.auditLog.count({ where: { action: "join.approve" } })).toBe(1);
  });
});
