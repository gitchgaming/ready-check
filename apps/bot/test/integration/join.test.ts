import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { resetJoinAttempts } from "@ready-check/core/joins.js";
import type { Guild, Person } from "@ready-check/core/generated/prisma/client.js";
import * as join from "../../src/commands/join.js";
import * as raidlead from "../../src/commands/raidlead.js";
import { routeInteraction, RETIRED_VIEW_REPLY } from "../../src/interactions/router.js";
import { makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";
import { fakeButton, fakeChannel, fakeChatInput, fakeClient, fakeGuild, fakeModalSubmit, fakeSelect, flattenComponents, payloadText } from "../../../../test/discord.js";
import { FakeDirectory } from "../../../../packages/core/test/integration/access/directory.js";

// E3: /join's two steps through the Discord fakes, the Join post, and the
// draft that lives in custom ids.

const SERVER = "111111111111111111";
const OFFICER_ROLE = "502";
const USER = "900000000000000005";
const OFFICER = "900000000000000002";

let directory: FakeDirectory;
let guild: Guild;
let officer: Person;
const discordGuild = fakeGuild({ id: SERVER });
const base = (userId = USER) => ({ userId, guild: discordGuild as never });

beforeEach(async () => {
  await resetForever();
  resetJoinAttempts();
  join.resetJoinNotes();
  guild = await makeGuild({ serverId: SERVER, name: "Ascend" });
  officer = await makePerson({ discordId: OFFICER });
  await makeGuildRole(guild, officer, { roleId: OFFICER_ROLE, level: "OFFICER" });
  await makeGuildMember(guild, officer);
  directory = new FakeDirectory().join(SERVER, OFFICER, [OFFICER_ROLE]).join(SERVER, USER);
  join.setJoinDirectory(() => directory);
});

afterAll(() => join.setJoinDirectory(() => directory));

const ids = (payload: unknown) => flattenComponents(payload as never).map((c) => c.custom_id ?? c.customId).filter(Boolean) as string[];
const idStarting = (payload: unknown, action: string) => ids(payload).find((i) => i.startsWith(`${join.PREFIX}${action}:`))!;
const lastPayload = (i: { replies: unknown[]; updates: unknown[] }) => (i.updates.at(-1) ?? i.replies.at(-1)) as never;

async function stepOneFor(userId = USER) {
  const run = fakeChatInput({ commandName: "join", ...base(userId) });
  await join.execute(run);
  return run.replies[0] as never;
}

describe("/join", () => {
  it("walks both steps and sends the request", async () => {
    let view = await stepOneFor();
    expect(payloadText(view)).toContain("Join Ascend · step 1 of 2");
    expect(payloadText(view)).toContain("Pick a class and a main spec to go on.");
    expect(payloadText(view)).toContain("✓ **Raider** (picked)");
    expect(payloadText(view)).toContain("Raiders get spots first. Freelancers fill the rest.");

    const cls = fakeSelect(idStarting(view, "cls"), [String(join.CLASSES.indexOf("ROGUE"))], base());
    await join.handleComponent(cls);
    view = lastPayload(cls);
    const main = fakeSelect(idStarting(view, "main"), ["2"], base());
    await join.handleComponent(main);
    view = lastPayload(main);
    expect(payloadText(view)).not.toContain("to go on");

    const pick = fakeButton(idStarting(view, "pick"), base());
    await join.handleComponent(pick);
    view = lastPayload(pick);
    expect(payloadText(view)).toContain("✓ **Freelancer** (picked)");

    const next = fakeButton(idStarting(view, "next"), base());
    await join.handleComponent(next);
    const form = next.modals[0];
    const submit = fakeModalSubmit(form.custom_id, { first: "zul", last: "ky", note: "hello" }, base());
    await join.handleComponent(submit);
    expect(payloadText(lastPayload(submit))).toContain("Request sent");

    const row = await prisma.guildMember.findFirstOrThrow({ where: { guildId: guild.id, person: { discordId: USER } } });
    expect(row).toMatchObject({ status: "PENDING", commitment: "WHEN_FREE", joinNote: "hello" });
    const ch = await prisma.character.findFirstOrThrow({ where: { personId: row.personId }, include: { specs: true } });
    expect(ch).toMatchObject({ firstName: "Zul", lastName: "Ky", class: "ROGUE" });
    expect(ch.specs[0]).toMatchObject({ spec: "Subtlety", slot: "MAIN" });
  });

  it("clears the specs when the class changes", async () => {
    let view = await stepOneFor();
    const cls = fakeSelect(idStarting(view, "cls"), ["0"], base());
    await join.handleComponent(cls);
    const main = fakeSelect(idStarting(lastPayload(cls), "main"), ["0"], base());
    await join.handleComponent(main);
    view = lastPayload(main);
    const other = fakeSelect(idStarting(view, "cls"), ["1"], base());
    await join.handleComponent(other);
    expect(join.decodeState(idStarting(lastPayload(other), "next").split(":")[3])).toMatchObject({ cls: "HUNTER", main: null, off: null });
  });

  it("names the box and rule for a bad name, refills Try again, and logs no name", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const state = join.encodeState({ mode: "new", cls: "ROGUE", main: "Subtlety", off: null, commitment: "raider", fromRole: false });
    const submit = fakeModalSubmit(`${join.PREFIX}form:${guild.id}:${state}`, { first: "Zúl", last: "K:1", note: "kept" }, base());
    await join.handleComponent(submit);
    const view = lastPayload(submit);
    expect(payloadText(view)).toContain("Last name: letters only");
    expect(JSON.stringify(log.mock.calls)).not.toContain("K:1");
    const again = idStarting(view, "again");
    expect(again.length).toBeLessThanOrEqual(100);
    const press = fakeButton(again, base());
    await join.handleComponent(press);
    const inputs = (press.modals[0].components as { component?: { custom_id: string; value?: string } }[]).map((c) => c.component).filter((c) => c?.value);
    expect(inputs.map((c) => [c!.custom_id, c!.value])).toEqual([
      ["first", "Zúl"],
      ["note", "kept"],
    ]);
    log.mockRestore();
  });

  it("keeps the longest id under 100 characters", () => {
    const state = join.encodeState({ mode: "new", cls: "WARLOCK", main: "Destruction", off: "Demonology", commitment: "freelancer", fromRole: true });
    const longest = `${join.PREFIX}again:${guild.id}:${state}:${"Ñ".repeat(12)}:${"Ŵ".repeat(12)}`;
    expect(longest.length).toBeLessThanOrEqual(100);
  });

  it("refuses forged ids without throwing", async () => {
    for (const id of [
      `${join.PREFIX}next:not-a-uuid:n.0.0.-.r.0`,
      `${join.PREFIX}next:${guild.id}:n.9.0.-.r.0`,
      `${join.PREFIX}next:${guild.id}:n.0.7.-.r.0`,
      `${join.PREFIX}next:${guild.id}:garbage`,
    ]) {
      const press = fakeButton(id, base());
      await join.handleComponent(press);
      expect(press.replies).toHaveLength(1);
    }
    const otherGuild = await makeGuild({ serverId: "222222222222222222", name: "Elsewhere" });
    const press = fakeButton(`${join.PREFIX}start:${otherGuild.id}`, base());
    await join.handleComponent(press);
    expect(payloadText(press.replies[0] as never)).toContain("no longer exists");
  });

  it("shows the pending view with Withdraw, and withdraws", async () => {
    const state = join.encodeState({ mode: "new", cls: "ROGUE", main: "Subtlety", off: null, commitment: "raider", fromRole: false });
    await join.handleComponent(fakeModalSubmit(`${join.PREFIX}form:${guild.id}:${state}`, { first: "Zul", last: "Ky", note: "" }, base()));
    const view = await stepOneFor();
    expect(payloadText(view)).toContain("waiting for an officer");
    const ask = fakeButton(idStarting(view, "withdraw"), base());
    await join.handleComponent(ask);
    const yes = fakeButton(idStarting(lastPayload(ask), "wd-yes"), base());
    await join.handleComponent(yes);
    expect(payloadText(lastPayload(yes))).toContain("Request withdrawn");
    expect((await prisma.guildMember.findFirstOrThrow({ where: { person: { discordId: USER } } })).status).toBe("WITHDRAWN");
  });

  it("says when they're already in, when the cache is cold, and when the server has no guild", async () => {
    expect(payloadText(await stepOneFor(OFFICER))).toContain("You're already in Ascend.");
    directory.setReady(SERVER, false);
    expect(payloadText(await stepOneFor())).toContain("starting up");
    const run = fakeChatInput({ commandName: "join", userId: USER, guild: fakeGuild({ id: "333333333333333333" }) as never });
    await join.execute(run);
    expect(payloadText(run.replies[0] as never)).toContain("no guild on Ready Check");
  });

  it("offers a button per guild when the server has several", async () => {
    await makeGuild({ serverId: SERVER, name: "Second" });
    const view = await stepOneFor();
    expect(ids(view).filter((i) => i.startsWith(`${join.PREFIX}go:`))).toHaveLength(2);
  });
});

