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

// QA for PR 90 above Discord's 20 teams: a Raider or Trial gets no team
// choice and waits for the site; a Freelancer keeps Pick now (any team) or
// Decide later. Goes in apps/bot/test/integration/.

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


const freelancerRow = () => prisma.guildFreelancer.findFirst({ where: { guildId: guild.id, personId: asker.id, endedAt: null } }) as Promise<any>;
const labels = (view: never) => buttonLabels(view).map((b) => b.label);
/** An Approve message as PR 89 drew it, before this change: its ids, rebuilt by hand. */
const oldId = (r: GuildMember, tap: string, state: string, fp: string) => `rc-req:b${tap}:${r.id}:${r.requestedAt.getTime()}:${state}:${fp}`;
const fpOf = async () => {
  const { fingerprint } = await import("../../src/lib/approvePicker.js");
  return fingerprint(await prisma.team.findMany({ where: { guildId: guild.id, removedAt: null }, select: { id: true, name: true } }));
};


const many = async (n: number) => {
  for (let i = 2; i <= n; i++) await makeForeverTeam(guild, { name: `Team ${String(i).padStart(2, "0")}` });
};

describe("QA: above 20 teams", () => {
  it("a Raider or Trial: no Pick now or Decide later, no team boxes, the site line; Approve waits with no team", async () => {
    setup();
    await many(21);
    await ask();
    const view = await picker();
    const l = labels(view);
    expect(l.some((x) => /Pick now|Decide later/.test(x))).toBe(false);
    expect(l.some((x) => /Team \d/.test(x))).toBe(false);
    expect(payloadText(view)).toContain("approve on the site");
    expect(flattenComponents(view).length).toBeLessThanOrEqual(40);
    const raider = await tap(view, "Raider");
    expect(labels(raider).some((x) => /Pick now|Decide later/.test(x))).toBe(false);
    await tap(raider, "Approve");
    expect(await row()).toMatchObject({ status: "APPROVED", decidedType: "RAIDER", decidedTeamId: null });
  });

  it("a forged Pick now with a team bit, above 20, decides nothing it didn't draw", async () => {
    setup();
    await many(21);
    const r = await ask();
    const view = await picker();
    const ok = buttonId(view, "Approve");
    const forged = ok.replace(/:t[nlNL][0-9a-f]+:/, ":tN1:");
    const b = fakeButton(forged, base(OFFICER));
    await handleRequest(b);
    const now = await row();
    if (now.status === "APPROVED") expect(now.decidedTeamId).toBeNull();
    void r;
  });

  it("a Freelancer: Pick now is any team; Decide later is limited with no teams", async () => {
    setup();
    await many(21);
    await ask({ commitment: "WHEN_FREE" });
    const view = await picker();
    const l = labels(view);
    expect(l.some((x) => x.endsWith("Pick now"))).toBe(true);
    expect(l.some((x) => x.endsWith("Decide later"))).toBe(true);
    expect(l.some((x) => /Team \d/.test(x))).toBe(false);
    expect(flattenComponents(view).length).toBeLessThanOrEqual(40);
    await tap(view, "Approve");
    expect((await freelancerRow()).limited).toBe(false);
  });

  it("a Freelancer, Decide later above 20: limited with no rows", async () => {
    setup();
    await many(21);
    await ask({ commitment: "WHEN_FREE" });
    await approveVia(["Decide later"]);
    const f = await freelancerRow();
    expect(f.limited).toBe(true);
    expect(await (prisma as any).guildFreelancerTeam.count({ where: { guildFreelancerId: f.id } })).toBe(0);
  });

  it("exactly 20 teams: a Trial on Pick now still picks a team, within 40 components", async () => {
    setup();
    await many(20);
    await ask();
    let view = await picker();
    view = await tap(view, "Pick now");
    view = await tap(view, "Team 07");
    expect(flattenComponents(view).length).toBeLessThanOrEqual(40);
    await tap(view, "Approve");
    const t = await prisma.team.findFirstOrThrow({ where: { guildId: guild.id, name: "Team 07" } });
    expect((await row()).decidedTeamId).toBe(t.id);
  });
});
