import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setFeatures } from "@ready-check/core/features.js";
import { prisma } from "@ready-check/core/db.js";
import type { Character, Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { commandList } from "../../src/commands/index.js";
import * as join from "../../src/commands/join.js";
import { CALLOUT_TEXT } from "../../src/commands/callout.js";
import { MY_SHOWN, MY_TEXT } from "../../src/commands/myAttendance.js";
import { CHAR_TEXT } from "../../src/commands/character.js";
import { HELP_TEXT, helpReply } from "../../src/commands/help.js";
import { SITE_TEXT } from "../../src/commands/site.js";
import { routeInteraction } from "../../src/interactions/router.js";
import { weeklyNight } from "../raidSetup.js";
import { setBroughtIn } from "@ready-check/core/callOuts.js";
import { postFor } from "../../src/lib/schedulePosts.js";
import { addRaid } from "@ready-check/core/raidNights.js";
import { DateTime } from "luxon";
import { buttonId, buttonLabels, componentCount, fakeButton, fakeChatInput, fakeClient, fakeGuild, fakeModalSubmit, fakeSelect, flattenComponents, payloadText } from "../../../../test/discord.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeRosterCharacter, makeTeamMember, resetForever } from "../../../../test/forever.js";
import { FakeDirectory } from "../../../../packages/core/test/integration/access/directory.js";

// The raiders' MVP commands: /attendance (and the post's buttons), /character and
// /help, through the router as Discord sends them.

const SERVER = "111111111111111111";
const OWNER = "900000000000000009";
const OFFICER = "900000000000000002";
const OFFICER_ROLE = "502";
const LYRA = "900000000000000005";
const STRANGER = "900000000000000006";
const JOIN_CHANNEL = "333333333333333335";
const SCHEDULE = "333333333333333334";
const NOW = new Date("2027-01-04T15:00:00Z"); // Monday 9:00 AM Central

let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let lyra: Person;
let character: Character;
const client = fakeClient();
const discordGuild = fakeGuild({ id: SERVER });
const base = (userId: string) => ({ userId, guild: discordGuild as never, client });
const commands = () => new Map(commandList({}).map((c) => [c.data.name, c]));
async function run<T>(i: T): Promise<T> {
  await routeInteraction(i as never, client as never, commands());
  return i;
}
const cmd = (commandName: string, userId = LYRA) => run(fakeChatInput({ commandName, ...base(userId) }));
const press = (id: string, userId = LYRA) => run(fakeButton(id, base(userId)));
const reply = (i: { replies: unknown[] }) => i.replies.at(-1) as never;
const updated = (i: { updates: unknown[] }) => i.updates.at(-1) as never;
const said = (p: never) => ((p as { content?: string }).content ?? payloadText(p));
const selectOf = (p: never) => flattenComponents(p).find((c) => c.type === 3 || c.data?.type === 3);
const selectId = (p: never) => {
  const s = selectOf(p);
  return (s.custom_id ?? s.data?.custom_id) as string;
};
const optionsOf = (p: never) => {
  const s = selectOf(p);
  return (s.options ?? []).map((o: { data?: object }) => o.data ?? o) as { label: string; value: string; default?: boolean }[];
};
const outCount = () => prisma.callOut.count({ where: { endedAt: null } });

async function nights() {
  await weeklyNight(directory, OFFICER, team.id, 1, 19, 0, ["ONY"]); // tonight
  await weeklyNight(directory, OFFICER, team.id, 3, 19, 0, ["HYJAL"]);
  return prisma.raidNight.findMany({ where: { teamId: team.id }, orderBy: { startsAt: "asc" } });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  setFeatures();
  await resetForever();
  const owner = await makePerson({ discordId: OWNER, displayName: "Owner" });
  lyra = await makePerson({ discordId: LYRA, displayName: "Lyra" });
  await makePerson({ discordId: STRANGER, displayName: "Stranger" });
  await makePerson({ discordId: OFFICER, displayName: "Mira" });
  directory = new FakeDirectory().join(SERVER, OWNER).setOwner(SERVER, OWNER).join(SERVER, OFFICER, [OFFICER_ROLE]).join(SERVER, LYRA).join(SERVER, STRANGER).defineRole(SERVER, OFFICER_ROLE);
  join.setJoinDirectory(() => directory);
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago", joinChannelId: JOIN_CHANNEL });
  team = await makeForeverTeam(guild, { channelId: SCHEDULE });
  await makeGuildMember(guild, owner);
  await makeGuildRole(guild, owner, { roleId: OFFICER_ROLE, level: "OFFICER" });
  await makeGuildMember(guild, lyra);
  character = await makeCharacter(lyra, { firstName: "Lyra", lastName: "Dawn", class: "PRIEST" }, { spec: "Holy", role: "HEALER" });
  await makeRosterCharacter(await makeTeamMember(team, lyra), character);
});
afterEach(() => {
  setFeatures();
  vi.useRealTimers();
});

