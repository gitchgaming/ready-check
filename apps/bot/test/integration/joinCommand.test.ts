import { MessageFlags } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { resetJoinAttempts } from "@ready-check/core/joins.js";
import type { Guild } from "@ready-check/core/generated/prisma/client.js";
import { commandList } from "../../src/commands/index.js";
import * as join from "../../src/commands/join.js";
import * as raidlead from "../../src/commands/raidlead.js";
import { RETIRED_VIEW_REPLY, routeInteraction } from "../../src/interactions/router.js";
import { markMembersCached, resetMembersCached } from "../../src/lib/memberDirectory.js";
import {
  fakeAutocomplete,
  fakeButton,
  fakeChannel,
  fakeChatInput,
  fakeClient,
  fakeGuild,
  fakeMember,
  fakeModalSubmit,
  fakeRole,
  fakeSelect,
  flattenComponents,
  payloadText,
  type FakeChannel,
  type FakeGuild,
} from "../../../../test/discord.js";
import { makeCharacter, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";

// E3's /join and /raidlead join-post, through the router and the Discord
// fakes, on a real database. The draft lives in custom ids, so these drive
// the flow by pressing the components the previous reply carried, exactly
// as Discord would, and check that every value read back is checked again.

const SERVER = "300000000000000001";
const OTHER_SERVER = "300000000000000002";
const RAIDER = "310000000000000001";
const OFFICER = "310000000000000002";
const MEMBER = "310000000000000003";
const OWNER = "310000000000000009";
const OFFICER_ROLE = fakeRole("Officers", "320000000000000001");
const ROGUE_ROLE = fakeRole("Rogues", "320000000000000002");

let server: FakeGuild;
let channel: FakeChannel;
let client: ReturnType<typeof fakeClient>;
let guild: Guild;

function withContext<T extends object>(interaction: T, userId: string, on: FakeGuild = server): T {
  return Object.assign(interaction, {
    client,
    channelId: channel.id,
    member: on.members.cache.get(userId) ?? null,
  });
}
const route = (i: any) => routeInteraction(i, i.client);
const last = (i: { replies: any[]; updates: any[] }) => i.updates.at(-1) ?? i.replies.at(-1);
/** Every component, including a form label's single `component`. */
const parts = (payload: any): any[] =>
  flattenComponents(payload).flatMap((c) => (c.component ? [c, ...parts({ components: [c.component] })] : [c]));
const idOf = (payload: any, prefix: string) => parts(payload).find((c) => typeof c.custom_id === "string" && c.custom_id.startsWith(join.PREFIX + prefix))?.custom_id as string | undefined;
const button = (payload: any, label: string) => parts(payload).find((c) => c.type === 2 && c.label === label);

async function slash(userId = RAIDER, options: Record<string, unknown> = {}, on: FakeGuild = server) {
  const i = withContext(fakeChatInput({ commandName: "join", guild: on as any, userId, channel: channel as any, options }), userId, on);
  await route(i);
  return i;
}
async function press(customId: string, userId = RAIDER) {
  const i = withContext(fakeButton(customId, { userId, guild: server as any, channel: channel as any }), userId);
  await route(i);
  return i;
}
async function choose(customId: string, value: string, userId = RAIDER) {
  const i = withContext(fakeSelect(customId, [value], { userId, guild: server as any, channel: channel as any }), userId);
  await route(i);
  return i;
}
async function submit(customId: string, values: Record<string, string>, userId = RAIDER) {
  const i = withContext(fakeModalSubmit(customId, { note: "", ...values }, { userId, guild: server as any, channel: channel as any }), userId);
  await route(i);
  return i;
}
const classIndex = (cls: string) => String(join.CLASSES.indexOf(cls as any));

/** Steps through step 1 as a new raider: class, main spec, and optionally Freelancer. Returns the last step-1 payload. */
async function stepOneDone(userId = RAIDER, { cls = "ROGUE", main = "0", freelancer = false } = {}) {
  let view = last(await slash(userId));
  view = last(await choose(idOf(view, "cls")!, classIndex(cls), userId));
  view = last(await choose(idOf(view, "main")!, main, userId));
  if (freelancer) view = last(await press(idOf(view, "pick")!, userId));
  return view;
}
async function openForm(userId = RAIDER, opts = {}) {
  const view = await stepOneDone(userId, opts);
  const i = await press(idOf(view, "next")!, userId);
  return i.modals[0];
}

beforeEach(async () => {
  await resetForever();
  resetJoinAttempts();
  join.resetJoinNotes();
  resetMembersCached();
  const owner = await makePerson({ discordId: OWNER, displayName: "Owner" });
  guild = await makeGuild({ serverId: SERVER, name: "Forever" });
  await makeGuildRole(guild, owner, { roleId: OFFICER_ROLE.id, level: "OFFICER" });
  const officer = await makePerson({ discordId: OFFICER, displayName: "Kael" });
  await makeGuildMember(guild, officer);
  const member = await makePerson({ discordId: MEMBER, displayName: "Mem" });
  await makeGuildMember(guild, member);
  server = fakeGuild({
    id: SERVER,
    ownerId: OWNER,
    roles: [OFFICER_ROLE, ROGUE_ROLE],
    members: [
      fakeMember({ id: RAIDER, name: "Ronan", roles: [ROGUE_ROLE] }),
      fakeMember({ id: OFFICER, name: "Kael", roles: [OFFICER_ROLE] }),
      fakeMember({ id: MEMBER, name: "Mem" }),
      fakeMember({ id: OWNER, name: "Owner" }),
    ],
  });
  channel = fakeChannel();
  client = fakeClient({ guilds: [server as any], channels: [channel] });
  markMembersCached(SERVER);
});
afterEach(() => vi.restoreAllMocks());

describe("every reply", () => {
  it("is private, Components V2 and pings nobody, all the way to Request sent", async () => {
    const seen: any[] = [];
    let view = last(await slash());
    seen.push(view);
    view = last(await choose(idOf(view, "cls")!, classIndex("ROGUE")));
    seen.push(view);
    view = last(await choose(idOf(view, "main")!, "0"));
    seen.push(view);
    const formId = (await press(idOf(view, "next")!)).modals[0].custom_id;
    seen.push(last(await submit(formId, { first: "Zul", last: "Ky" })));
    for (const p of seen) {
      expect(p.flags & MessageFlags.Ephemeral, payloadText(p)).toBeTruthy();
      expect(p.flags & MessageFlags.IsComponentsV2).toBeTruthy();
      expect(p.allowedMentions).toEqual({ parse: [] });
    }
  });
});

describe("step 1", () => {
  it("prefills the class from a class role, with the hint, and starts with no main spec and Next off", async () => {
    const view = last(await slash());
    const text = payloadText(view);
    expect(text).toContain("Join Forever · step 1 of 2");
    expect(text).toContain("Picked from your Rogue role");
    const cls = parts(view).find((c) => c.custom_id?.startsWith(join.PREFIX + "cls"));
    expect(cls.options.find((o: any) => o.default)?.label).toBe("Rogue");
    const main = parts(view).find((c) => c.custom_id?.startsWith(join.PREFIX + "main"));
    expect(main.options.some((o: any) => o.default)).toBe(false);
    expect(button(view, "Next: your name").disabled).toBe(true);
    expect(text).toMatch(/Pick a main spec to go on/);
  });

  it("someone with no class role picks a class first; Next says so", async () => {
    const view = last(await slash(OWNER));
    expect(parts(view).some((c) => c.custom_id?.startsWith(join.PREFIX + "main"))).toBe(false);
    expect(payloadText(view)).toMatch(/Pick a class and a main spec to go on/);
  });

  it("picking a class resets the specs to that class's, and drops the role hint", async () => {
    let view = last(await slash());
    view = last(await choose(idOf(view, "main")!, "0"));
    view = last(await choose(idOf(view, "cls")!, classIndex("PRIEST")));
    const main = parts(view).find((c) => c.custom_id?.startsWith(join.PREFIX + "main"));
    expect(main.options.map((o: any) => o.label).join(" ")).toMatch(/Holy/);
    expect(main.options.some((o: any) => o.default)).toBe(false);
    expect(payloadText(view)).not.toContain("Picked from your");
    expect(button(view, "Next: your name").disabled).toBe(true);
  });

  it("the off-spec list leaves out the main spec, and picking the off-spec as main clears it", async () => {
    let view = last(await slash());
    view = last(await choose(idOf(view, "main")!, "0"));
    const off = parts(view).find((c) => c.custom_id?.startsWith(join.PREFIX + "off"));
    const mainLabel = parts(view).find((c) => c.custom_id?.startsWith(join.PREFIX + "main")).options.find((o: any) => o.default).label;
    expect(off.options.map((o: any) => o.label)).not.toContain(mainLabel);
    view = last(await choose(idOf(view, "off")!, "1"));
    view = last(await choose(idOf(view, "main")!, "1"));
    const offNow = parts(view).find((c) => c.custom_id?.startsWith(join.PREFIX + "off"));
    expect(offNow.options.find((o: any) => o.default)?.value).toBe("-");
  });

  it("the picked commitment is text with a check mark and no button; the other has Pick", async () => {
    let view = await stepOneDone();
    expect(payloadText(view)).toContain("✓ **Raider** (picked)");
    expect(parts(view).filter((c) => c.type === 2 && c.label === "Pick")).toHaveLength(1);
    view = last(await press(idOf(view, "pick")!));
    expect(payloadText(view)).toContain("✓ **Freelancer** (picked)");
    expect(payloadText(view)).toContain("Raiders get spots first. Freelancers fill the rest.");
    expect(payloadText(view)).not.toMatch(/Trial/);
  });

  it("Cancel replaces the reply and sends nothing", async () => {
    const view = last(await slash());
    const i = await press(idOf(view, "cancel")!);
    expect(payloadText(last(i))).toBe("Cancelled. Nothing was sent.");
    expect(parts(last(i)).filter((c) => c.type === 2)).toHaveLength(0);
    expect(await prisma.guildMember.count({ where: { guildId: guild.id, status: "PENDING" } })).toBe(0);
  });

  it("someone with characters sees them instead, with only a note in step 2", async () => {
    const person = await makePerson({ discordId: RAIDER, displayName: "Ronan" });
    await makeCharacter(person, { firstName: "Zul", lastName: "Ky", class: "ROGUE" });
    const view = last(await slash());
    expect(payloadText(view)).toContain("Your characters come with your request:");
    expect(payloadText(view)).toContain("Zul Ky · Rogue");
    expect(parts(view).some((c) => c.custom_id?.startsWith(join.PREFIX + "cls"))).toBe(false);
    const next = button(view, "Next: a note");
    expect(next.disabled ?? false).toBe(false);
    const form = (await press(next.custom_id)).modals[0];
    const ids = JSON.stringify(form);
    expect(ids).toContain('"custom_id":"note"');
    expect(ids).not.toContain('"custom_id":"first"');
    const done = await submit(form.custom_id, { note: "Hello" });
    expect(payloadText(last(done))).toContain("Request sent");
  });
});

describe("step 2 and Request sent", () => {
  it("the form has the names and an optional note of at most 300, a title of at most 45, and the summary", async () => {
    const form = await openForm();
    expect(form.title).toBe("Join Forever · step 2 of 2");
    const json = JSON.stringify(form);
    expect(json).toContain("Officers see what you enter here.");
    expect(json).toMatch(/Rogue · \w+ · Raider/);
    const inputs = parts(form).filter((c) => c.type === 4);
    expect(inputs.map((c: any) => c.custom_id)).toEqual(["first", "last", "note"]);
    expect(inputs.find((c: any) => c.custom_id === "note")).toMatchObject({ max_length: 300, required: false });
  });

  it("cuts a long guild name's title to 45 characters", async () => {
    await prisma.guild.update({ where: { id: guild.id }, data: { name: "A Very Long Guild Name That Goes On And On" } });
    const form = await openForm();
    expect([...form.title].length).toBeLessThanOrEqual(45);
  });

  it("sends the request: the row, the character, and Request sent with /profile coming soon", async () => {
    const form = await openForm(RAIDER, { freelancer: true });
    const done = await submit(form.custom_id, { first: "zul", last: "KY", note: "Weekends\nmostly" });
    const text = payloadText(last(done));
    expect(text).toContain("Request sent");
    expect(text).toContain("/profile (coming soon)");
    const person = await prisma.person.findFirstOrThrow({ where: { discordId: RAIDER } });
    expect(await prisma.guildMember.findFirstOrThrow({ where: { guildId: guild.id, personId: person.id } })).toMatchObject({
      status: "PENDING",
      commitment: "WHEN_FREE",
      joinNote: "Weekends\nmostly",
    });
    expect(await prisma.character.findFirstOrThrow({ where: { personId: person.id } })).toMatchObject({ firstName: "Zul", lastName: "Ky", class: "ROGUE" });
  });

  it("posts nothing to officers (that's E4)", async () => {
    const form = await openForm();
    await submit(form.custom_id, { first: "Zul", last: "Ky" });
    expect(channel.sent).toHaveLength(0);
  });
});

describe("the draft lives in the ids", () => {
  it("survives a restart: a fresh copy of the module finishes the flow from the old reply's ids", async () => {
    const view = await stepOneDone();
    const nextId = idOf(view, "next")!;
    vi.resetModules();
    const fresh = await import("../../src/interactions/router.js");
    // A restarted bot warms its member cache again before anything passes.
    (await import("../../src/lib/memberDirectory.js")).markMembersCached(SERVER);
    const i = withContext(fakeButton(nextId, { userId: RAIDER, guild: server as any }), RAIDER);
    await fresh.routeInteraction(i as any, client);
    const form = i.modals[0];
    expect(form.custom_id.startsWith(join.PREFIX + "form")).toBe(true);
    const done = withContext(fakeModalSubmit(form.custom_id, { first: "Zul", last: "Ky", note: "" }, { userId: RAIDER, guild: server as any }), RAIDER);
    await fresh.routeInteraction(done as any, client);
    expect(payloadText(last(done))).toContain("Request sent");
  });

  it("every id fits in 100 characters, for every class, spec pair and commitment, and Try again with two 12-letter names", () => {
    const g = { id: "ffffffff-ffff-4fff-bfff-ffffffffffff", name: "G" };
    let longest = 0;
    for (const cls of join.CLASSES) {
      for (const freelancer of [false, true]) {
        const s = { mode: "new" as const, cls, fromRole: true, main: null, off: null, commitment: freelancer ? ("freelancer" as const) : ("raider" as const) };
        const specs = parts(join.stepOne(g, s)).find((c) => c.custom_id?.includes("main"))!.options.map((o: any) => o.value);
        for (const m of specs) {
          const state = join.decodeState(join.encodeState({ ...s, main: specsFor(cls)[Number(m)]!, off: specsFor(cls).find((x, i) => i !== Number(m)) ?? null }))!;
          expect(state).toBeTruthy();
          const payloads = [join.stepOne(g, state), join.tryAgain(g, state, "x", { first: "Ääääääääääää", last: "Ţţţţţţţţţţţţ" }), { components: [join.nameForm(g, state)] }];
          for (const p of payloads) for (const c of parts(p)) if (c.custom_id) longest = Math.max(longest, [...c.custom_id].length, c.custom_id.length);
        }
      }
    }
    expect(longest).toBeLessThanOrEqual(100);
  });

  it.each([
    ["a guild id that isn't a UUID", (g: string, st: string) => `${join.PREFIX}next:nope:${st}`],
    ["another server's guild", (_g: string, st: string) => `${join.PREFIX}next:OTHER:${st}`],
    ["a missing guild", (_g: string, st: string) => `${join.PREFIX}next:00000000-0000-4000-8000-000000000000:${st}`],
    ["a state that isn't one", (g: string) => `${join.PREFIX}next:${g}:garbage`],
    ["a class index past the end", (g: string) => `${join.PREFIX}next:${g}:n.9.0.-.r.0`],
    ["a spec index past the class's", (g: string) => `${join.PREFIX}next:${g}:n.6.7.-.r.0`],
    ["an off-spec equal to the main", (g: string) => `${join.PREFIX}next:${g}:n.6.0.0.r.0`],
    ["an unknown action", (g: string, st: string) => `${join.PREFIX}explode:${g}:${st}`],
  ])("a forged id with %s gets a private refusal, never a throw or a form", async (_, make) => {
    const other = await makeGuild({ serverId: OTHER_SERVER, name: "Elsewhere" });
    const good = join.encodeState({ mode: "new", cls: "ROGUE", fromRole: false, main: "Combat", off: null, commitment: "raider" });
    const id = make(guild.id, good).replace("OTHER", other.id);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const i = await press(id);
    expect(i.modals).toHaveLength(0);
    const out = last(i);
    expect(out, "an answer").toBeTruthy();
    expect(payloadText(out)).toMatch(/This guild no longer exists|Something went wrong handling that/);
    expect(errors).not.toHaveBeenCalled();
  });

  it("a forged select value gets a refusal, not a throw", async () => {
    const view = last(await slash());
    for (const [prefix, value] of [["cls", "9"], ["cls", "x"], ["main", "8"]] as const) {
      const i = await choose(idOf(view, prefix)!, value);
      expect(payloadText(last(i))).toMatch(/Something went wrong handling that/);
    }
  });

  it("a forged form can't make a character of a spec the class doesn't have", async () => {
    const i = await submit(`${join.PREFIX}form:${guild.id}:n.6.9.-.r.0`, { first: "Zul", last: "Ky" });
    expect(payloadText(last(i))).toMatch(/Something went wrong handling that/);
    expect(await prisma.character.count()).toBe(0);
  });
});

function specsFor(cls: string): string[] {
  const g = { id: "ffffffff-ffff-4fff-bfff-ffffffffffff", name: "G" };
  const s = { mode: "new" as const, cls: cls as any, fromRole: false, main: null, off: null, commitment: "raider" as const };
  // The main spec select lists the class's specs in SPECS order.
  return parts(join.stepOne(g, s)).find((c) => c.custom_id?.includes("main"))!.options.map((o: any) => o.label.replace(/ \((healer|tank|damage)\)$/, ""));
}

describe("refused names and Try again", () => {
  it("names the box and the rule, logs only field and rule, and Try again refills the names and the note", async () => {
    const logs = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const form = await openForm();
    const refused = await submit(form.custom_id, { first: "Zul", last: "Ky2", note: "My note" });
    expect(payloadText(last(refused))).toContain("Last name: letters only");
    const lines = logs.mock.calls.map((c) => c.join(" "));
    expect(lines).toContain("join name refused field=last rule=letters");
    for (const l of lines) expect(l).not.toMatch(/Ky2|Zul|My note/);
    const again = await press(button(last(refused), "Try again").custom_id);
    const json = JSON.stringify(again.modals[0]);
    expect(json).toContain('"value":"Zul"');
    expect(json).toContain('"value":"My note"');
    expect(json).not.toContain("Ky2");
  });

  it.each([
    ["a colon", "Zu:l"],
    ["an emoji", "Zul🐉"],
    ["twelve accented letters", "Ééééééééééé2"],
    ["a space", "Zul Ky"],
  ])("a refused name with %s gives a Try again id that fits and parses, and refills no unsafe text", async (_, bad) => {
    const form = await openForm();
    const refused = await submit(form.custom_id, { first: bad, last: "Ky" });
    const again = button(last(refused), "Try again");
    expect(again.custom_id.length).toBeLessThanOrEqual(100);
    // Only clean names ride in the id: the unsafe one is left out, so the id still has its six parts.
    expect(again.custom_id.split(":")).toHaveLength(6);
    expect(again.custom_id).not.toContain(bad);
    const opened = await press(again.custom_id);
    expect(opened.modals).toHaveLength(1);
    const values = parts(opened.modals[0]).filter((c) => c.type === 4).map((c: any) => c.value ?? "");
    expect(values).not.toContain(bad);
  });

  it("Back to step 1 keeps the picks", async () => {
    const form = await openForm(RAIDER, { freelancer: true });
    const refused = await submit(form.custom_id, { first: "Z", last: "Ky" });
    const back = await press(button(last(refused), "Back to step 1").custom_id);
    expect(payloadText(last(back))).toContain("✓ **Freelancer** (picked)");
    expect(button(last(back), "Next: your name").disabled ?? false).toBe(false);
  });

  it("a name taken in the guild says so, with Try again, and nothing about the other character", async () => {
    const other = await makePerson({ discordId: "399", displayName: "Other" });
    const ch = await makeCharacter(other, { firstName: "Zul", lastName: "Ky" });
    await makeGuildMember(guild, other);
    await prisma.characterNameClaim.create({ data: { guildId: guild.id, characterId: ch.id, nameKey: ch.nameKey } });
    const form = await openForm();
    const i = await submit(form.custom_id, { first: "Zul", last: "Ky" });
    const text = payloadText(last(i));
    expect(text).toContain("That name is taken in Forever. If it's yours, ask an officer.");
    expect(text).not.toContain("Other");
    expect(button(last(i), "Try again")).toBeTruthy();
  });

  it("an existing character's clash names it and says what to do, with no Try again", async () => {
    const other = await makePerson({ discordId: "399", displayName: "Other" });
    const theirs = await makeCharacter(other, { firstName: "Zul", lastName: "Ky" });
    await makeGuildMember(guild, other);
    await prisma.characterNameClaim.create({ data: { guildId: guild.id, characterId: theirs.id, nameKey: theirs.nameKey } });
    const me = await makePerson({ discordId: RAIDER, displayName: "Ronan" });
    await makeCharacter(me, { firstName: "Zul", lastName: "Ky" });
    const view = last(await slash());
    const form = (await press(button(view, "Next: a note").custom_id)).modals[0];
    const i = await submit(form.custom_id, {});
    expect(payloadText(last(i))).toMatch(/Your character Zul Ky has the same name/);
    expect(button(last(i), "Try again")).toBeUndefined();
  });

  it("the 21st try in an hour says to try later", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const other = await makePerson({ discordId: "399", displayName: "Other" });
    const ch = await makeCharacter(other, { firstName: "Zul", lastName: "Ky" });
    await makeGuildMember(guild, other);
    await prisma.characterNameClaim.create({ data: { guildId: guild.id, characterId: ch.id, nameKey: ch.nameKey } });
    const form = await openForm();
    for (let n = 0; n < 20; n++) await submit(form.custom_id, { first: "Zul", last: "Ky" });
    const i = await submit(form.custom_id, { first: "Fresh", last: "Name" });
    expect(payloadText(last(i))).toContain("You've tried a lot of names in the last hour. Try again later.");
  });
});

