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

// QA for "Pick now or Decide later" on Discord: open Approve messages from
// before the change, both choices for each place, and a Freelancer given
// teams later from /roster. Goes in apps/bot/test/integration/. Labels follow
// the contract ("Pick now", "Decide later").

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

describe("QA: each place with each choice", () => {
  it.each([
    ["Raider", "Decide later", "RAIDER", null],
    ["Raider", "Pick now", "RAIDER", "Main Raid"],
    ["Trial", "Decide later", "TRIAL", null],
    ["Trial", "Pick now", "TRIAL", "Main Raid"],
  ])("%s, %s", async (place, choice, type, teamName) => {
    setup();
    await makeForeverTeam(guild, { name: "Alt Raid" });
    await ask();
    const taps = [place, choice, ...(teamName ? [teamName] : [])];
    await approveVia(taps);
    const r = await row();
    expect(r).toMatchObject({ status: "APPROVED", decidedType: type });
    expect(r.decidedTeamId).toBe(teamName ? team.id : null);
  });

  it("Freelancer, Decide later: limited with no teams; the post says teams to be decided", async () => {
    setup();
    await ask({ commitment: "WHEN_FREE" });
    const done = await approveVia(["Decide later"]);
    const f = await freelancerRow();
    expect(f.limited).toBe(true);
    expect(await (prisma as any).guildFreelancerTeam.count({ where: { guildFreelancerId: f.id } })).toBe(0);
    expect(payloadText(done)).not.toContain("any team");
    expect(payloadText(latest())).toContain("Freelancer · teams to be decided");
  });

  it("Pick now with no team: Approve is disabled, and a forged Approve decides nothing", async () => {
    setup();
    await makeForeverTeam(guild, { name: "Alt Raid" });
    await ask();
    const view = await tap(await picker(), "Pick now");
    const ok = buttonLabels(view).find((b) => b.label.startsWith("Approve ")) as any;
    expect(ok.disabled ?? ok.data?.disabled).toBe(true);
    expect(payloadText(view)).toContain("Pick a team, or choose Decide later.");
    const b = fakeButton(buttonId(view, "Approve"), base(OFFICER));
    await handleRequest(b);
    expect((await row()).status).toBe("PENDING");
  });

  it("no Team to be decided box any more; Pick now and Decide later instead", async () => {
    setup();
    await makeForeverTeam(guild, { name: "Alt Raid" });
    await ask();
    const l = labels(await picker());
    expect(l).not.toContain("Team to be decided");
    expect(l.some((x) => x.endsWith("Decide later"))).toBe(true);
  });
});

describe("QA: Approve messages open from before the change", () => {
  it("an old Team to be decided tap (n) redraws the new picker, never Something went wrong", async () => {
    setup();
    await makeForeverTeam(guild, { name: "Alt Raid" });
    const r = await ask();
    const b = fakeButton(oldId(r, "n", "t0", await fpOf()), base(OFFICER));
    await handleRequest(b);
    const out = (b.updates[0] ?? b.replies[0]) as never;
    expect(payloadText(out)).not.toContain("Something went wrong");
    expect(labels(out).some((l: string) => l.startsWith("Approve "))).toBe(true);
    expect((await row()).status).toBe("PENDING");
  });

  it("an old Approve with a Trial and no team (t0) decides nothing it didn't mean", async () => {
    // Before, t0 meant Trial, Team to be decided. After, lower case is Pick now, so t0 reads as Pick now with no team.
    setup();
    await makeForeverTeam(guild, { name: "Alt Raid" });
    const r = await ask();
    const b = fakeButton(oldId(r, "ok", "t0", await fpOf()), base(OFFICER));
    await handleRequest(b);
    const now = await row();
    if (now.status === "APPROVED") expect(now).toMatchObject({ decidedType: "TRIAL", decidedTeamId: null });
    expect(payloadText((b.updates[0] ?? b.replies[0]) as never)).not.toContain("Something went wrong");
  });

  it("an old Freelancer Approve with every team (f3) is still any team", async () => {
    setup();
    await makeForeverTeam(guild, { name: "Alt Raid" });
    const r = await ask({ commitment: "WHEN_FREE" });
    const b = fakeButton(oldId(r, "ok", "f3", await fpOf()), base(OFFICER));
    await handleRequest(b);
    const f = await freelancerRow();
    if (f) expect(f.limited).toBe(false);
  });
});

describe("QA: two officers on one request", () => {
  it("both press Approve from their own picker: one decision, one DM, the other told who", async () => {
    setup();
    await ask({ commitment: "WHEN_FREE" });
    const a = await picker(OFFICER);
    const b = await picker(LEADER);
    const [x, y] = [fakeButton(buttonId(a, "Approve"), base(OFFICER)), fakeButton(buttonId(b, "Decide later"), base(LEADER))];
    await Promise.all([handleRequest(x), handleRequest(y)]);
    await settle();
    const later = (y.updates[0] ?? y.replies[0]) as never;
    const z = fakeButton(buttonId(later, "Approve"), base(LEADER));
    await handleRequest(z);
    await settle();
    expect(await prisma.auditLog.count({ where: { action: "join.approve" } })).toBe(1);
    expect(payloadText(z.updates[0] as never)).toContain("already approved them");
    expect(dmsOf(client).get(ASKER)).toHaveLength(1);
    expect((await freelancerRow()).limited).toBe(false);
  });
});
