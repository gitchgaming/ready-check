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

// QA for PR 89 (option B's picker on Discord), on top of the build's own
// joinRequestsQa.test.ts: teams changing while it's open, 0, 1, 20 and 21
// teams, another server's tap, and what core records for each pick. Goes in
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


const freelancerRow = () => prisma.guildFreelancer.findFirst({ where: { guildId: guild.id, personId: asker.id, endedAt: null } }) as Promise<any>;
const limitTeams = async () => {
  const f = await freelancerRow();
  return ((await (prisma as any).guildFreelancerTeam.findMany({ where: { guildFreelancerId: f.id, endedAt: null } })) as { teamId: string }[]).map((r) => r.teamId);
};
const labels = (view: never) => buttonLabels(view).map((b) => b.label);
const teams = async (n: number) => {
  for (let i = 2; i <= n; i++) await makeForeverTeam(guild, { name: `Team ${String(i).padStart(2, "0")}` });
};

describe("QA: Freelancer picks and what core records", () => {
  it("every team left selected: any team, no limit rows", async () => {
    setup();
    await makeForeverTeam(guild, { name: "Alt Raid" });
    await ask({ commitment: "WHEN_FREE" });
    const done = await approveVia([]);
    expect(payloadText(done)).toContain("Zul Ky approved as Freelancer for any team.");
    expect((await freelancerRow()).limited).toBe(false);
  });

  it("one team unselected: limited to the rest, named on the result line", async () => {
    setup();
    const alt = await makeForeverTeam(guild, { name: "Alt Raid" });
    await ask({ commitment: "WHEN_FREE" });
    const done = await approveVia(["Alt Raid"]);
    expect(payloadText(done)).toContain("Zul Ky approved as Freelancer for Main Raid only.");
    expect((await freelancerRow()).limited).toBe(true);
    expect(await limitTeams()).toEqual([team.id]);
    expect(await limitTeams()).not.toContain(alt.id);
  });

  it("unselect then select again: any team, as the site sends", async () => {
    setup();
    await makeForeverTeam(guild, { name: "Alt Raid" });
    await ask({ commitment: "WHEN_FREE" });
    await approveVia(["Alt Raid", "Alt Raid"]);
    expect((await freelancerRow()).limited).toBe(false);
  });
});

describe("QA: teams changing while the picker is open", () => {
  it("a team added: the picks reset, nothing is decided, and the next Approve is any team, the new one included", async () => {
    setup();
    await ask({ commitment: "WHEN_FREE" });
    const view = await picker();
    await makeForeverTeam(guild, { name: "Alt Raid" });
    const after = await tap(view, "Approve");
    expect(payloadText(after)).toContain("The guild's teams changed, so the picks were reset.");
    expect((await row()).status).toBe("PENDING");
    expect(labels(after)).toEqual(expect.arrayContaining(["✓ Alt Raid", "✓ Main Raid"]));
    await tap(after, "Approve");
    expect((await freelancerRow()).limited).toBe(false);
  });

  it("a team renamed: the picks stay, the new name shows", async () => {
    setup();
    const alt = await makeForeverTeam(guild, { name: "Alt Raid" });
    await ask({ commitment: "WHEN_FREE" });
    // Choosing Pick now themselves keeps it when the place changes (UX: until then a place switch starts afresh).
    const view = await tap(await tap(await picker(), "Pick now"), "Alt Raid");
    await prisma.team.update({ where: { id: team.id }, data: { name: "Core Raid", nameKey: "core raid" } });
    const redrawn = await tap(view, "Raider");
    expect(payloadText(redrawn)).not.toContain("picks were reset");
    // From Freelancer with one team selected, Raider keeps it.
    expect(labels(redrawn)).toContain("✓ Core Raid");
    expect(labels(redrawn)).toContain("Alt Raid");
    void alt;
  });

  it("the only selected team removed: reset, nothing decided", async () => {
    setup();
    await makeForeverTeam(guild, { name: "Alt Raid" });
    await ask();
    const view = await tap(await tap(await picker(), "Pick now"), "Main Raid");
    await prisma.team.update({ where: { id: team.id }, data: { removedAt: new Date() } });
    const after = await tap(view, "Approve");
    expect(payloadText(after)).toContain("picks were reset");
    expect((await row()).status).toBe("PENDING");
  });
});

describe("QA: 0, 1, 20 and 21 teams", () => {
  it("0 teams: a Freelancer has no Teams row, says so, and is approved for any team", async () => {
    await prisma.team.update({ where: { id: team.id }, data: { removedAt: new Date() } });
    setup();
    await ask({ commitment: "WHEN_FREE" });
    const view = await picker();
    expect(labels(view)).toEqual(["Raider", "Trial", "✓ Freelancer", "Approve Zul", "Cancel"]);
    expect(payloadText(view)).toContain("This guild has no teams yet. They can sign up for any team you add.");
    await tap(view, "Approve");
    expect((await freelancerRow()).limited).toBe(false);
  });

  it("0 teams: a Raider or Trial has no Teams choice, and waits for a team", async () => {
    await prisma.team.update({ where: { id: team.id }, data: { removedAt: new Date() } });
    setup();
    await ask();
    const view = await picker();
    expect(labels(view)).toEqual(["Raider", "✓ Trial", "Freelancer", "Approve Zul", "Cancel"]);
    expect(payloadText(view)).toContain("The officers pick a team soon.");
  });

  it("1 team: a Freelancer's only team is selected and can't be unselected", async () => {
    setup();
    await ask({ commitment: "WHEN_FREE" });
    const view = await picker();
    const only = buttonLabels(view).find((b) => b.label === "✓ Main Raid") as any;
    expect(only?.disabled ?? only?.data?.disabled).toBe(true);
    expect(payloadText(view)).toContain("At least one team stays selected.");
    await tap(view, "Approve");
    expect((await freelancerRow()).limited).toBe(false);
  });

  it("20 teams: a Freelancer limited to one fits and is recorded", async () => {
    setup();
    await teams(20);
    await ask({ commitment: "WHEN_FREE" });
    let view = await picker();
    for (let i = 2; i <= 20; i++) view = await tap(view, `Team ${String(i).padStart(2, "0")}`);
    expect(flattenComponents(view).length).toBeLessThanOrEqual(40);
    await tap(view, "Approve");
    expect(await limitTeams()).toEqual([team.id]);
  });

  it("21 teams: a Freelancer on Pick now is any team", async () => {
    setup();
    await teams(21);
    await ask({ commitment: "WHEN_FREE" });
    await approveVia([]);
    expect((await freelancerRow()).limited).toBe(false);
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
    await approveRequest(directory, as(leader), { memberId: r.id, requestedAt: r.requestedAt, type: "RAIDER" });
    const after = await tap(view, "Approve");
    expect(payloadText(after)).toContain("already approved them");
    expect(await prisma.auditLog.count({ where: { action: "join.approve" } })).toBe(1);
  });
});