/** What each night in My attendance starts with, top to bottom. */
const marksOf = (content: string) => content.split("\n").filter((l) => /\*\*<t:\d+:F>\*\*$/.test(l)).map((l) => l.split(" ")[0]);

describe("Call out and I'm in on the post", () => {
  it("calls out of one night with an Undo that brings them back", async () => {
    const [tonight] = await nights();
    const out = await press(`rc-att:out:${tonight!.id}`);
    expect(said(reply(out))).toMatch(/^❌ You're out for \*\*<t:\d+:F>\*\*\./);
    expect(await outCount()).toBe(1);
    const undo = await press(buttonId(reply(out), CALLOUT_TEXT.undo));
    expect(said(updated(undo))).toMatch(/^✅ You're back in for/);
    expect(await outCount()).toBe(0);
  });

  it("says so when they're already in, offering Call out", async () => {
    const [tonight] = await nights();
    const again = await press(`rc-att:in:${tonight!.id}`);
    expect(said(reply(again))).toMatch(/^You're already in for/);
    expect(buttonLabels(reply(again)).map((b) => b.label)).toEqual([CALLOUT_TEXT.callOut]);
  });

  it("refuses Sign up for someone who hasn't joined the guild, with Ask to join", async () => {
    const { night } = await addRaid(directory, { kind: "person", person: await prisma.person.findFirstOrThrow({ where: { discordId: OFFICER } }) }, {
      teamId: team.id,
      kind: "OFF_NIGHT",
      date: DateTime.fromJSDate(NOW, { zone: "America/Chicago" }).plus({ days: 2 }).toISODate(),
      hour: 19,
      minute: 0,
      instance: "BARROW",
    });
    const out = await press(`rc-att:signup:${night.id}`, STRANGER);
    expect(said(reply(out))).toBe(CALLOUT_TEXT.notInGuild("Ascend"));
    expect(buttonId(reply(out), "Ask to join")).toMatch(/^rc-join:start:/);
  });

  it("the post's + Sign up signs them up once; a second press says they already are, with Cancel sign-up", async () => {
    const { night } = await addRaid(directory, { kind: "person", person: await prisma.person.findFirstOrThrow({ where: { discordId: OFFICER } }) }, {
      teamId: team.id,
      kind: "OFF_NIGHT",
      date: DateTime.fromJSDate(NOW, { zone: "America/Chicago" }).plus({ days: 2 }).toISODate(),
      hour: 19,
      minute: 0,
      instance: "BARROW",
    });
    const first = await press(`rc-att:signup:${night.id}`);
    expect(said(reply(first))).not.toMatch(/^You're already signed up/);
    expect(await prisma.signUp.count({ where: { raidNightId: night.id, endedAt: null } })).toBe(1);
    const again = await press(`rc-att:signup:${night.id}`);
    expect(said(reply(again))).toMatch(/^You're already signed up for/);
    expect(buttonLabels(reply(again)).map((b) => b.label)).toEqual([CALLOUT_TEXT.cancelSignUp]);
    expect(await prisma.signUp.count({ where: { raidNightId: night.id, endedAt: null } })).toBe(1);
  });

  it("refuses someone who hasn't joined the guild, with its own Ask to join button, naming neither button (owner, 2026-12-30)", async () => {
    const [tonight] = await nights();
    for (const pressed of ["out", "in"]) {
      const out = await press(`rc-att:${pressed}:${tonight!.id}`, STRANGER);
      expect(said(reply(out))).toBe(CALLOUT_TEXT.notInGuild("Ascend"));
      expect(buttonId(reply(out), "Ask to join")).toMatch(/^rc-join:start:/);
    }
    expect(await outCount()).toBe(0);
  });

  it("signs a Freelancer up with I'm in: on the bench, then in once an officer brings them in, with no DM", async () => {
    const [tonight, wednesday] = await nights();
    const fen = await prisma.person.findFirstOrThrow({ where: { discordId: STRANGER } });
    const member = await makeGuildMember(guild, fen);
    await makeCharacter(fen, { firstName: "Fen", lastName: "Oak", class: "DRUID" }, { spec: "Restoration", role: "HEALER" });
    const post = async () => payloadText(((await postFor(team.id)) as { payload: unknown }).payload as never);
    const officer = { kind: "person" as const, person: await prisma.person.findFirstOrThrow({ where: { discordId: OFFICER } }) };

    const first = await press(`rc-att:in:${tonight!.id}`, STRANGER);
    expect(said(reply(first))).toMatch(/^🟦 You're signed up for/);
    expect(said(reply(first))).toContain(CALLOUT_TEXT.benchMore);
    expect(buttonLabels(reply(first)).map((b) => b.label)).toEqual([CALLOUT_TEXT.undo]);
    expect(await post()).toContain("**1/40** ready");
    expect(await post()).toContain("**+1 on the bench**: Fen");
    expect(said(reply(await cmd("attendance", STRANGER)))).toMatch(/🟦 \*\*<t:\d+:F>\*\*\n.* · On the bench/);

    await setBroughtIn(directory, officer, { raidNightId: tonight!.id, memberId: member.id, in: true });
    expect(await post()).toContain("**2/40** ready");
    expect(await post()).not.toContain("on the bench");
    const broughtIn = said(reply(await cmd("attendance", STRANGER)));
    expect(marksOf(broughtIn)[0]).toBe("✅");
    expect(broughtIn).not.toContain(MY_TEXT.onBench);

    await setBroughtIn(directory, officer, { raidNightId: tonight!.id, memberId: member.id, in: false });
    // No DM either way (owner, 2026-12-31: that waits for published lineups).
    expect(await prisma.personNotice.count()).toBe(0);

    // Call out takes the sign-up back; on a night they never signed up for it changes nothing.
    await press(`rc-att:out:${tonight!.id}`, STRANGER);
    expect(await prisma.signUp.count({ where: { endedAt: null } })).toBe(0);
    await press(`rc-att:out:${wednesday!.id}`, STRANGER);
    expect(await outCount()).toBe(0);
  });

  it("refuses a night from another server, and an id that doesn't parse", async () => {
    const other = await makeGuild({ serverId: "222222222222222222", name: "Elsewhere" });
    const theirs = await makeForeverTeam(other);
    await weeklyNight(directory, OFFICER, theirs.id, 1, 19, 0, ["ONY"]).catch(() => undefined);
    const night = await prisma.raidNight.findFirst({ where: { teamId: theirs.id } });
    if (night) expect(said(reply(await press(`rc-att:out:${night.id}`)))).toBe(CALLOUT_TEXT.notHere);
    expect(said(reply(await press("rc-att:out:not-a-uuid")))).toBe(CALLOUT_TEXT.notHere);
    expect(said(reply(await press("rc-att:frobnicate")))).toBe(CALLOUT_TEXT.wentWrong);
  });

  it("closes call-outs once the night starts", async () => {
    const [tonight] = await nights();
    vi.setSystemTime(new Date(tonight!.startsAt.getTime() + 60_000));
    expect(said(reply(await press(`rc-att:out:${tonight!.id}`)))).toBe(CALLOUT_TEXT.started);
  });
});

// The MVP canvas's "My attendance in Discord" (owner, 2026-12-30).
describe("My attendance and /attendance", () => {
  const offNight = async () =>
    (
      await addRaid(directory, { kind: "person", person: await prisma.person.findFirstOrThrow({ where: { discordId: OFFICER } }) }, {
        teamId: team.id,
        kind: "OFF_NIGHT",
        date: DateTime.fromJSDate(NOW, { zone: "America/Chicago" }).plus({ days: 2 }).toISODate(),
        hour: 22,
        minute: 0,
        instance: "BARROW",
      })
    ).night;

  it("shows their own status on each night with one button, and a press updates the same message with no Undo", async () => {
    const listed = await nights();
    const off = await offNight();
    const view = reply(await cmd("attendance"));
    expect(said(view)).toContain(MY_TEXT.header("Main Raid"));
    const shown = Number(/You're in for \*\*(\d+) of the next \1\*\* raid nights\./.exec(said(view))?.[1]);
    expect(shown).toBeGreaterThanOrEqual(2);
    expect(said(view)).toContain(MY_TEXT.offNights);
    expect(marksOf(said(view))).toEqual([...Array(shown).fill("✅"), "⬜"]);
    expect(said(view)).toContain(MY_TEXT.footer);
    expect(buttonId(view, MY_TEXT.signUp)).toBe(`rc-att:mset:all:${off.id}:on`);

    const pressed = await press(`rc-att:mset:all:${listed[1]!.id}:out`);
    const after = updated(pressed);
    expect(said(after)).toMatch(/^❌ You're out for <t:\d+:F>\./);
    expect(said(after)).toContain(`You're in for **${shown - 1} of the next ${shown}** raid nights.`);
    // Every night leads with its mark, and the words the button already says are gone.
    expect(marksOf(said(after))).toEqual(["✅", "❌", ...Array(shown - 2).fill("✅"), "⬜"]);
    expect(said(after)).not.toMatch(/· .*(You're|[Ss]igned up)/);
    expect(buttonId(after, MY_TEXT.imIn)).toBe(`rc-att:mset:all:${listed[1]!.id}:in`);
    expect(buttonLabels(after).map((b) => b.label)).not.toContain(CALLOUT_TEXT.undo);
    expect(await outCount()).toBe(1);

    const signed = updated(await press(`rc-att:mset:all:${off.id}:on`));
    expect(said(signed)).toMatch(/^✅ You're signed up for <t:\d+:F>\./);
    expect(marksOf(said(signed)).at(-1)).toBe("✅");
    expect(buttonId(signed, MY_TEXT.leave)).toBe(`rc-att:mset:all:${off.id}:off`);
  });

  it("is the post's My attendance button, for that team", async () => {
    await nights();
    const view = reply(await press(`rc-att:my:${team.id}`));
    expect(said(view)).toContain(MY_TEXT.header("Main Raid"));
  });

  it("puts later raid nights past the eight shown in a dropdown, saved in place", async () => {
    for (let d = 1; d <= 7; d++) await weeklyNight(directory, OFFICER, team.id, d, 21, 0, ["ONY"]).catch(() => undefined);
    const view = reply(await cmd("attendance"));
    const sections = flattenComponents(view).filter((c) => String(c.custom_id ?? c.data?.custom_id ?? "").startsWith("rc-att:mset:"));
    expect(sections).toHaveLength(MY_SHOWN);
    const later = optionsOf(view);
    expect(later.length).toBeGreaterThan(0);
    const saved = await run(fakeSelect(selectId(view), [later[0]!.value], base(LYRA)));
    expect(said(updated(saved))).toMatch(/^❌ You're out for/);
    expect(await outCount()).toBe(1);
  });

  it("puts every later night a Freelancer could sign up for in a dropdown, saved in place, within Discord's 40 components", async () => {
    for (let d = 1; d <= 7; d++) await weeklyNight(directory, OFFICER, team.id, d, 21, 0, ["ONY"]).catch(() => undefined);
    const officer = { kind: "person" as const, person: await prisma.person.findFirstOrThrow({ where: { discordId: OFFICER } }) };
    for (let d = 2; d <= 6; d++) await addRaid(directory, officer, { teamId: team.id, kind: "OFF_NIGHT", date: DateTime.fromJSDate(NOW, { zone: "America/Chicago" }).plus({ days: d }).toISODate(), hour: 12, minute: 0, instance: "BARROW" });
    const fen = await prisma.person.findFirstOrThrow({ where: { discordId: STRANGER } });
    await makeGuildMember(guild, fen);
    await makeCharacter(fen, { firstName: "Fen", lastName: "Oak", class: "DRUID" }, { spec: "Restoration", role: "HEALER" });

    const view = reply(await cmd("attendance", STRANGER));
    expect(said(view)).toContain(MY_TEXT.furtherSignUp);
    expect(selectId(view)).toMatch(/^rc-att:mjoin:all:/);
    const shown = flattenComponents(view).filter((c) => String(c.custom_id ?? c.data?.custom_id ?? "").startsWith("rc-att:mset:")).length;
    const coming = await prisma.raidNight.count({ where: { teamId: team.id, startsAt: { gt: NOW }, raids: { some: {} } } });
    const later = optionsOf(view);
    expect(shown + later.length).toBe(coming);
    const optional = await prisma.raidNight.findMany({ where: { id: { in: later.map((o) => o.value) }, kind: "OFF_NIGHT" } });
    expect(optional.length).toBeGreaterThan(0);
    const mandatory = later.find((o) => !optional.some((n) => n.id === o.value))!;
    const saved = updated(await run(fakeSelect(selectId(view), [mandatory.value, optional[0]!.id], base(STRANGER))));
    expect(said(saved)).toMatch(/^✅ You're signed up for <t:\d+:F>\.\n🟦 You're signed up for <t:\d+:F>, on the bench\./);
    expect(await prisma.signUp.count({ where: { endedAt: null } })).toBe(2);
    expect(said(updated(await run(fakeSelect(selectId(saved), [mandatory.value], base(STRANGER)))))).toMatch(/^You left /);
    expect(await prisma.signUp.findMany({ where: { endedAt: null }, select: { raidNightId: true } })).toEqual([{ raidNightId: mandatory.value }]);

    // A raider has both dropdowns: later raid nights to call out of, later Optional ones to sign up for.
    // With Open the site too, that's the fullest this message gets.
    vi.stubEnv("SITE_URL", "https://example.test");
    setFeatures({ raidersOnSite: true });
    try {
      await prisma.guild.update({ where: { id: guild.id }, data: { raidersSignIn: true } });
      const raider = reply(await cmd("attendance"));
      expect(said(raider)).toContain(MY_TEXT.furtherBoth);
      expect(JSON.stringify(raider)).toContain(MY_TEXT.openSite);
      expect(componentCount(raider)).toBe(40);
    } finally {
      setFeatures();
      vi.unstubAllEnvs();
    }
  });

  it("tells someone not on the team there's nothing to call out of, with Ask to join and How it works", async () => {
    const view = reply(await press(`rc-att:my:${team.id}`, STRANGER));
    expect(said(view)).toBe(MY_TEXT.notOnTeam("Main Raid"));
    expect(buttonId(view, "Ask to join")).toMatch(/^rc-join:start:/);
    expect(buttonId(view, MY_TEXT.howItWorks)).toBe("rc-help:post");
  });
});

describe("Future raids (old posts' dropdown)", () => {
  it("lists the coming nights in a dropdown, saves the ticked ones, and undoes them", async () => {
    const listed = await nights();
    const picker = reply(await press("rc-att:future:all"));
    expect(said(picker)).toContain("Which nights will you miss?");
    const options = optionsOf(picker);
    expect(options.length).toBeGreaterThanOrEqual(2);
    expect(options.every((o) => !o.default)).toBe(true);
    const picked = [listed[0]!.id, listed[1]!.id];
    const saved = await run(fakeSelect(selectId(picker), picked, base(LYRA)));
    expect(said(updated(saved))).toMatch(/^❌ You're out for \*\*<t:\d+:F> and <t:\d+:F>\*\*\./);
    expect(await outCount()).toBe(2);

    // Opening it again ticks what they're out of.
    const again = reply(await press(`rc-att:future:all`));
    expect(optionsOf(again).filter((o) => o.default).map((o) => o.value).sort()).toEqual([...picked].sort());

    const undo = await press(buttonId(updated(saved), CALLOUT_TEXT.undo));
    expect(said(updated(undo))).toContain(CALLOUT_TEXT.undone);
    expect(await outCount()).toBe(0);
  });

  it("unticking brings them back in; nothing ticked or unticked changes nothing", async () => {
    const listed = await nights();
    await press(`rc-att:out:${listed[1]!.id}`);
    const picker = reply(await press("rc-att:future:all"));
    const same = await run(fakeSelect(selectId(picker), [listed[1]!.id], base(LYRA)));
    expect(said(updated(same))).toContain(CALLOUT_TEXT.nothingChanged);
    const back = await run(fakeSelect(selectId(picker), [], base(LYRA)));
    expect(said(updated(back))).toMatch(/^✅ You're back in for/);
    expect(await outCount()).toBe(0);
  });

  it("an Undo after the list changed does nothing and says so", async () => {
    const listed = await nights();
    const picker = reply(await press("rc-att:future:all"));
    const saved = await run(fakeSelect(selectId(picker), [listed[1]!.id], base(LYRA)));
    await weeklyNight(directory, OFFICER, team.id, 5, 19, 0, ["BARROW"]); // a new Friday night joins the list
    const undo = await press(buttonId(updated(saved), CALLOUT_TEXT.undo));
    expect(said(updated(undo))).toContain(CALLOUT_TEXT.listChanged);
    expect(await outCount()).toBe(1);
  });

  it("says there's nothing to call out of with no nights, and points a stranger at the join post", async () => {
    expect(said(reply(await press("rc-att:future:all")))).toBe(CALLOUT_TEXT.noNights);
    expect(said(reply(await press("rc-att:future:all", STRANGER)))).toBe(CALLOUT_TEXT.notOnAnyTeam);
  });
});

describe("/character", () => {
  it("shows their character card, privately", async () => {
    const card = reply(await cmd("character"));
    const text = payloadText(card);
    expect(text).toContain(CHAR_TEXT.label("Ascend"));
    expect(text).toContain("Lyra Dawn");
    expect(text).toContain("**MS** Holy · Healer");
    expect(text).toContain(CHAR_TEXT.osNone);
    expect(buttonLabels(card).map((b) => b.label)).toEqual(expect.arrayContaining([CHAR_TEXT.changeSpecs, CHAR_TEXT.rename]));
  });

  it("changes the OS from its dropdown, never offering the MS, and Undo puts it back", async () => {
    const specs = await press(`rc-char:specs:${character.id}`);
    const view = updated(specs);
    const osMenu = flattenComponents(view).find((c) => (c.custom_id ?? c.data?.custom_id) === `rc-char:pick:${character.id}:off`);
    const osValues = (osMenu.options ?? []).map((o: { data?: { value: string }; value?: string }) => o.data?.value ?? o.value);
    expect(osValues[0]).toBe("none");
    expect(osValues).not.toContain("Holy");
    const saved = await run(fakeSelect(`rc-char:pick:${character.id}:off`, ["Shadow"], base(LYRA)));
    expect(payloadText(updated(saved))).toContain(CHAR_TEXT.saved);
    expect(optionsOf(updated(saved)).length).toBeGreaterThan(0);
    expect(await prisma.characterSpec.findFirst({ where: { characterId: character.id, slot: "OFF" } })).toMatchObject({ spec: "Shadow" });
    const undo = await press(buttonId(updated(saved), CHAR_TEXT.undo));
    expect(await prisma.characterSpec.findFirst({ where: { characterId: character.id, slot: "OFF" } })).toBeNull();
  });

  it("renames from the form, and a refused name offers Try again with what was typed", async () => {
    const renamed = await run(fakeModalSubmit(`rc-char:form:${character.id}`, { first: "lyria", last: "dawn" }, base(LYRA)));
    expect(payloadText(updated(renamed))).toContain(CHAR_TEXT.renamed("Lyria Dawn"));
    const bad = await run(fakeModalSubmit(`rc-char:form:${character.id}`, { first: "L", last: "Dawn" }, base(LYRA)));
    expect(said(reply(bad))).toBe(CHAR_TEXT.badName("first"));
    expect(buttonId(reply(bad), CHAR_TEXT.tryAgain)).toBe(`rc-char:again:${character.id}:L:Dawn`);
  });

  it("refuses someone else's character, and tells a stranger how to join", async () => {
    expect(said(reply(await press(`rc-char:specs:${character.id}`, STRANGER)))).toBe(CHAR_TEXT.notYours);
    expect(said(reply(await cmd("character", STRANGER)))).toBe(CHAR_TEXT.notJoined("Ascend", `<#${JOIN_CHANNEL}>`));
  });
});

describe("/help", () => {
  it("names the schedule channel, never pinging", async () => {
    const help = reply(await cmd("help"));
    const text = payloadText(help);
    expect(text).toContain(HELP_TEXT.title);
    expect(text).toContain(`Press **Call out** on the post in <#${SCHEDULE}>`);
    // No Lineups line until the bot posts lineups.
    expect(text).not.toMatch(/Lineups/);
    expect(text).toContain(HELP_TEXT.site);
    expect((help as { allowedMentions?: unknown }).allowedMentions).toEqual({ parse: [] });
  });

  it("/site and /help say the site is for officers until this server's guild lets raiders sign in", async () => {
    vi.stubEnv("SITE_URL", "https://example.test");
    setFeatures({ raidersOnSite: true });
    try {
      expect(payloadText(reply(await cmd("site")))).toContain(SITE_TEXT.officersOnly);
      expect(JSON.stringify(reply(await cmd("help")))).not.toContain('"url":"https://example.test/"');
      await prisma.guild.update({ where: { id: guild.id }, data: { raidersSignIn: true } });
      expect(payloadText(reply(await cmd("site")))).toContain(SITE_TEXT.what);
      expect(JSON.stringify(reply(await cmd("help")))).toContain('"url":"https://example.test/"');
      setFeatures({ raidersOnSite: false });
      expect(payloadText(reply(await cmd("site")))).toContain(SITE_TEXT.officersOnly);
    } finally {
      setFeatures();
      vi.unstubAllEnvs();
    }
  });

  it("links the site only while raiders can sign in there, and never Privacy (that's on the Ask to join post)", () => {
    const without = JSON.stringify(helpReply("#x", false, "https://example.test/"));
    expect(without).not.toContain('"url":"https://example.test/"');
    expect(without).not.toContain("privacy");
    const links = JSON.stringify(helpReply("#x", true, "https://example.test/"));
    expect(links).toContain('"url":"https://example.test/"');
    expect(links).not.toContain("privacy");
    setFeatures();
  });
});