describe("which guild", () => {
  it("in a server with no guild, says so and points to the site", async () => {
    const bare = fakeGuild({ id: OTHER_SERVER, members: [fakeMember({ id: RAIDER, name: "Ronan" })] });
    const i = await slash(RAIDER, {}, bare);
    expect(payloadText(last(i))).toContain("This server has no guild on Ready Check yet.");
  });

  it("with several guilds and none picked, offers a button per guild; one opens step 1 in place", async () => {
    const second = await makeGuild({ serverId: SERVER, name: "Alts" });
    const i = await slash();
    const view = last(i);
    const buttons = parts(view).filter((c) => c.type === 2);
    expect(buttons.map((b: any) => b.label).sort()).toEqual(["Alts", "Forever"]);
    const go = await press(buttons.find((b: any) => b.label === "Alts").custom_id);
    expect(go.updates).toHaveLength(1);
    expect(payloadText(last(go))).toContain("Join Alts · step 1 of 2");
    expect(second.id).toBeTruthy();
  });

  it("with more than 5 guilds, says to use the option", async () => {
    for (const n of ["B", "C", "D", "E", "F"]) await makeGuild({ serverId: SERVER, name: `Guild ${n}` });
    const i = await slash();
    expect(payloadText(last(i))).toContain("Use /join's guild option");
    expect(parts(last(i)).filter((c) => c.type === 2)).toHaveLength(0);
  });

  it("the guild option picks one; another server's guild id or junk reads as gone", async () => {
    const second = await makeGuild({ serverId: SERVER, name: "Alts" });
    const other = await makeGuild({ serverId: OTHER_SERVER, name: "Elsewhere" });
    expect(payloadText(last(await slash(RAIDER, { guild: second.id })))).toContain("Join Alts");
    expect(payloadText(last(await slash(RAIDER, { guild: other.id })))).toContain("This guild no longer exists.");
    expect(payloadText(last(await slash(RAIDER, { guild: "' OR 1=1" })))).toContain("This guild no longer exists.");
  });

  it("autocomplete lists only this server's guilds, by id", async () => {
    await makeGuild({ serverId: OTHER_SERVER, name: "Elsewhere" });
    const second = await makeGuild({ serverId: SERVER, name: "Alts" });
    const i = fakeAutocomplete({ commandName: "join", guild: server as any, focused: "guild", options: { guild: "" } });
    await route(Object.assign(i, { client }));
    expect(i.responses[0]!.map((r) => r.value).sort()).toEqual([guild.id, second.id].sort());
  });
});

