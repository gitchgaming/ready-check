import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setFeatures } from "@ready-check/core/features.js";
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

// QA for PR 92 on Discord with every switch off: a guild with its one team,
// Approve from the post, a Freelancer request from before the switch, and an
// open picker that still has Freelancer picked. Goes in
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
const allOff = () => setFeatures({ freelancers: false, multipleGuilds: false, multipleTeams: false, alts: false });
afterEach(() => setFeatures());

describe("QA: every switch off, one team", () => {
  it("Approve from the post: Raider and Trial only, no team boxes, and Approve puts them on the one team", async () => {
    allOff();
    setup();
    await ask();
    const view = await picker();
    expect(labels(view)).toEqual(["Raider", "✓ Trial", "Approve Zul", "Cancel"]);
    const done = await tap(view, "Approve");
    expect(payloadText(done)).toContain("approved as Trial on Main Raid");
    expect(await prisma.teamMember.count({ where: { personId: asker.id, teamId: team.id, endedAt: null } })).toBe(1);
    expect(payloadText(latest())).not.toMatch(/to be decided/i);
  });

  it("a Freelancer request made before the switch went off starts as a Trial, with no Freelancer box", async () => {
    setup();
    await ask({ commitment: "WHEN_FREE" });
    allOff();
    const view = await picker();
    expect(labels(view)).toEqual(["Raider", "✓ Trial", "Approve Zul", "Cancel"]);
  });

  it("a picker opened before the switch went off, still on Freelancer: Approve says why in words, decides nothing, and offers Raider and Trial", async () => {
    setup();
    await ask({ commitment: "WHEN_FREE" });
    const view = await picker();
    allOff();
    const after = await tap(view, "Approve");
    expect(payloadText(after)).toContain("Freelancers aren't switched on. Approve as a Raider or Trial.");
    expect((await row()).status).toBe("PENDING");
    expect(labels(after)).not.toContain("✓ Freelancer");
    const trial = await tap(after, "Trial");
    await tap(trial, "Approve");
    expect((await row()).status).toBe("APPROVED");
  });
});
