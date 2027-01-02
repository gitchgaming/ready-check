import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { approveRequest, declineRequest, requestForPost, requestToJoin, resetJoinAttempts, withdrawRequest } from "@ready-check/core/joins.js";
import { listArchived, reinstateMember } from "@ready-check/core/archive.js";
import { updateGuildSettings } from "@ready-check/core/guilds.js";
import { announce } from "@ready-check/core/changes.js";
import { removeFromGuild } from "@ready-check/core/teams.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import type { Guild, GuildMember, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import * as join from "../../src/commands/join.js";
import { handleRequest } from "../../src/interactions/joinRequests.js";
import { routeInteraction } from "../../src/interactions/router.js";
import { drawPost, drawnCount, forgetDrawn, joinPostsIdle, noteDrawn, redrawPost, resetJoinPosts, startJoinPosts, sweepJoinPosts } from "../../src/lib/joinPosts.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";
import {
  dmsOf,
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

// E4: the officers' post through the Discord fakes: posted on announce and
// on the boot sweep (one post either way), Approve and Decline with their
// forms, the DM, and the outcome notice on the next reply.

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
let stop: () => void;
const discordGuild = fakeGuild({ id: SERVER });
const as = (person: Person): Actor => ({ kind: "person", person });
const base = (userId: string) => ({ userId, guild: discordGuild as never, client });

async function setup(closedDms: string[] = [], channelServer = SERVER) {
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
afterEach(() => stop?.());

const settle = async () => {
  await new Promise<void>((r) => setImmediate(() => setImmediate(r)));
  await joinPostsIdle();
};
const ids = (payload: unknown) => flattenComponents(payload as never).map((c) => c.custom_id ?? c.customId).filter(Boolean) as string[];
const post = () => channel.sent[0]!;
const latest = () => post().payloads.at(-1) as never;

async function ask(note?: string, commitment: "EVERY_RAID" | "WHEN_FREE" = "EVERY_RAID"): Promise<GuildMember> {
  const row = await requestToJoin(directory, as(asker), {
    guildId: guild.id,
    fromServerId: SERVER,
    commitment,
    note,
    character: { firstName: "Zul", lastName: "Ky", wowClass: "ROGUE", main: "Subtlety", off: "Combat" },
  });
  await settle();
  return row;
}

async function press(action: "approve" | "decline", userId = OFFICER) {
  const id = ids(latest()).find((i) => i.startsWith(`rc-req:${action}:`))!;
  const button = fakeButton(id, base(userId));
  await handleRequest(button);
  return button;
}

/** Option B: Approve on the post, then each tap by its label, then Approve; returns the picker as it ends. */
async function approveVia(taps: string[], userId = OFFICER) {
  const button = await press("approve", userId);
  let view = button.replies[0] as never;
  expect(view, "Approve answered with the picker").toBeTruthy();
  for (const label of [...taps, "Approve"]) {
    const tap = fakeButton(buttonId(view, label), base(userId));
    await handleRequest(tap);
    view = tap.updates[0] as never;
  }
  await settle();
  return { button, view };
}

async function submit(action: "approve" | "decline", values: Record<string, string | null>, userId = OFFICER) {
  const button = await press(action, userId);
  const form = button.modals[0];
  expect(form, payloadText((button.replies[0] ?? {}) as never)).toBeTruthy();
  const done = fakeModalSubmit(form.custom_id, values, base(userId));
  await handleRequest(done);
  await settle();
  return { button, form, done };
}

describe("the post", () => {
  it("posts a new request once, with no pings, the request's lines and Approve and Decline", async () => {
    await setup();
    await ask("OG *Lyra*\n<@123> hi");
    expect(channel.sent).toHaveLength(1);
    const text = payloadText(latest());
    expect(text).toContain("## Join request · Ascend");
    expect(text).toContain("**Zul Ky**, Rogue");
    expect(text).toContain("**Zul Ky**, Rogue · Subtlety, OS Combat");
    expect(text).toContain("Wants to join as a Raider");
    expect(text).toContain("OG \\*Lyra\\*");
    expect(text).toContain(`Discord: <@${ASKER}>`);
    expect((latest() as { allowedMentions: unknown }).allowedMentions).toEqual({ parse: [] });
    expect(ids(latest()).filter((i) => i.startsWith("rc-req:"))).toHaveLength(2);
    const row = await prisma.guildMember.findFirstOrThrow({ where: { personId: asker.id } });
    expect(row.requestMessageId).toBe(post().id);
  });

  it("shows at most 10 lines of the note", async () => {
    await setup();
    await ask(["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"].join("\n"));
    const text = payloadText(latest());
    expect(text).toContain("> ten");
    expect(text).not.toContain("eleven");
    expect(text).toContain("> …");
  });

  it("escapes a note so masked links, headings, lists and subtext never format", async () => {
    await setup();
    await ask(["[Verify your account](https://evil.example/login)", "# Big", "-# small", "- item", "1. first"].join("\n"));
    const text = payloadText(latest());
    expect(text).toContain("> \\[Verify your account\\](https://evil.example/login)");
    expect(text).toContain("> \\# Big");
    expect(text).toContain("> \\-# small");
    expect(text).toContain("> \\- item");
    expect(text).toContain("> 1\\. first");
    expect(text).not.toMatch(/(^|[^\\])\[Verify your account\]\(/m);
  });

  it("escapes every masked link on a line, the <…> form included", async () => {
    await setup();
    await ask("[one](https://a.example) and [two](https://b.example) [three](<https://c.example>)");
    const text = payloadText(latest());
    // No unescaped [ … ]( anywhere: each bracket carries its backslash.
    expect(text).not.toMatch(/(^|[^\\])\[[^\]]*[^\\]\]\(/m);
    expect(text).toContain("\\[two\\](https://b.example)");
    expect(text).toContain("\\[three\\](<https://c.example>)");
  });

  it("posts nothing to a channel of another server", async () => {
    await setup([], "999999999999999999");
    await ask();
    expect(channel.sent).toHaveLength(0);
  });

  it("the boot sweep posts a request that was missed, and the sweep with the listener gives one post", async () => {
    await setup();
    stop();
    await ask();
    expect(channel.sent).toHaveLength(0);
    stop = startJoinPosts(client);
    await Promise.all([sweepJoinPosts(client, SERVER), sweepJoinPosts(client, SERVER)]);
    await settle();
    expect(channel.sent.filter((m) => !m.deleted)).toHaveLength(1);
  });

  it("the boot sweep sends a decision's DM that a restart cut off, once", async () => {
    await setup();
    const row = await ask();
    stop();
    await declineRequest(directory, as(officer), { memberId: row.id, requestedAt: row.requestedAt, askAgain: "now" });
    expect(dmsOf(client).get(ASKER)).toBeUndefined();
    stop = startJoinPosts(client);
    await sweepJoinPosts(client, SERVER);
    await settle();
    await sweepJoinPosts(client, SERVER);
    await settle();
    expect(dmsOf(client).get(ASKER)).toHaveLength(1);
    expect(payloadText(latest())).toContain("**Declined**");
  });

  it("a deleted post is posted again while the request waits", async () => {
    await setup();
    await ask();
    await post().delete();
    await sweepJoinPosts(client, SERVER);
    await settle();
    expect(channel.sent).toHaveLength(2);
  });

  it("withdrawing edits the post", async () => {
    await setup();
    await ask();
    await withdrawRequest(directory, as(asker), guild.id);
    await settle();
    expect(payloadText(latest())).toContain("They withdrew their request.");
    expect(ids(latest()).filter((i) => i.startsWith("rc-req:"))).toHaveLength(0);
  });

  // Requests that end with no decision (staging's /ghosts remove, an officer
  // removing someone pending): the post stops looking open.
  it("removing a pending person from the guild edits the post: removed by the officer, no buttons, no pings", async () => {
    await setup();
    await ask();
    await removeFromGuild(directory, as(leader), { guildId: guild.id, personId: asker.id });
    await settle();
    expect(channel.sent).toHaveLength(1);
    expect(payloadText(latest())).toContain(`Removed from the guild by <@${LEADER}>`);
    expect((latest() as { allowedMentions: unknown }).allowedMentions).toEqual({ parse: [] });
    expect(ids(latest()).filter((i) => i.startsWith("rc-req:"))).toHaveLength(0);
  });

  it("a removed post names no officer once the remover is forgotten", async () => {
    await setup();
    await ask();
    await removeFromGuild(directory, as(leader), { guildId: guild.id, personId: asker.id });
    await settle();
    await prisma.person.update({ where: { id: leader.id }, data: { forgottenAt: new Date() } });
    const r = await requestForPost((await prisma.guildMember.findFirstOrThrow({ where: { personId: asker.id } })).id);
    expect(r?.removedBy).toBeNull();
    expect(payloadText(drawPost(r!) as never)).toContain("No longer waiting.");
    expect(payloadText(drawPost(r!) as never)).not.toContain(LEADER);
  });

  it("a forgotten person's request carries no Discord id, so their post can't mention them", async () => {
    await setup();
    await ask();
    await prisma.person.update({ where: { id: asker.id }, data: { forgottenAt: new Date() } });
    const r = await requestForPost((await prisma.guildMember.findFirstOrThrow({ where: { personId: asker.id } })).id);
    expect(r).toMatchObject({ forgotten: true, discordId: "", displayName: "", note: null, characters: [] });
    const text = payloadText(drawPost(r!) as never);
    expect(text).not.toContain(ASKER);
    expect(text).not.toContain("<@");
  });

  it("a forgotten person's post (a removed ghost) shows no name, note or character, and no buttons", async () => {
    await setup();
    await ask("Please let me in");
    // What /ghosts remove does to a ghost: left, and forgotten.
    await prisma.guildMember.updateMany({ where: { personId: asker.id }, data: { status: "LEFT", leftAt: new Date() } });
    await prisma.person.update({ where: { id: asker.id }, data: { forgottenAt: new Date() } });
    announce({ kind: "record", action: "ghosts.remove", guildId: guild.id, targetIds: [asker.id] });
    await settle();
    const text = payloadText(latest());
    expect(text).toContain("The person's details were removed.");
    for (const gone of ["Zul", "Ky", "Lyra", ASKER, "Please let me in", "Subtlety"]) expect(text).not.toContain(gone);
    expect(ids(latest()).filter((i) => i.startsWith("rc-req:"))).toHaveLength(0);
  });

  it("removing an approved member leaves their decided post as it was", async () => {
    await setup();
    await ask();
    await approveVia([]);
    const before = payloadText(latest());
    const edits = post().payloads.length;
    await removeFromGuild(directory, as(leader), { guildId: guild.id, personId: asker.id });
    await settle();
    expect(post().payloads.length).toBe(edits);
    expect(payloadText(latest())).toBe(before);
  });

  it("pressing Approve on an old post of a request that ended says so privately and redraws the post", async () => {
    await setup();
    await ask();
    const approve = ids(latest()).find((i) => i.startsWith("rc-req:approve:"))!;
    // Ended with no announcement reaching the post (a restart, or before this fix).
    await prisma.guildMember.updateMany({ where: { personId: asker.id }, data: { status: "LEFT", leftAt: new Date() } });
    await prisma.person.update({ where: { id: asker.id }, data: { forgottenAt: new Date() } });
    const button = fakeButton(approve, base(OFFICER));
    await handleRequest(button);
    await settle();
    expect(payloadText(button.replies[0] as never)).toContain("They're no longer waiting to join.");
    expect(button.modals).toHaveLength(0);
    expect(payloadText(latest())).toContain("The person's details were removed.");
    expect(payloadText(latest())).not.toContain("Zul");
  });

  it("the boot sweep redraws a post whose request ended with no decision in the last day", async () => {
    await setup();
    await ask();
    stop();
    await prisma.guildMember.updateMany({ where: { personId: asker.id }, data: { status: "LEFT", leftAt: new Date() } });
    await sweepJoinPosts(client, SERVER);
    await settle();
    expect(payloadText(latest())).toContain("No longer waiting.");
    expect(ids(latest()).filter((i) => i.startsWith("rc-req:"))).toHaveLength(0);
  });

  it("reinstating someone whose request from the Archive was declined never posts it again as an approval", async () => {
    await setup();
    const first = await ask();
    await approveRequest(directory, as(officer), { memberId: first.id, requestedAt: first.requestedAt, type: "FREE_LANCER" });
    await settle();
    await removeFromGuild(directory, as(officer), { guildId: guild.id, personId: asker.id });
    const again = await requestToJoin(directory, as(asker), { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID" });
    await settle();
    await declineRequest(directory, as(officer), { memberId: again.id, requestedAt: again.requestedAt, askAgain: "now" });
    await settle();
    const posts = channel.sent.length;
    const declined = payloadText(channel.sent.at(-1)!.payloads.at(-1) as never);
    expect(declined).toContain("Declined");
    const [archived] = await listArchived(directory, as(officer), guild.id);
    await reinstateMember(directory, as(officer), { memberId: archived!.memberId, version: archived!.version, places: [] });
    await settle();
    // Within the hour, a press on that old post redraws it: nothing new is sent, and it still says Declined.
    await redrawPost(client, again.id);
    await sweepJoinPosts(client, SERVER);
    await settle();
    expect(channel.sent).toHaveLength(posts);
    expect(payloadText(channel.sent.at(-1)!.payloads.at(-1) as never)).toBe(declined);
  });

  it("removing many at once edits each post once, one after another", async () => {
    await setup();
    const people: Person[] = [];
    for (let i = 0; i < 5; i++) {
      const p = await makePerson({ discordId: `90000000000000010${i}`, displayName: `Ghost ${i}` });
      directory.join(SERVER, p.discordId);
      await requestToJoin(directory, as(p), {
        guildId: guild.id,
        fromServerId: SERVER,
        commitment: "EVERY_RAID",
        character: { firstName: "Zul", lastName: `Ky${"abcde"[i]}`, wowClass: "ROGUE", main: "Subtlety" },
      });
      people.push(p);
    }
    await settle();
    expect(channel.sent).toHaveLength(5);
    let editing = 0;
    let most = 0;
    for (const m of channel.sent) {
      const edit = m.edit.bind(m);
      m.edit = async (payload: unknown) => {
        most = Math.max(most, ++editing);
        await new Promise((r) => setTimeout(r, 5));
        editing--;
        return edit(payload as never);
      };
    }
    await prisma.guildMember.updateMany({ where: { personId: { in: people.map((p) => p.id) } }, data: { status: "LEFT", leftAt: new Date() } });
    announce({ kind: "record", action: "ghosts.remove", guildId: guild.id, targetIds: people.map((p) => p.id) });
    await new Promise((r) => setTimeout(r, 200));
    await settle();
    for (const m of channel.sent) expect(payloadText(m.payloads.at(-1) as never)).toContain("No longer waiting.");
    expect(most).toBe(1);
  });

  it("a ghost has no mention and no join date", () => {
    const text = payloadText(
      drawPost(
        {
          memberId: "m",
          guildId: "g",
          guildName: "Ascend",
          serverId: SERVER,
          alertsChannelId: CHANNEL,
          personId: "p",
          discordId: "ghost:1",
          displayName: "Boo",
          isTest: true,
          forgotten: false,
          status: "PENDING",
          commitment: "WHEN_FREE",
          note: null,
          requestedAt: new Date(),
          decidedAt: null,
          decidedBy: null,
          removedBy: null,
          decidedType: null,
          decidedTeam: null,
          auto: false,
          mayAskAgainAt: null,
          reason: null,
          requestChannelId: null,
          requestMessageId: null,
          outcomeUnseen: false,
          characters: [],
        },
        { joinedAt: new Date() },
      ) as never,
    );
    expect(text).toContain("Discord: 👻 Boo");
    expect(text).not.toContain("in the server since");
    expect(text).not.toContain("<@");
  });
});

describe("Approve and Decline", () => {
  it("approves onto a team from the picker; the post redraws and they get a DM", async () => {
    await setup();
    await ask();
    const { button, view } = await approveVia(["Raider"]); // the only team stays selected from the start
    expect(payloadText(button.replies[0] as never)).toContain("Joins Main Raid as a Trial");
    expect(payloadText(view)).toContain("Zul Ky approved as Raider on Main Raid");
    expect(payloadText(latest())).toContain(`**Approved** by <@${OFFICER}> · Raider on Main Raid`);
    expect(payloadText(latest())).not.toContain("couldn't be reached");
    const dms = dmsOf(client).get(ASKER)!;
    expect(payloadText(dms[0] as never)).toContain("You're in **Ascend**. An officer placed you as a Raider on Main Raid.");
    const row = await prisma.guildMember.findFirstOrThrow({ where: { personId: asker.id } });
    expect(row).toMatchObject({ status: "APPROVED", outcomeUnseen: false });
  });

  it("starts on Trial for a Raider request and Freelancer for a Freelancer one, with no team to pick", async () => {
    await setup();
    await ask(undefined, "WHEN_FREE");
    const button = await press("approve");
    const labels = buttonLabels(button.replies[0] as never).map((b) => b.label);
    expect(labels).toEqual(["Raider", "Trial", "✓ Freelancer", "Approve Zul", "Cancel"]);
    expect(payloadText(button.replies[0] as never)).toContain("Wants to join as a Freelancer");
    expect(payloadText(button.replies[0] as never)).toContain("In the guild, on no team. They can sign up for any raid.");
    expect((button.replies[0] as { flags?: number }).flags! & 64).toBe(64);
  });

  it("a tap updates only the private picker; the post is untouched until Approve", async () => {
    await setup();
    await ask();
    const before = post().payloads.length;
    const button = await press("approve");
    // Freelancer drops the guild's only team, and Trial brings it back.
    const free = fakeButton(buttonId(button.replies[0] as never, "Freelancer"), base(OFFICER));
    await handleRequest(free);
    expect(buttonLabels(free.updates[0] as never).map((b) => b.label)).toContain("✓ Freelancer");
    const tap = fakeButton(buttonId(free.updates[0] as never, "Trial"), base(OFFICER));
    await handleRequest(tap);
    expect(payloadText(tap.updates[0] as never)).toContain("Joins Main Raid as a Trial, up for review on <t:");
    await settle();
    expect(post().payloads.length).toBe(before);
    expect((await prisma.guildMember.findFirstOrThrow({ where: { personId: asker.id } })).status).toBe("PENDING");
  });

  it("approves a Freelancer, on no team: the post and DM say so", async () => {
    await setup();
    await ask(undefined, "WHEN_FREE");
    const { view } = await approveVia([]);
    expect(payloadText(view)).toContain("Zul Ky approved as Freelancer. We'll let them know.");
    expect(await prisma.teamMember.count({ where: { personId: asker.id } })).toBe(0);
    expect(payloadText(latest())).toContain(`**Approved** by <@${OFFICER}> · Freelancer`);
    expect(payloadText(latest())).not.toMatch(/any team|to be decided/);
    expect(payloadText(dmsOf(client).get(ASKER)!.at(-1) as never)).toContain("Sign up for any raid with /attendance.");
  });

  it("Cancel from the post says nothing was changed", async () => {
    await setup();
    await ask();
    const button = await press("approve");
    const tap = fakeButton(buttonId(button.replies[0] as never, "Cancel"), base(OFFICER));
    await handleRequest(tap);
    expect(payloadText(tap.updates[0] as never)).toBe("Nothing was changed.");
    expect((await prisma.guildMember.findFirstOrThrow({ where: { personId: asker.id } })).status).toBe("PENDING");
  });

  it("the old Approve as Freelancer button says it was replaced and changes nothing", async () => {
    await setup();
    await ask(undefined, "WHEN_FREE");
    const row = await prisma.guildMember.findFirstOrThrow({ where: { personId: asker.id } });
    const tap = fakeButton(`rc-req:approve-free:${row.id}:${row.requestedAt.getTime()}`, base(OFFICER));
    await handleRequest(tap);
    expect(payloadText(tap.replies[0])).toContain("That button has been replaced. Press Approve on the post again.");
    expect((await prisma.guildMember.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("PENDING");
  });

  it("every tap runs the checks: a raider's tap on an officer's picker is refused and decides nothing", async () => {
    await setup();
    await ask();
    const button = await press("approve");
    const tap = fakeButton(buttonId(button.replies[0] as never, "Approve"), base(OTHER));
    await handleRequest(tap);
    expect(payloadText(tap.updates[0] as never)).toContain("Only officers and guild leaders of Ascend can decide join requests.");
    expect((await prisma.guildMember.findFirstOrThrow({ where: { personId: asker.id } })).status).toBe("PENDING");
  });

  it("declines with a reason and the wait; the DM says when they can ask again", async () => {
    await setup();
    await ask();
    const { done } = await submit("decline", { reason: "Full on rogues", askAgain: "week" });
    expect(payloadText(done.updates[0] as never)).toContain(`**Declined** by <@${OFFICER}>`);
    expect(payloadText(done.updates[0] as never)).not.toContain("Full on rogues");
    const dm = payloadText(dmsOf(client).get(ASKER)![0] as never);
    expect(dm).toContain("Your request to join **Ascend** was declined.");
    expect(dm).toContain("Reason: Full on rogues");
    expect(dm).toMatch(/You can ask again <t:\d+:R>\./);
  });

  it("a second press gets Already decided, naming the officer", async () => {
    await setup();
    await ask();
    const stale = ids(latest()).find((i) => i.startsWith("rc-req:decline:"))!;
    await approveVia([]);
    const again = fakeButton(stale, base(LEADER));
    await handleRequest(again);
    // personFor keeps names current from Discord: the fake user's name is its id.
    expect(payloadText(again.replies[0])).toContain(`${OFFICER} already approved them.`);
    expect(again.modals).toHaveLength(0);
  });

  it("refuses a press from someone who isn't an officer", async () => {
    await setup();
    await ask();
    const button = await press("approve", OTHER);
    expect(payloadText(button.replies[0])).toContain("Only officers and guild leaders of Ascend can decide join requests.");
    expect(button.modals).toHaveLength(0);
  });

  it("an old post's press after they asked again says it was replaced", async () => {
    await setup();
    await ask();
    const old = ids(latest()).find((i) => i.startsWith("rc-req:approve:"))!;
    await withdrawRequest(directory, as(asker), guild.id);
    await new Promise((r) => setTimeout(r, 5));
    await requestToJoin(directory, as(asker), { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID" });
    await settle();
    const button = fakeButton(old, base(OFFICER));
    await handleRequest(button);
    expect(payloadText(button.updates[0])).toContain("replaced by a newer one");
    expect(button.modals).toHaveLength(0);
  });

  it("a closed DM: the post says so, and the next private reply carries the outcome once", async () => {
    await setup([ASKER]);
    await ask();
    await submit("decline", { reason: null, askAgain: "now" });
    expect(payloadText(latest())).toContain("They couldn't be reached by DM.");

    const first = fakeChatInput({ commandName: "site", ...base(ASKER) });
    await routeInteraction(first, client);
    const text = payloadText(first.replies[0]);
    expect(text).toContain("Your request to join **Ascend** was declined.");
    expect(text).toContain("You can ask again any time.");

    const second = fakeChatInput({ commandName: "site", ...base(ASKER) });
    await routeInteraction(second, client);
    expect(payloadText(second.replies[0])).not.toContain("declined");
  });

  it("auto-approve: the post reads Approved automatically, with no DM, and /join's reply says they're in", async () => {
    await setup();
    await updateGuildSettings(directory, as(leader), guild.id, { autoApprove: true });
    await ask();
    expect(payloadText(latest())).toContain("**Approved automatically** · Trial");
    expect(dmsOf(client).get(ASKER)).toBeUndefined();
  });
});

describe("what each post was last drawn as", () => {
  afterEach(() => resetJoinPosts());

  it("keeps at most 2000 posts, and forgets one that's deleted or replaced", () => {
    resetJoinPosts();
    for (let i = 0; i < 2100; i++) noteDrawn(`m${i}`, { i });
    expect(drawnCount()).toBe(2000);
    forgetDrawn("m2099");
    expect(drawnCount()).toBe(1999);
  });
});

// QA, PR 87: a decided post stays as it was when the person is removed later.
describe("QA PR 87", () => {
  it("an approved member removed later: a redraw keeps the decision", async () => {
    await setup();
    await ask();
    await approveVia([]);
    await settle();
    const approved = payloadText(latest());
    await removeFromGuild(directory, as(leader), { guildId: guild.id, personId: asker.id });
    await settle();
    stop();
    await sweepJoinPosts(client, SERVER);
    await settle();
    expect(payloadText(latest())).toBe(approved);
  });
});
