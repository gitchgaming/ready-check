// QA for E6.2 (/roster in Discord), written from the contract before the
// build. Goes in apps/bot/test/integration/. It seeds the realistic pool
// with /ghosts seed on staging (so Main Raid is 34 · 5 · 3), then drives
// /roster, its picker and its buttons through the router.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageFlags, MessageFlagsBitField } from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import { loadAppEmojis } from "@ready-check/core/emojis.js";
import { resetJoinAttempts } from "@ready-check/core/joins.js";
import type { Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { commandList } from "../../src/commands/index.js";
import { routeInteraction } from "../../src/interactions/router.js";
import { resetJoinPosts } from "../../src/lib/joinPosts.js";
import { markMembersCached, resetMembersCached } from "../../src/lib/memberDirectory.js";
import { fakeAutocomplete, fakeButton, fakeChatInput, fakeClient, fakeGuild, fakeMember, fakeRole, flattenComponents, payloadText, type FakeGuild } from "../../../../test/discord.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeRosterCharacter, makeTeamMember, resetForever } from "../../../../test/forever.js";

const STAGING = { GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "staging" };
const SERVER = "300000000000000001";
const SERVER2 = "300000000000000002";
const OFFICER = "310000000000000002";
const RAIDER = "310000000000000003";
const PENDING = "310000000000000004";
const OWNER = "310000000000000009";
const OFFICER2 = "310000000000000012";
const OFFICER_ROLE = fakeRole("Officers", "320000000000000001");
const OFFICER2_ROLE = fakeRole("Second officers", "320000000000000002");
const GONE = "That team isn't here any more.";
const NOT_OFFICER = "Rosters are for officers for now. Ask an officer.";

let server: FakeGuild;
let server2: FakeGuild;
let client: ReturnType<typeof fakeClient>;
let guild: Guild;
let guild2: Guild;
let officerPerson: Person;
let mainRaid: Team;
let altRaid: Team;
let nightShift: Team;
const commands = () => new Map(commandList(STAGING).map((c) => [c.data.name, c]));
const route = (i: unknown) => routeInteraction(i as never, client as never, commands());
const serverOf = (id: string) => (id === SERVER2 ? server2 : server);
const withMember = <T extends object>(i: T, userId: string, srv: FakeGuild) => Object.assign(i, { client, member: srv.members.cache.get(userId) ?? null });

async function run(userId: string, team?: string, srv = SERVER) {
  const i = withMember(fakeChatInput({ commandName: "roster", guild: serverOf(srv) as never, userId, options: team === undefined ? {} : { team } }), userId, serverOf(srv));
  await route(i);
  return i;
}
async function picker(userId: string, typed = "", srv = SERVER) {
  const i = withMember(fakeAutocomplete({ commandName: "roster", guild: serverOf(srv) as never, userId, options: { team: typed }, focused: "team" }), userId, serverOf(srv));
  await route(i);
  return i.responses.at(-1) ?? [];
}
async function press(customId: string, userId = OFFICER, srv = SERVER) {
  const i = withMember(fakeButton(customId, { userId, guild: serverOf(srv) as never }), userId, serverOf(srv));
  await route(i);
  return i.updates.at(-1) ?? i.replies.at(-1);
}

const text = (p: any) => payloadText(p ?? {}) || (p?.content ?? "");
const buttons = (p: any) => flattenComponents(p ?? {}).filter((c) => (c.custom_id ?? "").startsWith("rc-roster:"));
const button = (p: any, action: "prev" | "next" | "refresh") => {
  const all = buttons(p);
  if (action === "refresh") return all.find((b) => b.custom_id.startsWith("rc-roster:refresh:"));
  // Revised contract: each button has its own action (prev, next, refresh), so every id differs.
  return all.find((b) => b.custom_id.startsWith(`rc-roster:${action}:`));
};
const pageOf = (id: string) => Number(id.split(":").at(-1));
const isEphemeral = (p: any) => new MessageFlagsBitField(p.flags ?? 0).has(MessageFlags.Ephemeral);

/** Every page of a team's roster, from the command's reply through Next until it's disabled. */
async function allPages(teamId: string) {
  const first = (await run(OFFICER, teamId)).replies[0];
  const pages = [first];
  for (let p = first; button(p, "next") && !button(p, "next").disabled && pages.length < 20; ) {
    p = await press(button(p, "next").custom_id);
    pages.push(p);
  }
  return pages;
}

beforeEach(async () => {
  for (const [k, v] of Object.entries(STAGING)) vi.stubEnv(k, v);
  await resetForever();
  resetJoinAttempts();
  resetJoinPosts();
  resetMembersCached();
  const owner = await makePerson({ discordId: OWNER, displayName: "Owner" });
  officerPerson = await makePerson({ discordId: OFFICER, displayName: "Kael" });
  const raider = await makePerson({ discordId: RAIDER, displayName: "Rae" });
  const pending = await makePerson({ discordId: PENDING, displayName: "Pip" });
  const officer2 = await makePerson({ discordId: OFFICER2, displayName: "Sam" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend" });
  guild2 = await makeGuild({ serverId: SERVER2, name: "Second" });
  await makeGuildRole(guild, owner, { roleId: OFFICER_ROLE.id, level: "OFFICER" });
  await makeGuildRole(guild2, owner, { roleId: OFFICER2_ROLE.id, level: "OFFICER" });
  await makeGuildMember(guild, officerPerson);
  await makeGuildMember(guild, raider);
  await makeGuildMember(guild, pending, { status: "PENDING" });
  await makeGuildMember(guild2, officer2);
  server = fakeGuild({
    id: SERVER,
    ownerId: OWNER,
    roles: [OFFICER_ROLE],
    members: [
      fakeMember({ id: OFFICER, name: "Kael", roles: [OFFICER_ROLE] }),
      fakeMember({ id: RAIDER, name: "Rae" }),
      fakeMember({ id: PENDING, name: "Pip" }),
      fakeMember({ id: OWNER, name: "Owner" }),
      fakeMember({ id: OFFICER2, name: "Sam" }),
    ],
  });
  server2 = fakeGuild({ id: SERVER2, ownerId: OWNER, roles: [OFFICER2_ROLE], members: [fakeMember({ id: OFFICER2, name: "Sam", roles: [OFFICER2_ROLE] })] });
  // Every class icon, as on Discord: their codes count towards each page's length (revised contract).
  client = fakeClient({ guilds: [server as never, server2 as never], emojis: ["druid", "hunter", "mage", "paladin", "priest", "rogue", "shaman", "warlock", "warrior"].map((c) => `${c}_0123abcd`) });
  await loadAppEmojis(client as never);
  markMembersCached(SERVER);
  markMembersCached(SERVER2);
  // The realistic pool, as on staging.
  await route(withMember(fakeChatInput({ commandName: "ghosts", subcommand: "seed", guild: server as never, userId: OFFICER }), OFFICER, server));
  mainRaid = await prisma.team.findFirstOrThrow({ where: { guildId: guild.id, name: "Main Raid" } });
  altRaid = await prisma.team.findFirstOrThrow({ where: { guildId: guild.id, name: "Alt Raid" } });
  nightShift = await makeForeverTeam(guild2, { name: "Night Shift" });
});
afterEach(() => vi.unstubAllEnvs());

describe("the command is registered for servers only", () => {
  it("is offered everywhere but in DMs", () => {
    const roster = commandList({}).find((c) => c.data.name === "roster");
    expect(roster).toBeDefined();
    const json = roster!.data.toJSON() as { dm_permission?: boolean; contexts?: number[] };
    expect(json.dm_permission === false || (json.contexts !== undefined && !json.contexts.includes(1) && !json.contexts.includes(2))).toBe(true);
  });
});

describe("picker", () => {
  // Revised contract: the site's team order, the order they were made.
  it("lists this server's teams for an officer, in the order they were made, with counts, valued by id", async () => {
    const choices = await picker(OFFICER);
    expect(choices).toEqual([
      // Feature 3 (adjusted): the team's own Raiders and Trials.
      { name: "Main Raid (39)", value: mainRaid.id },
      { name: "Alt Raid (9)", value: altRaid.id },
    ]);
  });

  it("filters by what's typed, ignoring capitals", async () => {
    expect((await picker(OFFICER, "aLt")).map((c) => c.value)).toEqual([altRaid.id]);
  });

  it.each([["a raider", RAIDER], ["a pending person", PENDING], ["the owner who's no officer", OWNER], ["an officer of another server's guild", OFFICER2]])(
    "gives %s an empty list",
    async (_who, userId) => {
      expect(await picker(userId)).toEqual([]);
    },
  );

  it("never offers another server's teams", async () => {
    expect((await picker(OFFICER2, "", SERVER2)).map((c) => c.value)).toEqual([nightShift.id]);
  });

  it("is capped at 25", async () => {
    for (let n = 0; n < 30; n++) await makeForeverTeam(guild, { name: `Team ${String(n).padStart(2, "0")}` });
    const choices = await picker(OFFICER);
    expect(choices).toHaveLength(25);
    expect(choices.slice(0, 3).map((c) => c.name)).toEqual(["Main Raid (39)", "Alt Raid (9)", "Team 00 (0)"]);
  });

  it("adds the guild's name when the server has more than one guild", async () => {
    const other = await makeGuild({ serverId: SERVER, name: "Bravo" });
    await makeGuildRole(other, officerPerson, { roleId: OFFICER_ROLE.id, level: "OFFICER", id: undefined } as never);
    await makeGuildMember(other, officerPerson);
    await makeForeverTeam(other, { name: "Bench" });
    const names = (await picker(OFFICER)).map((c) => c.name);
    expect(names).toContain("Main Raid (39) · Ascend");
    expect(names).toContain("Bench (0) · Bravo");
  });

  it("is empty while the cache is cold", async () => {
    resetMembersCached();
    expect(await picker(OFFICER)).toEqual([]);
  });
});

describe("the command", () => {
  it("replies privately, with no mentions, as one V2 message", async () => {
    const reply = (await run(OFFICER, altRaid.id)).replies[0];
    expect(isEphemeral(reply)).toBe(true);
    expect(new MessageFlagsBitField(reply.flags ?? 0).has(MessageFlags.IsComponentsV2)).toBe(true);
    expect(reply.allowedMentions).toEqual({ parse: [] });
  });

  it("shows Main Raid's title, summary, roles and groups in order across its pages", async () => {
    const pages = await allPages(mainRaid.id);
    const first = text(pages[0]);
    expect(first).toMatch(/\*\*Main Raid\*\* · Ascend/);
    expect(first).toContain("34 Raiders · 5 Trials · 6 guild Freelancers");
    expect(first).toMatch(/\d+ Tanks? · \d+ Healers? · \d+ Damage/);
    const all = pages.map(text).join("\n");
    const at = (s: string) => all.indexOf(s);
    expect(at("Raiders (34)")).toBeGreaterThan(-1);
    expect(at("Raiders (34)")).toBeLessThan(at("Trials (5)"));
    expect(at("Trials (5)")).toBeLessThan(at("Freelancers (6)"));
  });

  it("the roles line adds up to the team's headcount, counted from each main", async () => {
    const first = text((await run(OFFICER, mainRaid.id)).replies[0]);
    const [, t, h, d] = /(\d+) Tanks? · (\d+) Healers? · (\d+) Damage/.exec(first)!;
    // Feature 3 (adjusted): the team's own places; the guild's Freelancers aren't counted.
    expect(Number(t) + Number(h) + Number(d)).toBe(39);
  });

  it("puts review-due Trials first, and marks them", async () => {
    const all = (await allPages(mainRaid.id)).map(text).join("\n");
    const trials = all.split("\n").filter((l) => l.includes("Trial, week"));
    expect(trials).toHaveLength(5);
    const due = trials.map((l) => l.includes("Review due"));
    expect(due.some(Boolean)).toBe(true);
    expect(due).toEqual([...due].sort((a, b) => Number(b) - Number(a)));
  });

  it("draws alts under their person, with the alt's class", async () => {
    const all = (await allPages(mainRaid.id)).map(text).join("\n");
    expect(all).toMatch(/^↳ \S+ \S+ · [A-Z][a-z]+( [A-Z][a-z]+)?, alt of \S+/m);
  });

  it("ends with a Discord timestamp and the three buttons", async () => {
    const reply = (await run(OFFICER, altRaid.id)).replies[0];
    expect(text(reply)).toMatch(/Drawn <t:\d+:R>/);
    expect(button(reply, "refresh")).toBeDefined();
    expect(buttons(reply).filter((b) => /^rc-roster:(prev|next):/.test(b.custom_id))).toHaveLength(2);
  });

  it("escapes markdown in names", async () => {
    const p = await makePerson({ discordId: "310000000000000020", displayName: "x" });
    await makeGuildMember(guild, p);
    const tm = await makeTeamMember(altRaid, p, officerPerson);
    await makeRosterCharacter(tm, await makeCharacter(p, { firstName: "Under", lastName: "Score" }));
    // Names can't hold markdown (NAME_LETTERS), so check the guild name, which can.
    await prisma.guild.update({ where: { id: guild.id }, data: { name: "A*s*cend_x_" } });
    expect(text((await run(OFFICER, altRaid.id)).replies[0])).toContain("A\\*s\\*cend\\_x\\_");
  });

  describe("without a team", () => {
    // Revised contract: with several, the first opens, with a team dropdown.
    it("opens the first when there are several, with a team dropdown", async () => {
      const reply = (await run(OFFICER)).replies[0];
      expect(text(reply)).toContain("**Main Raid**");
      expect(flattenComponents(reply).some((c) => c.custom_id === `rc-roster:team:${mainRaid.id}:0`)).toBe(true);
    });
    it("says so when there are none", async () => {
      await prisma.team.delete({ where: { id: nightShift.id } });
      expect(text((await run(OFFICER2, undefined, SERVER2)).replies[0])).toContain("No teams here yet.");
    });
    it("opens the only one", async () => {
      expect(text((await run(OFFICER2, undefined, SERVER2)).replies[0])).toContain("**Night Shift**");
    });
  });

  describe("refusals, all private", () => {
    it.each([["a raider", RAIDER], ["a pending person", PENDING], ["the owner", OWNER]])("%s gets the officers-only line", async (_w, userId) => {
      const reply = (await run(userId, mainRaid.id)).replies[0];
      expect(text(reply)).toContain(NOT_OFFICER);
      expect(isEphemeral(reply)).toBe(true);
    });
    it("a team from another server is gone, even for its own officer", async () => {
      expect(text((await run(OFFICER, nightShift.id)).replies[0])).toContain(GONE);
      expect(text((await run(OFFICER2, nightShift.id)).replies[0])).toContain(GONE);
    });
    it.each(["nope", "00000000-0000-4000-8000-00000000abcd", "'; drop"])("%s isn't a team", async (id) => {
      expect(text((await run(OFFICER, id)).replies[0])).toContain(GONE);
    });
    it("a removed team is gone", async () => {
      await prisma.team.update({ where: { id: altRaid.id }, data: { removedAt: new Date() } });
      expect(text((await run(OFFICER, altRaid.id)).replies[0])).toContain(GONE);
    });
    it("a cold cache says it's starting", async () => {
      resetMembersCached();
      expect(text((await run(OFFICER, mainRaid.id)).replies[0])).toContain("Ready Check is starting up. Try again in a minute.");
    });
  });
});

describe("paging", () => {
  it("Main Raid with every alt is more than one page, each within Discord's limits", async () => {
    const pages = await allPages(mainRaid.id);
    expect(pages.length).toBeGreaterThan(1);
    pages.forEach((p, n) => {
      expect(text(p).length, `page ${n + 1}`).toBeLessThanOrEqual(3500);
      expect(flattenComponents(p).length, `page ${n + 1}`).toBeLessThanOrEqual(40);
      expect(text(p)).toContain(`Page ${n + 1} of ${pages.length}`);
    });
  });

  it("never starts a page, or a group, with an alt line", async () => {
    for (const p of await allPages(mainRaid.id)) {
      const lines: string[] = text(p).split("\n").filter((l: string) => l.trim() !== "");
      lines.forEach((l, i) => {
        if (!l.startsWith("↳")) return;
        const prev = lines[i - 1] ?? "";
        expect(prev, l).not.toMatch(/\((\d+|continued)\)|\*\*Main Raid\*\*|Raiders · |Tanks? · /);
      });
    }
  });

  it("repeats a continued group's heading", async () => {
    // Where the seed's pages break depends on its data, so: every later page's
    // body opens with a group heading, a new one or "(continued)". The
    // continued form itself is checked on a long team in rosterView.test.ts.
    const pages = await allPages(mainRaid.id);
    expect(pages.length).toBeGreaterThan(1);
    for (const p of pages.slice(1)) expect(text(p).split("\n\n")[1]).toMatch(/^\*\*(Raiders|Trials|Freelancers) \((\d+|continued)\)\*\*/);
  });

  it("every person on the team shows exactly once across the pages", async () => {
    const all = (await allPages(mainRaid.id)).map(text).join("\n");
    const mains = await prisma.rosterCharacter.findMany({ where: { teamId: mainRaid.id, endedAt: null, isMain: true }, include: { character: true } });
    for (const m of mains) {
      const name = `**${m.character.firstName} ${m.character.lastName}**`;
      expect(all.split(name).length - 1, name).toBe(1);
    }
  });

  it("Previous and Next carry the page, and are disabled at the ends", async () => {
    const pages = await allPages(mainRaid.id);
    const first = pages[0];
    const last = pages.at(-1);
    expect(button(first, "prev").disabled).toBe(true);
    expect(button(first, "next").disabled).toBeFalsy();
    expect(button(last, "next").disabled).toBe(true);
    expect(button(last, "prev").disabled).toBeFalsy();
    for (const p of pages) {
      // Revised contract: every button carries the page shown; its action says where to go.
      const here = pageOf(button(p, "refresh").custom_id);
      expect(button(p, "refresh").custom_id).toBe(`rc-roster:refresh:${mainRaid.id}:${here}`);
      expect(button(p, "next").custom_id).toBe(`rc-roster:next:${mainRaid.id}:${here}`);
      expect(button(p, "prev").custom_id).toBe(`rc-roster:prev:${mainRaid.id}:${here}`);
    }
  });

  it("a one-page team says no page number, with both page buttons disabled", async () => {
    const reply = (await run(OFFICER, altRaid.id)).replies[0];
    expect(text(reply)).not.toMatch(/Page \d+ of/);
    expect(button(reply, "prev").disabled).toBe(true);
    expect(button(reply, "next").disabled).toBe(true);
  });
});

describe("presses rerun core as the presser", () => {
  const refreshOf = async (teamId: string) => button((await run(OFFICER, teamId)).replies[0], "refresh").custom_id as string;

  it("Refresh shows a place added since, and updates in place", async () => {
    const id = await refreshOf(altRaid.id);
    const p = await makePerson({ discordId: "310000000000000021", displayName: "New" });
    await makeGuildMember(guild, p);
    const tm = await makeTeamMember(altRaid, p, officerPerson);
    await makeRosterCharacter(tm, await makeCharacter(p, { firstName: "Qorvexa", lastName: "Lindmere" }));
    const i = withMember(fakeButton(id, { userId: OFFICER, guild: server as never }), OFFICER, server);
    await route(i);
    expect(i.updates).toHaveLength(1);
    expect(text(i.updates[0])).toContain("**Qorvexa Lindmere**");
    expect(text(i.updates[0])).toContain("9 Raiders");
  });

  it("a press after the team is removed says it's gone, with no buttons", async () => {
    const id = await refreshOf(altRaid.id);
    await prisma.team.update({ where: { id: altRaid.id }, data: { removedAt: new Date() } });
    const after = await press(id);
    expect(text(after)).toContain(GONE);
    expect(buttons(after)).toEqual([]);
  });

  it("a press by someone who lost the officer role is refused, in place", async () => {
    const id = await refreshOf(mainRaid.id);
    server.members.cache.get(OFFICER)!.roles.cache.delete(OFFICER_ROLE.id);
    const after = await press(id);
    expect(text(after)).toContain(NOT_OFFICER);
    expect(text(after)).not.toContain("Raiders (");
  });

  it("a forged press by a raider shows them nothing", async () => {
    const after = await press(`rc-roster:refresh:${mainRaid.id}:1`, RAIDER);
    expect(text(after)).toContain(NOT_OFFICER);
    expect(text(after)).not.toMatch(/\*\*\S+ \S+\*\*/);
  });

  it("a forged page past the end is clamped to the last page", async () => {
    const pages = await allPages(mainRaid.id);
    const after = await press(`rc-roster:next:${mainRaid.id}:99`);
    expect(text(after)).toContain(`Page ${pages.length} of ${pages.length}`);
    expect(button(after, "next").disabled).toBe(true);
  });

  it.each(["-1", "abc", "1e9"])("a forged page %s never throws, and lands on a real page", async (page) => {
    const after = await press(`rc-roster:next:${mainRaid.id}:${page}`);
    expect(text(after)).toMatch(/Page \d+ of \d+/);
  });

  it("a button naming another server's team is gone", async () => {
    expect(text(await press(`rc-roster:refresh:${nightShift.id}:1`))).toContain(GONE);
  });

  it("rc-roster: presses never get the retired-view reply", async () => {
    const after = await press(await refreshOf(altRaid.id));
    expect(text(after)).not.toMatch(/retired|no longer/i);
  });
});
