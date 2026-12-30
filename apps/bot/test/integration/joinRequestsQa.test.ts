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

// QA for E4's Discord side (the e4-approve contract): the cases the
// builder's joinPosts.test.ts leaves out. The post's note and characters,
// a decision racing the first post, channels it can't use, the forms'
// fields, every refusal a press or a submit can meet, and the outcome
// notice: only on a new private reply, once, and kept when that reply fails.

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

async function submit(action: "approve" | "decline", values: Record<string, string | null>, userId = OFFICER, fromMessage = true) {
  const button = await press(action, userId);
  const form = button.modals[0];
  expect(form, payloadText((button.replies[0] ?? {}) as never)).toBeTruthy();
  const done = fakeModalSubmit(form.custom_id, values, { ...base(userId), fromMessage });
  await handleRequest(done);
  await settle();
  return { button, form, done };
}

// ---------------------------------------------------------------- the post

describe("QA: the post", () => {
  it("cuts the note at 10 lines with an ellipsis, escapes it, and never pings", async () => {
    setup();
    await ask({ note: "one\ntwo\nthree\nfour\n**five**\n6\n7\n8\n9\n10\nsix\n<@&123> seven" });
    const text = payloadText(latest());
    expect(text).toContain("> one");
    expect(text).toContain("> \\*\\*five\\*\\*");
    expect(text).toContain("> …");
    expect(text).not.toContain("six");
    expect(text).not.toContain("seven");
    expect((latest() as { allowedMentions: unknown }).allowedMentions).toEqual({ parse: [] });
  });

  it("with no note shows no Note line, and says Freelancer for a when-free request", async () => {
    setup();
    await ask({ commitment: "WHEN_FREE" });
    const text = payloadText(latest());
    expect(text).not.toContain("Note:");
    expect(text).toContain("Wants to join as a Freelancer");
  });

  it("lists several characters, the first as main", async () => {
    setup();
    await createCharacter(directory, as(asker), { personId: asker.id, firstName: "Ala", lastName: "Ron", wowClass: "PRIEST", main: "Holy" });
    await createCharacter(directory, as(asker), { personId: asker.id, firstName: "Bel", lastName: "Dor", wowClass: "WARRIOR", main: "Arms" });
    await requestToJoin(directory, as(asker), { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID" });
    await settle();
    const text = payloadText(latest());
    expect(text).toMatch(/\*\*Ala Ron\*\*, Priest · Holy \(main\)/);
    expect(text).toMatch(/\*\*Bel Dor\*\*, Warrior · Arms/);
  });

  it("a decision made before the first post is drawn gives one post, already decided, with no buttons", async () => {
    setup();
    const r = await ask({ settled: false });
    await approveRequest(directory, as(officer), { memberId: r.id, requestedAt: r.requestedAt.getTime(), type: "TRIAL" });
    await settle();
    expect(channel.sent).toHaveLength(1);
    expect(payloadText(latest())).toContain(`**Approved** by <@${OFFICER}>`);
    expect(reqIds(latest())).toHaveLength(0);
  });

  it("posts nothing when the guild has no officer channel", async () => {
    setup();
    await prisma.guild.update({ where: { id: guild.id }, data: { alertsChannelId: null } });
    await ask();
    expect(channel.sent).toHaveLength(0);
    expect((await row()).requestMessageId).toBeNull();
  });

  it("a channel that refuses the post only logs: nothing is recorded, and the next sweep posts it", async () => {
    setup();
    const realSend = channel.send.bind(channel);
    channel.send = async () => {
      throw Object.assign(new Error("Missing Permissions"), { code: 50013 });
    };
    await ask();
    expect((await row()).requestMessageId).toBeNull();
    channel.send = realSend;
    await sweepJoinPosts(client, SERVER);
    await settle();
    expect(channel.sent).toHaveLength(1);
    expect((await row()).requestMessageId).toBe(channel.sent[0]!.id);
  });

  it("the channel of another server posts nothing on the sweep either", async () => {
    setup({ channelServer: "222222222222222222" });
    await ask();
    await sweepJoinPosts(client, SERVER);
    await settle();
    expect(channel.sent).toHaveLength(0);
  });

  it("a deleted post isn't posted again once the request is decided", async () => {
    setup();
    const r = await ask();
    channel.sent[0]!.deleted = true;
    await approveRequest(directory, as(officer), { memberId: r.id, requestedAt: r.requestedAt.getTime(), type: "TRIAL" });
    await settle();
    expect(channel.sent).toHaveLength(1);
    expect((await row()).requestMessageId).toBeNull();
  });

  it("the sweep never posts a withdrawn request", async () => {
    setup();
    await prisma.guild.update({ where: { id: guild.id }, data: { alertsChannelId: null } });
    await ask();
    await withdrawRequest(directory, as(asker), guild.id);
    await prisma.guild.update({ where: { id: guild.id }, data: { alertsChannelId: CHANNEL } });
    await sweepJoinPosts(client, SERVER);
    await settle();
    expect(channel.sent).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- the forms

describe("QA: the forms", () => {
  it("Approve's picker: Trial picked, Pick now with the only team, only live teams; with two teams, Decide later", async () => {
    setup();
    const gone = await makeForeverTeam(guild, { name: "Old Raid" });
    await prisma.team.update({ where: { id: gone.id }, data: { removedAt: new Date() } });
    await ask();
    const labels = buttonLabels(await picker()).map((b) => b.label);
    expect(labels).toEqual(["Raider", "✓ Trial", "Freelancer", "✓ Pick now", "Decide later", "✓ Main Raid", "Approve Zul", "Cancel"]);
    await makeForeverTeam(guild, { name: "Alt Raid" });
    const two = await picker();
    expect(buttonLabels(two).map((b) => b.label)).toEqual(["Raider", "✓ Trial", "Freelancer", "Pick now", "✓ Decide later", "Approve Zul", "Cancel"]);
    expect(buttonLabels(await tap(two, "Pick now")).map((b) => b.label)).toEqual(["Raider", "✓ Trial", "Freelancer", "✓ Pick now", "Decide later", "Alt Raid", "Main Raid", "Approve Zul", "Cancel"]);
  });

  it("20 teams fit Discord's limits; a 21st sends team choices to the site", async () => {
    setup();
    for (let i = 2; i <= 20; i++) await makeForeverTeam(guild, { name: `Team ${String(i).padStart(2, "0")}` });
    await ask();
    const full = await tap(await picker(), "Pick now");
    expect(buttonLabels(full).filter((b) => /^(?:✓ )?Team \d/.test(b.label)).length).toBe(19);
    const all = flattenComponents(full);
    expect(all.length).toBeLessThanOrEqual(40);
    for (const b of buttonLabels(full)) expect(b.id.length).toBeLessThanOrEqual(100);
    await makeForeverTeam(guild, { name: "Team 21" });
    const over = await picker();
    expect(buttonLabels(over).map((b) => b.label)).toEqual(["Raider", "✓ Trial", "Freelancer", "Approve Zul", "Cancel"]);
    expect(payloadText(over)).toContain("more teams than fit here. To choose teams, approve on the site.");
  });

  it("Decline's form: an optional reason and one checkbox, Let them ask again straight away, unticked", async () => {
    setup();
    await ask();
    const button = await press("decline");
    const fields = fieldsOf(button.modals[0]);
    expect(fields.get("reason").required).toBe(false);
    const again = fields.get("askAgain");
    expect(again.type).toBe(23); // Discord's form checkbox
    expect(again.default ?? false).toBe(false);
    expect(JSON.stringify(button.modals[0])).toContain("Let them ask again straight away");
  });
});

// ---------------------------------------------------------------- refusals

describe("QA: refusals", () => {
  it("a withdrawn request's press says they withdrew, and the post shows Withdrawn", async () => {
    setup();
    await ask();
    const id = idFor("approve");
    await withdrawRequest(directory, as(asker), guild.id);
    await settle();
    expect(payloadText(latest())).toContain("They withdrew their request.");
    const button = await press("approve", OFFICER, id);
    expect(payloadText(button.replies[0])).toContain("They withdrew their request.");
    expect(button.modals).toHaveLength(0);
  });

  it("a press while the cache is cold says it's starting, and opens no form", async () => {
    setup();
    await ask();
    directory.setReady(SERVER, false);
    const button = await press("approve");
    expect(payloadText(button.replies[0])).toContain("starting up");
    expect(button.modals).toHaveLength(0);
  });

  it("a non-officer's tap is refused and decides nothing", async () => {
    setup();
    await ask();
    const view = await picker();
    expect(payloadText(await tap(view, "Approve", OTHER))).toContain("Only officers and guild leaders of Ascend");
    expect((await row()).status).toBe("PENDING");
  });

  it("an Approve tapped after they asked again says it was replaced and decides nothing", async () => {
    setup();
    await ask();
    const view = await picker();
    await withdrawRequest(directory, as(asker), guild.id);
    await new Promise((r) => setTimeout(r, 5));
    await requestToJoin(directory, as(asker), { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID" });
    await settle();
    expect(payloadText(await tap(view, "Approve"))).toContain("replaced by a newer one");
    expect((await row()).status).toBe("PENDING");
  });

  it("someone who left the server can't be approved, and can still be declined", async () => {
    setup();
    await ask();
    directory.leave(SERVER, ASKER);
    expect(payloadText(await approveVia(["Raider"]))).toContain("no longer in the server");
    expect((await row()).status).toBe("PENDING");
    await submit("decline", { reason: null, askAgain: "now" });
    expect((await row()).status).toBe("DECLINED");
  });

  it("a team removed while the picker was open resets the picks and decides nothing", async () => {
    setup();
    await ask();
    const view = await tap(await picker(), "Main Raid");
    await prisma.team.update({ where: { id: team.id }, data: { removedAt: new Date() } });
    const after = await tap(view, "Approve");
    expect(payloadText(after)).toContain("The guild's teams changed, so the picks were reset.");
    expect(buttonLabels(after).map((b) => b.label)).not.toContain("Main Raid");
    expect((await row()).status).toBe("PENDING");
  });

  it("a tampered pick decides nothing: a team bit that isn't there, or a tap that isn't one", async () => {
    setup();
    await ask();
    const view = await picker();
    const ok = buttonId(view, "Approve");
    const bad = ok.replace(/:t[nNlL][0-9a-f]+:/, ":tNff:");
    const b = fakeButton(bad, base(OFFICER));
    await handleRequest(b);
    expect(payloadText(b.updates[0] as never)).toContain("The guild's teams changed, so the picks were reset.");
    const odd = fakeButton(ok.replace("rc-req:cok:", "rc-req:czz:"), base(OFFICER));
    await handleRequest(odd);
    expect(payloadText(odd.replies[0])).toContain("Something went wrong handling that.");
    expect((await row()).status).toBe("PENDING");
  });

  it("a reason with a hidden character is refused, naming the limit", async () => {
    setup();
    await ask();
    const { done } = await submit("decline", { reason: "no\u200bthanks", askAgain: "week" });
    expect(payloadText(done.replies[0])).toContain("no hidden characters");
    expect((await row()).status).toBe("PENDING");
  });

  // A checkbox is ticked or not: anything else reads as unticked, so they wait the 7 days.
  it("an ask-again value that isn't a tick waits the 7 days", async () => {
    setup();
    await ask();
    await submit("decline", { reason: null, askAgain: "never" });
    const declined = await row();
    expect(declined.status).toBe("DECLINED");
    expect(declined.mayAskAgainAt!.getTime()).toBeGreaterThan(Date.now() + 6 * 24 * 60 * 60 * 1000);
  });

  it("an id that doesn't parse says something went wrong", async () => {
    setup();
    for (const id of ["rc-req:approve:abc:notanumber", "rc-req:approve", "rc-req:frobnicate:abc:1"]) {
      const button = fakeButton(id, base(OFFICER));
      await handleRequest(button);
      expect(payloadText(button.replies[0])).toContain("Something went wrong");
    }
  });

  it("a submit from a form that wasn't opened from the post replies privately", async () => {
    setup();
    await ask();
    const { done } = await submit("decline", { reason: null, askAgain: "now" }, OFFICER, false);
    expect(done.updates).toHaveLength(0);
    expect(done.replies[0].flags & 64).toBe(64);
    expect((await row()).status).toBe("DECLINED");
  });
});

// ---------------------------------------------------------------- the outcome

function command(name: string, run: (i: ChatInputCommandInteraction) => Promise<void>): [string, Command] {
  return [name, { data: new SlashCommandBuilder().setName(name).setDescription("qa"), execute: run }];
}
const QA_COMMANDS = new Map<string, Command>([
  command("private", async (i) => void (await i.reply({ content: "Hello", flags: 64 }))),
  command("public", async (i) => void (await i.reply({ content: "Hello all" }))),
  command("form", async (i) => void (await i.showModal({ toJSON: () => ({ custom_id: "qa-form" }) } as never))),
]);

async function declinedWithClosedDms() {
  setup({ closedDms: [ASKER] });
  await ask();
  await submit("decline", { reason: "Full", askAgain: "now" });
  expect((await row()).outcomeUnseen).toBe(true);
}

async function run(name: string, userId = ASKER) {
  const i = fakeChatInput({ commandName: name, ...base(userId) });
  await routeInteraction(i, client, QA_COMMANDS).catch(() => undefined);
  return i;
}

describe("QA: the outcome", () => {
  it("a DM that went marks the outcome seen, so no reply carries it", async () => {
    setup();
    await ask();
    await submit("decline", { reason: null, askAgain: "now" });
    expect((await row()).outcomeUnseen).toBe(false);
    expect(payloadText((await run("private")).replies[0])).not.toContain("declined");
  });

  it("is not carried by a form, a public reply or autocomplete, and waits for the next private reply", async () => {
    await declinedWithClosedDms();
    const form = await run("form");
    expect(form.modals).toHaveLength(1);
    const pub = await run("public");
    expect(payloadText(pub.replies[0])).not.toContain("declined");
    const auto = fakeAutocomplete({ commandName: "join", focused: "guild", ...base(ASKER) });
    await routeInteraction(auto, client, QA_COMMANDS);
    expect((await row()).outcomeUnseen).toBe(true);

    const priv = await run("private");
    const text = payloadText(priv.replies[0]);
    expect(text).toContain("Your request to join **Ascend** was declined.");
    expect(text).toContain("Reason: Full");
    expect(text).toContain("Hello");
    expect(priv.replies[0].flags & (64 | 32768)).toBe(64 | 32768);
    expect(priv.replies[0].allowedMentions).toEqual({ parse: [] });
    expect((await row()).outcomeUnseen).toBe(false);
  });

  it("puts the outcome first, before the reply's own text", async () => {
    await declinedWithClosedDms();
    const text = payloadText((await run("private")).replies[0]);
    expect(text.indexOf("declined")).toBeLessThan(text.indexOf("Hello"));
  });

  it("a reply that fails keeps the outcome for the next one", async () => {
    await declinedWithClosedDms();
    const failing = fakeChatInput({ commandName: "private", ...base(ASKER) });
    (failing as { reply: unknown }).reply = async () => {
      throw Object.assign(new Error("Unknown interaction"), { code: 10062 });
    };
    await routeInteraction(failing, client, QA_COMMANDS).catch(() => undefined);
    expect((await row()).outcomeUnseen).toBe(true);
    expect(payloadText((await run("private")).replies[0])).toContain("declined");
  });

  it("is someone else's business: another person's replies never carry it", async () => {
    await declinedWithClosedDms();
    expect(payloadText((await run("private", OTHER)).replies[0])).not.toContain("declined");
    expect((await row()).outcomeUnseen).toBe(true);
  });

  it("the post keeps the couldn't-be-reached line across a redraw", async () => {
    await declinedWithClosedDms();
    await sweepJoinPosts(client, SERVER);
    await settle();
    expect(payloadText(latest())).toContain("They couldn't be reached by DM.");
  });

  it("an approval with no team says an officer will place them", async () => {
    setup();
    await ask();
    await approveVia(["Decide later"]);
    const dm = payloadText(dmsOf(client).get(ASKER)![0] as never);
    expect(dm).toContain("You're in **Ascend** as a Trial. An officer will place you on a team soon.");
    expect(payloadText(latest())).toContain("Trial · team to be decided");
  });

  it("a double tap on Approve shows the result line again, not already approved", async () => {
    setup();
    await ask();
    let view = await picker();
    view = await tap(view, "Decide later");
    const approveId = buttonId(view, "Approve");
    const first = fakeButton(approveId, base(OFFICER));
    await handleRequest(first);
    await settle();
    const second = fakeButton(approveId, base(OFFICER));
    await handleRequest(second);
    await settle();
    const firstLine = payloadText(first.updates[0] as never);
    expect(firstLine).toContain("approved as Trial");
    expect(payloadText(second.updates[0] as never)).toBe(firstLine);
    expect(dmsOf(client).get(ASKER)).toHaveLength(1);
  });

  it("sends one DM per decision, even when the sweep redraws the post", async () => {
    setup();
    await ask();
    await approveVia([]);
    await sweepJoinPosts(client, SERVER);
    await settle();
    expect(dmsOf(client).get(ASKER)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- a DM a restart cut off

describe("QA: the startup DM", () => {
  /** A decision made while no listener runs, as if the bot restarted before its DM. */
  async function decidedWhileDown(how: "approve" | "decline" = "decline") {
    const r = await ask();
    stop?.();
    stop = undefined;
    const input = { memberId: r.id, requestedAt: r.requestedAt.getTime() };
    if (how === "approve") await approveRequest(directory, as(officer), { ...input, type: "TRIAL" });
    else await declineRequest(directory, as(officer), { ...input, askAgain: "now" });
    await settle();
    expect(dmsOf(client).get(ASKER)).toBeUndefined();
    expect((await row()).outcomeUnseen).toBe(true);
  }

  it("the sweep sends it once, and a second sweep sends nothing more", async () => {
    setup();
    await decidedWhileDown();
    await sweepJoinPosts(client, SERVER);
    await settle();
    expect(dmsOf(client).get(ASKER)).toHaveLength(1);
    expect(payloadText(dmsOf(client).get(ASKER)![0] as never)).toContain("was declined");
    expect((await row()).outcomeUnseen).toBe(false);
    await sweepJoinPosts(client, SERVER);
    await settle();
    expect(dmsOf(client).get(ASKER)).toHaveLength(1);
  });

  it("is sent even when the guild has no officer channel (so the request was never posted)", async () => {
    setup();
    await prisma.guild.update({ where: { id: guild.id }, data: { alertsChannelId: null } });
    await decidedWhileDown("approve");
    expect((await row()).requestMessageId).toBeNull();
    await sweepJoinPosts(client, SERVER);
    await settle();
    expect(dmsOf(client).get(ASKER)).toHaveLength(1);
  });

  it("with DMs closed it stays waiting for their next reply, and the post says so", async () => {
    setup({ closedDms: [ASKER] });
    await decidedWhileDown();
    await sweepJoinPosts(client, SERVER);
    await settle();
    expect((await row()).outcomeUnseen).toBe(true);
    expect(payloadText(latest())).toContain("They couldn't be reached by DM.");
  });

  it("isn't sent for a decision more than a day old", async () => {
    setup();
    await decidedWhileDown();
    await prisma.guildMember.updateMany({ where: { personId: asker.id }, data: { decidedAt: new Date(Date.now() - 25 * 60 * 60 * 1000) } });
    await sweepJoinPosts(client, SERVER);
    await settle();
    expect(dmsOf(client).get(ASKER)).toBeUndefined();
  });

  it("an auto-approval is never DMed by the sweep", async () => {
    setup();
    await updateGuildSettings(directory, as(leader), guild.id, { autoApprove: true });
    await ask();
    await sweepJoinPosts(client, SERVER);
    await settle();
    expect(dmsOf(client).get(ASKER)).toBeUndefined();
  });

  it("a sweep of another server sends nothing", async () => {
    setup();
    await decidedWhileDown();
    await sweepJoinPosts(client, "222222222222222222");
    await settle();
    expect(dmsOf(client).get(ASKER)).toBeUndefined();
  });
});

describe("QA: a second press names the outcome", () => {
  it("says who declined them", async () => {
    setup();
    await ask();
    const stale = idFor("approve");
    await submit("decline", { reason: null, askAgain: "now" });
    const again = await press("approve", LEADER, stale);
    expect(payloadText(again.replies[0])).toContain(`${OFFICER} already declined them.`);
  });
});