describe("standing", () => {
  it("a pending person gets the waiting reply with a timestamp and Withdraw; Keep it brings it back", async () => {
    const form = await openForm();
    await submit(form.custom_id, { first: "Zul", last: "Ky" });
    const view = last(await slash());
    expect(payloadText(view)).toMatch(/Your request to join Forever is waiting for an officer\. Sent <t:\d+:R>\./);
    const ask = await press(button(view, "Withdraw request").custom_id);
    expect(payloadText(last(ask))).toContain("Withdraw your request to join Forever?");
    const keep = await press(button(last(ask), "Keep it").custom_id);
    expect(payloadText(last(keep))).toContain("is waiting for an officer");
    const person = await prisma.person.findFirstOrThrow({ where: { discordId: RAIDER } });
    expect((await prisma.guildMember.findFirstOrThrow({ where: { personId: person.id } })).status).toBe("PENDING");
  });

  it("Withdraw frees the request, and /join then starts again", async () => {
    const form = await openForm();
    await submit(form.custom_id, { first: "Zul", last: "Ky" });
    const view = last(await slash());
    const ask = await press(button(view, "Withdraw request").custom_id);
    const done = await press(button(last(ask), "Withdraw").custom_id);
    expect(payloadText(last(done))).toContain("Request withdrawn");
    const person = await prisma.person.findFirstOrThrow({ where: { discordId: RAIDER } });
    expect((await prisma.guildMember.findFirstOrThrow({ where: { personId: person.id } })).status).toBe("WITHDRAWN");
    expect(await prisma.characterNameClaim.count()).toBe(0);
    // Their character comes with the next request.
    expect(payloadText(last(await slash()))).toContain("Your characters come with your request:");
  });

  it("an old Withdraw pressed twice says there's nothing to withdraw", async () => {
    const form = await openForm();
    await submit(form.custom_id, { first: "Zul", last: "Ky" });
    const ask = await press(button(last(await slash()), "Withdraw request").custom_id);
    const yes = button(last(ask), "Withdraw").custom_id;
    await press(yes);
    expect(payloadText(last(await press(yes)))).toContain("There's no request waiting to withdraw.");
  });

  it.each([["a member", MEMBER], ["an officer", OFFICER]])("%s is told they're already in", async (_, who) => {
    expect(payloadText(last(await slash(who)))).toContain("You're already in Forever.");
  });

  it("while the cache is cold, says it's starting", async () => {
    resetMembersCached();
    expect(payloadText(last(await slash()))).toContain("Ready Check is starting up. Try again in a minute.");
  });

  it("a request that becomes pending between step 1 and the form shows the waiting reply", async () => {
    const form = await openForm();
    await submit(form.custom_id, { first: "Zul", last: "Ky" });
    const again = await submit(form.custom_id, { first: "Zul", last: "Ky" });
    expect(payloadText(last(again))).toMatch(/waiting for an officer/);
  });
});