describe("/raidlead join-post", () => {
  it("lets officers post a Join button with no pings, and refuses others", async () => {
    const channel = fakeChannel();
    const run = fakeChatInput({ commandName: "raidlead", subcommand: "join-post", userId: OFFICER, guild: discordGuild as never, channel });
    await raidlead.execute(run, fakeClient());
    expect(run.replies[0]).toMatchObject({ content: `${raidlead.TEXT.posted}\n${raidlead.TEXT.noOfficerChannel}` });
    const post = channel.sent[0]!.payloads[0] as { allowedMentions: unknown };
    expect(post.allowedMentions).toEqual({ parse: [] });
    expect(ids(post)).toEqual([`${join.PREFIX}start:${guild.id}`]);

    const refused = fakeChatInput({ commandName: "raidlead", subcommand: "join-post", userId: USER, guild: discordGuild as never, channel });
    await raidlead.execute(refused, fakeClient());
    expect(refused.replies[0]).toMatchObject({ content: raidlead.TEXT.notOfficer });
  });
});

describe("/raidlead join-post's words", () => {
  const post = async (options: Record<string, unknown> = {}) => {
    const channel = fakeChannel();
    const run = fakeChatInput({ commandName: "raidlead", subcommand: "join-post", userId: OFFICER, guild: discordGuild as never, channel, options });
    await raidlead.execute(run, fakeClient());
    return { run, channel, text: channel.sent[0] ? payloadText(channel.sent[0].payloads[0] as never) : "" };
  };

  it("says what the post is for and what people are joining", async () => {
    const { text } = await post();
    expect(text).toContain("## Join Ascend");
    expect(text).toContain("Ascend keeps its raid roster on Ready Check.");
    expect(text).toContain("Raider or a Freelancer");
    expect(text).not.toContain("Trial");
  });

  it("shows the officer's optional message, and nothing pings", async () => {
    const { channel, text } = await post({ message: "Recruiting **healers** for Tuesday nights. <@123>" });
    expect(text).toContain("Recruiting **healers** for Tuesday nights.");
    expect((channel.sent[0]!.payloads[0] as { allowedMentions: unknown }).allowedMentions).toEqual({ parse: [] });
  });

  it("refuses a message with hidden characters, posting nothing", async () => {
    const { run, channel } = await post({ message: "Hi\u202Ethere" });
    expect(run.replies[0]).toMatchObject({ content: raidlead.TEXT.badMessage });
    expect(channel.sent).toHaveLength(0);
  });

  it("registers the message as optional, at most 500 characters", () => {
    const sub = raidlead.data.toJSON().options![0] as { options: { name: string; required?: boolean; max_length?: number }[] };
    expect(sub.options.find((o) => o.name === "message")).toMatchObject({ required: false, max_length: 500 });
  });
});

describe("the router", () => {
  it("sends rc-join: ids to /join, and an old /trial button gets the retired reply", async () => {
    const press = fakeButton("trial:next", base());
    await routeInteraction(press, fakeClient());
    expect(press.replies[0]).toMatchObject({ content: RETIRED_VIEW_REPLY });
    const start = fakeButton(`${join.PREFIX}start:${guild.id}`, base());
    await routeInteraction(start, fakeClient());
    expect(payloadText(start.replies[0] as never)).toContain("step 1 of 2");
  });
});