describe("/raidlead join-post", () => {
  const post = async (userId: string, options: Record<string, unknown> = {}) => {
    const i = withContext(fakeChatInput({ commandName: "raidlead", subcommand: "join-post", guild: server as any, userId, channel: channel as any, options }), userId);
    await route(i);
    return i;
  };

  it("an officer posts Ask to join in the channel, pinging nobody; its button starts a fresh private step 1", async () => {
    const i = await post(OFFICER);
    expect(i.replies[0]).toMatchObject({ content: `${raidlead.TEXT.posted}\n${raidlead.TEXT.noOfficerChannel}`, allowedMentions: { parse: [] } });
    expect(i.replies[0].flags & MessageFlags.Ephemeral).toBeTruthy();
    expect(channel.sent).toHaveLength(1);
    const posted = channel.sent[0]!.payloads[0] as any;
    expect(posted.allowedMentions).toEqual({ parse: [] });
    expect(posted.flags & MessageFlags.Ephemeral).toBeFalsy();
    const ask = button(posted, "Ask to join");
    const pressed = await press(ask.custom_id);
    expect(pressed.replies).toHaveLength(1);
    expect(pressed.updates).toHaveLength(0);
    expect(payloadText(pressed.replies[0])).toContain("Join Forever · step 1 of 2");
    expect(pressed.replies[0].flags & MessageFlags.Ephemeral).toBeTruthy();
  });

  it("refuses a raider, a member and the cold cache, posting nothing", async () => {
    expect((await post(RAIDER)).replies[0].content).toBe(raidlead.TEXT.notOfficer);
    expect((await post(MEMBER)).replies[0].content).toBe(raidlead.TEXT.notOfficer);
    resetMembersCached();
    expect((await post(OFFICER)).replies[0].content).toBe(raidlead.TEXT.starting);
    expect(channel.sent).toHaveLength(0);
  });

  it("a deleted guild's old button says the guild no longer exists", async () => {
    await post(OFFICER);
    const ask = button(channel.sent[0]!.payloads[0], "Ask to join");
    await prisma.guild.delete({ where: { id: guild.id } });
    expect(payloadText(last(await press(ask.custom_id)))).toContain("This guild no longer exists.");
  });

  it("a channel it can't post in gets a reply that says so", async () => {
    channel.send = async () => {
      throw new Error("Missing Access");
    };
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await post(OFFICER)).replies[0].content).toBe(raidlead.TEXT.cantPost);
  });
});

describe("/trial is gone", () => {
  it("isn't registered anywhere, and its old buttons get the retired reply", async () => {
    for (const env of [{}, { GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "staging" }]) {
      expect(commandList(env).map((c) => c.data.name)).not.toContain("trial");
      expect(commandList(env).map((c) => c.data.name)).toEqual(expect.arrayContaining(["join", "raidlead"]));
    }
    const old = withContext(fakeButton("trial:next", { userId: RAIDER, guild: server as any }), RAIDER);
    await route(old);
    expect(old.replies[0].content).toBe(RETIRED_VIEW_REPLY);
  });
});
