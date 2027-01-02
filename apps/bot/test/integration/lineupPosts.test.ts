import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageFlags, PermissionFlagsBits } from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import type { Guild, Person, RaidNight, Team, TeamMember } from "@ready-check/core/generated/prisma/client.js";
import { LOCK_HOLD_MS, lineupSheet, saveLineup, undoLock, type SheetSpot } from "@ready-check/core/lineups.js";
import { setAttendance } from "@ready-check/core/callOuts.js";
import { lineupChanges, lineupDiscord, postLineupNow, prepareLineupPosts } from "@ready-check/core/lineupPosts.js";
import { markMembersCached, memberDirectory, resetMembersCached } from "../../src/lib/memberDirectory.js";
import { resetSchedulePosts } from "../../src/lib/schedulePosts.js";
import { resetDiscordPosts } from "../../src/lib/discordPosts.js";
import { loadAppEmojis } from "@ready-check/core/emojis.js";
import { FIELD_MAX, drawLineupPost, lineupPostsIdle, resetLineupPosts, startLineupPosts, sweepLineupPosts } from "../../src/lib/lineupPosts.js";
import { cancelNightAs, postSchedule, weeklyNight } from "../raidSetup.js";
import { fakeChannel, fakeClient, fakeGuild, fakeMember, fakeRole, type FakeChannel, type FakeMessage } from "../../../../test/discord.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeRosterCharacter, makeSpec, makeTeamMember, resetForever } from "../../../../test/forever.js";

// The Discord lineup posts: one per raid of a published night, below the
// team's schedule post, from 24 hours before the night until an hour after.

const SERVER = "300000000000000001";
const OFFICER = "310000000000000002";
const OWNER = "310000000000000009";
const OFFICER_ROLE = fakeRole("Officers", "320000000000000001");
const NOW = new Date("2027-01-04T15:00:00Z"); // Monday 9:00 AM Central
// Wednesday 7:00 PM Central, the night these tests publish.
const WED = new Date("2027-01-07T01:00:00Z");
const NAMES = ["Aldo", "Brumm", "Cedra", "Dorn", "Elia", "Fenn", "Garo", "Hilda", "Ivo", "Jessa", "Kessa", "Lorn"];

let client: ReturnType<typeof fakeClient>;
let guild: Guild;
let team: Team;
let officer: Person;
let here: FakeChannel;
let raiders: { person: Person; place: TeamMember; memberId: string }[];
let wed: RaidNight;
let stop: (() => void) | undefined;
const as = (person: Person): Actor => ({ kind: "person", person });
const directory = () => memberDirectory(client as never);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  resetMembersCached();
  resetSchedulePosts();
  resetDiscordPosts();
  resetLineupPosts();
  const owner = await makePerson({ discordId: OWNER, displayName: "Owner" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago" });
  await makeGuildRole(guild, owner, { roleId: OFFICER_ROLE.id, level: "OFFICER" });
  officer = await makePerson({ discordId: OFFICER, displayName: "Kael" });
  await makeGuildMember(guild, officer);
  team = await makeForeverTeam(guild);
  const members = [fakeMember({ id: OFFICER, name: "Kael", roles: [OFFICER_ROLE] }), fakeMember({ id: OWNER, name: "Owner" })];
  raiders = [];
  for (const [i, name] of NAMES.entries()) {
    const discordId = `91000000000000${String(i).padStart(4, "0")}`;
    const person = await makePerson({ discordId, displayName: name });
    const member = await makeGuildMember(guild, person);
    const place = await makeTeamMember(team, person, person, { addedAt: new Date("2026-12-01T00:00:00Z") });
    const healer = i % 3 === 1;
    const character = await makeCharacter(person, { firstName: name, lastName: "Vale", class: healer ? "PRIEST" : "WARRIOR" }, healer ? { spec: "Holy", role: "HEALER" } : { spec: "Arms", role: "DAMAGE" });
    if (i === 0) await makeSpec(character, { spec: "Protection", role: "TANK" });
    await makeRosterCharacter(place, character);
    members.push(fakeMember({ id: discordId, name }));
    raiders.push({ person, place, memberId: member.id });
  }
  here = fakeChannel("400000000000000001", { guildId: SERVER });
  client = fakeClient({ guilds: [fakeGuild({ id: SERVER, ownerId: OWNER, roles: [OFFICER_ROLE], members }) as never], channels: [here] });
  markMembersCached(SERVER);
  await weeklyNight(client, OFFICER, team.id, 3, 19, 0, ["HYJAL", "HYJAL", "BARROW"]);
  wed = await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id, startsAt: WED } });
  await postSchedule(client, OFFICER, team.id, here.id);
});
afterEach(() => {
  stop?.();
  stop = undefined;
  resetLineupPosts();
  vi.useRealTimers();
});

const sheet = () => lineupSheet(directory(), as(officer), { raidNightId: wed.id });
const raids = async () => (await sheet()).raids;
const spot = (raidId: string, i: number, group = 1, slot = i + 1, spec: "MAIN" | "OFF" = "MAIN"): SheetSpot => ({ raidId, group, slot, key: raiders[i]!.memberId, spec });
async function save(spots: SheetSpot[], publish = true, order?: string[], final = true) {
  const s = await sheet();
  const all = s.raids.map((r) => r.id);
  // Publishes every raid (allowing changes first, so a final raid can change), then marks them final.
  const saved = await saveLineup(directory(), as(officer), {
    raidNightId: wed.id,
    version: s.version,
    order: order ?? s.cards.flatMap((c) => c.raidIds),
    spots,
    ...(publish ? { publishRaids: all } : {}),
    finalOff: s.final,
  });
  // Every raid final, as an officer would mark them, unless a test says not.
  if (publish && final) await setFinal(all);
  return saved;
}
const setFinal = (raidIds: string[]) => prisma.nightLineup.update({ where: { raidNightId: wed.id }, data: { finalRaidIds: raidIds } });
const sweep = async () => {
  await sweepLineupPosts(client as never);
  await lineupPostsIdle();
};
/** The lineup posts in the channel now: every message after the schedule post not deleted, with its latest payload. */
const posts = () => here.sent.slice(1).filter((m) => !m.deleted);
const embedOf = (m: FakeMessage) => (m.payloads.at(-1) as { embeds: { toJSON(): Record<string, any> }[] }).embeds[0]!.toJSON();
const titles = () => posts().map((m) => embedOf(m).title);
const at = (iso: string) => vi.setSystemTime(new Date(iso));

/** Publishes next week's first raid with these raiders in group 1, locked in; its night and raid. */
async function publishNext(who: number[]) {
  const night = await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id, startsAt: { gt: WED } }, orderBy: { startsAt: "asc" } });
  const s = await lineupSheet(directory(), as(officer), { raidNightId: night.id });
  const raidId = s.raids[0]!.id;
  await saveLineup(directory(), as(officer), {
    raidNightId: night.id,
    version: s.version,
    order: s.cards.flatMap((c) => c.raidIds),
    spots: who.map((i, n) => ({ raidId, group: 1, slot: n + 1, key: raiders[i]!.memberId, spec: "MAIN" as const })),
    publishRaids: [raidId],
    finalOff: s.final,
  });
  return { night, raidId };
}

/** Hyjal 1: Aldo and Brumm and Cedra; Hyjal 2: Dorn; Barrow: Elia. */
async function someSpots() {
  const [h1, h2, b] = await raids();
  return [spot(h1!.id, 0), spot(h1!.id, 1), spot(h1!.id, 2), spot(h2!.id, 3, 1, 1), spot(b!.id, 4, 1, 1)];
}

describe("when posts go up", () => {
  it("posts nothing for a draft, or before the 24 hours", async () => {
    at("2027-01-06T02:00:00Z"); // Tuesday 8 PM: 23 hours before
    await save(await someSpots(), false);
    await sweep();
    expect(posts()).toHaveLength(0);
    at("2027-01-05T00:00:00Z");
    await save((await sheet()).spots, true);
    await sweep();
    expect(posts()).toHaveLength(0);
  });

  it("posts each raid below the schedule post, in the night's order, once 24 hours are left", async () => {
    await save(await someSpots());
    await sweep();
    expect(posts()).toHaveLength(0);
    at("2027-01-06T01:00:00Z");
    await sweep();
    expect(titles()).toEqual(["Hyjal Summit 1 (20)", "Hyjal Summit 2 (20)", "Barrow Deeps (10)"]);
    for (const m of posts()) expect(BigInt(m.id)).toBeGreaterThan(BigInt(here.sent[0]!.id));
    // A second sweep changes nothing.
    await sweep();
    expect(posts().every((m) => m.payloads.length === 1)).toBe(true);
  });

  it("draws the raid's size colour, counts, groups by role and no pings", async () => {
    at("2027-01-06T12:00:00Z");
    const [h1] = await raids();
    // Aldo on his OS (tank), Brumm heals, Cedra damage, all in group 1; Dorn in group 2.
    await save([spot(h1!.id, 2, 1, 1), spot(h1!.id, 1, 1, 2), spot(h1!.id, 0, 1, 3, "OFF"), spot(h1!.id, 3, 2, 1)]);
    await sweep();
    const [post] = posts();
    const e = embedOf(post!);
    expect(e).toMatchObject({ color: 0x0e7490, author: { name: "MAIN RAID · LINEUP" }, title: "Hyjal Summit 1 (20)", footer: { text: "Published" } });
    expect(e.description).toContain(`<t:${WED.getTime() / 1000}:F>`);
    expect(e.description).toContain("**4/20** · Tanks 1 · Healers 1 · Damage 2");
    expect(e.fields).toEqual([
      { name: "Group 1", value: "Aldo 🛡️ OS\nBrumm ➕\nCedra", inline: true },
      { name: "Group 2", value: "Dorn", inline: true },
      expect.objectContaining({ name: "Bench for Hyjal" }),
    ]);
    expect((post!.payloads[0] as { allowedMentions: unknown }).allowedMentions).toEqual({ parse: [] });
  });

  it("puts one bench on the last post of an instance's raids, with who's in and unplaced", async () => {
    at("2027-01-06T12:00:00Z");
    await save(await someSpots());
    await sweep();
    const [h1, h2, b] = posts().map(embedOf);
    expect(h1!.fields.some((f: { name: string }) => f.name.startsWith("Bench"))).toBe(false);
    const bench = h2!.fields.find((f: { name: string }) => f.name === "Bench for Hyjal")!;
    // Tanks, then healers, then damage, A to Z: everyone in and on neither Hyjal.
    expect(bench.value.split("\n")).toEqual(["Elia ➕", "Hilda ➕", "Kessa ➕", "Fenn", "Garo", "Ivo", "Jessa", "Lorn"]);
    expect(b!.fields.find((f: { name: string }) => f.name === "Bench for Barrow")!.value).not.toContain("Elia");
  });
});

describe("subs (owner, 2027-01-01)", () => {
  it("lists a raid's subs on one line under its groups, out of its counts and its card's bench", async () => {
    at("2027-01-06T12:00:00Z");
    const [h1, h2, b] = await raids();
    // Aldo placed in Hyjal 1, Fenn and Garo its subs; Dorn in Hyjal 2; Elia in Barrow.
    await save([spot(h1!.id, 0, 1, 1), spot(h1!.id, 5, 0, 1), spot(h1!.id, 6, 0, 2), spot(h2!.id, 3, 1, 1), spot(b!.id, 4, 1, 1)]);
    await sweep();
    const [one, two] = posts().map(embedOf);
    expect(one!.description).toContain("**1/20**");
    expect(one!.fields).toEqual([
      { name: "Group 1", value: "Aldo", inline: true },
      { name: "Subs", value: "Fenn · Garo" },
    ]);
    const bench = two!.fields.find((f: { name: string }) => f.name === "Bench for Hyjal")!;
    expect(bench.value).not.toMatch(/Fenn|Garo/);
  });

  it("says nothing in the Changed line when only the subs change", async () => {
    at("2027-01-06T12:00:00Z");
    const [h1, h2, b] = await raids();
    await save([spot(h1!.id, 0, 1, 1), spot(h2!.id, 3, 1, 1), spot(b!.id, 4, 1, 1)]);
    await sweep();
    await save([spot(h1!.id, 0, 1, 1), spot(h1!.id, 5, 0, 1), spot(h2!.id, 3, 1, 1), spot(b!.id, 4, 1, 1)]);
    await sweep();
    const one = embedOf(posts()[0]!);
    expect(one.description).not.toContain("Changed");
    expect(one.fields.at(-1)).toEqual({ name: "Subs", value: "Fenn" });
  });
});

describe("ten subs at their longest", () => {
  // Every icon as long as Discord writes it: <:name_hash8:19-digit id>.
  const longEmojis = (names: string[]) => loadAppEmojis({ application: { emojis: { fetch: async () => new Map(names.map((n, i) => [String(i), { name: `${n}_0123abcd`, toString: () => `<:${n}_0123abcd:${"1".repeat(19)}>` }])) } } } as never);
  afterEach(() => longEmojis([]));

  it("fits one field, dropping names from the end with and N more, never cutting an icon", async () => {
    await longEmojis(["priest", "mark_healer", "mark_tank"]);
    const base = { teamName: "Main Raid", night: { id: "n", startsAt: WED, endsAt: WED, kind: "MANDATORY" as const }, publishedAt: WED, publishedBy: null, raidersSignIn: false };
    // Healers who share a first name, so each shows in full.
    const subs = Array.from({ length: 10 }, (_, i) => ({ name: `Abcdefghijkl ${"Mnopqrstuvw".slice(0, 11)}${"abcdefghij"[i]}`, wowClass: "PRIEST" as const, role: "HEALER" as const }));
    const raid = { rowId: "r", nightId: "n", raidId: "x", channelId: "c", messageId: null, drawn: null, name: "Hyjal Summit", label: "Hyjal Summit (20)", size: 20, groups: 4, spots: [], subs, bench: null, changes: [], published: null, postedBefore: false };
    const field = drawLineupPost(base, raid).embeds[0]!.toJSON().fields!.find((f) => f.name === "Subs")!;
    expect(field.value.length).toBeLessThanOrEqual(FIELD_MAX);
    expect(field.value).toMatch(/ · and \d more$/);
    expect(field.value.match(/<:priest_0123abcd:1{19}> Abcdefghijkl Mnopqrstuvw. <:mark_healer_0123abcd:1{19}>/g)!.length).toBe(10 - Number(field.value.match(/and (\d) more$/)![1]));
  });
});

describe("publishing again", () => {
  it("edits posts in place, with a Changed line", async () => {
    at("2027-01-06T12:00:00Z");
    const [h1, h2, b] = await raids();
    await save([spot(h1!.id, 0, 1, 1), spot(h1!.id, 1, 1, 2), spot(h2!.id, 3, 1, 1), spot(b!.id, 4, 1, 1)]);
    await sweep();
    const before = posts().map((m) => m.id);
    // Fenn takes Aldo's spot, Brumm moves to group 2.
    await save([spot(h1!.id, 5, 1, 1), spot(h1!.id, 1, 2, 1), spot(h2!.id, 3, 1, 1), spot(b!.id, 4, 1, 1)]);
    await sweep();
    expect(posts().map((m) => m.id)).toEqual(before);
    const first = embedOf(posts()[0]!);
    expect(first.description).toContain("**Changed:** Fenn in for Aldo (group 1) · Brumm to group 2");
    // A raid the publish didn't change isn't edited.
    expect(posts()[2]!.payloads).toHaveLength(1);
  });

  it("holds a posted raid's new lock-in off its post for a minute, so an Undo edits nothing (Security review 7)", async () => {
    at("2027-01-06T12:00:00Z");
    const [h1, h2, b] = await raids();
    const mine = [spot(h1!.id, 0, 1, 1), spot(h1!.id, 1, 1, 2), spot(h2!.id, 3, 1, 1), spot(b!.id, 4, 1, 1)];
    await save(mine);
    await sweep();
    const sent = posts()[0]!;
    const drawn = sent.payloads.length;
    // Unlocked, then locked in again with Fenn for Aldo: the post waits.
    const relock = async () => {
      const s = await sheet();
      const open = await saveLineup(directory(), as(officer), { raidNightId: wed.id, version: s.version, order: s.cards.flatMap((c) => c.raidIds), spots: s.spots, finalOff: [h1!.id] });
      const next = [spot(h1!.id, 5, 1, 1), ...mine.slice(1)];
      return saveLineup(directory(), as(officer), { raidNightId: wed.id, version: open.version, order: s.cards.flatMap((c) => c.raidIds), spots: next, finalOn: [h1!.id] });
    };
    const locked = await relock();
    await sweep();
    expect(sent.payloads).toHaveLength(drawn);
    // Undone inside the minute: nothing changes in Discord, then or after.
    await undoLock(directory(), as(officer), { raidNightId: wed.id, raidId: h1!.id, version: locked.version });
    await sweep();
    vi.setSystemTime(new Date(Date.now() + LOCK_HOLD_MS + 1000));
    await sweep();
    expect(embedOf(posts()[0]!).description ?? "").not.toContain("Changed");
    expect(posts()[0]!.id).toBe(sent.id);
    // Not undone: the change follows once the minute is up.
    await relock();
    await sweep();
    expect(embedOf(posts()[0]!).description ?? "").not.toContain("Fenn in for Aldo");
    vi.setSystemTime(new Date(Date.now() + LOCK_HOLD_MS + 1000));
    await sweep();
    expect(embedOf(posts()[0]!).description).toContain("**Changed:** Fenn in for Aldo");
  });

  it("says and N more past three changes", () => {
    const base = { teamName: "Main Raid", night: { id: "n", startsAt: WED, endsAt: WED, kind: "MANDATORY" as const }, publishedAt: WED, publishedBy: "Kael", raidersSignIn: true };
    const raid = {
      rowId: "r",
      nightId: "n",
      postedBefore: false,
      raidId: "x",
      channelId: "c",
      messageId: null,
      drawn: null,
      name: "Onyxia's Lair",
      label: "Onyxia's Lair (40)",
      size: 40,
      groups: 8,
      spots: [{ group: 1, slot: 1, person: null }],
      subs: [],
      bench: null,
      published: null,
      changes: ["A", "B", "C", "D", "E"].map((n) => ({ kind: "out" as const, name: `${n}ra Vale` })),
    };
    const e = drawLineupPost(base, raid, "https://rc.example/").embeds[0]!.toJSON();
    expect(e.description).toContain("**Changed:** Ara out · Bra out · Cra out · and 2 more");
    expect(e).toMatchObject({ color: 0xa16207, footer: { text: "Published by Kael" }, fields: [{ name: "Group 1", value: "*Open*" }] });
    const link = drawLineupPost(base, raid, "https://rc.example/").components[0]!.toJSON().components[0] as { url: string; label: string };
    expect(link).toMatchObject({ label: "Full lineup", url: "https://rc.example/lineup?night=n&raid=x" });
    // No link while raiders can't sign in, or with no site.
    expect(drawLineupPost({ ...base, raidersSignIn: false }, raid, "https://rc.example/").components).toEqual([]);
    expect(drawLineupPost(base, raid, undefined).components).toEqual([]);
  });

  it("escapes a raid's title", () => {
    const base = { teamName: "Main Raid", night: { id: "n", startsAt: WED, endsAt: WED, kind: "MANDATORY" as const }, publishedAt: WED, publishedBy: null, raidersSignIn: false };
    const raid = { rowId: "r", nightId: "n", raidId: "x", channelId: "c", messageId: null, drawn: null, name: "[Free](https://x.example)", label: "[Free](https://x.example) (10)", size: 10, groups: 2, spots: [], subs: [], bench: null, changes: [], published: null, postedBefore: false };
    expect(drawLineupPost(base, raid).embeds[0]!.toJSON().title).toBe("\\[Free\\](https://x.example) (10)");
  });

  it("posts again from a new order on, since Discord can't move a message", async () => {
    at("2027-01-06T12:00:00Z");
    await save(await someSpots());
    await sweep();
    const [h1, , b] = posts();
    const [r1, r2, r3] = await raids();
    // Barrow first: its post was last, so it stays, and Hyjal's go up again after it.
    await save((await sheet()).spots, true, [r3!.id, r1!.id, r2!.id]);
    await sweep();
    expect(titles()).toEqual(["Barrow Deeps (10)", "Hyjal Summit 1 (20)", "Hyjal Summit 2 (20)"]);
    expect(h1!.deleted).toBe(true);
    expect(b!.deleted).toBe(false);
  });

  it("deletes a raid's post once it's left out of the lineup", async () => {
    at("2027-01-06T12:00:00Z");
    await save(await someSpots());
    await sweep();
    const barrow = posts()[2]!;
    await save((await sheet()).spots.filter((s) => s.key !== raiders[4]!.memberId));
    await sweep();
    expect(barrow.deleted).toBe(true);
    expect(titles()).toEqual(["Hyjal Summit 1 (20)", "Hyjal Summit 2 (20)"]);
  });
});

describe("who shows", () => {
  it("shows a spot as Open, with no name, once its person calls out", async () => {
    at("2027-01-06T12:00:00Z");
    await save(await someSpots());
    await sweep();
    await setAttendance(directory(), as(raiders[1]!.person), { raidNightId: wed.id, out: true });
    await sweep();
    const group = embedOf(posts()[0]!).fields[0]!;
    expect(group.value).toContain("*Open*");
    expect(JSON.stringify(posts()[0]!.payloads.at(-1))).not.toContain("Brumm");
  });

  it("never names someone forgotten, even in the Changed line", async () => {
    at("2027-01-06T12:00:00Z");
    const [h1] = await raids();
    await save([spot(h1!.id, 0, 1, 1)]);
    await sweep();
    await save([spot(h1!.id, 1, 1, 1)]);
    await prisma.person.update({ where: { id: raiders[0]!.person.id }, data: { forgottenAt: new Date() } });
    await sweep();
    const text = JSON.stringify(posts().map((m) => m.payloads.at(-1)));
    expect(text).not.toContain("Aldo");
    expect(embedOf(posts()[0]!).description).toContain("**Changed:** Brumm in (group 1)");
  });

  it("leaves out of the Changed line who isn't in tonight, and who has left as the one replaced", async () => {
    at("2027-01-06T12:00:00Z");
    const [h1] = await raids();
    await save([spot(h1!.id, 0, 1, 1), spot(h1!.id, 2, 1, 2)]);
    await sweep();
    // Brumm replaces Aldo, Dorn replaces Cedra.
    await save([spot(h1!.id, 1, 1, 1), spot(h1!.id, 3, 1, 2)]);
    await setAttendance(directory(), as(raiders[1]!.person), { raidNightId: wed.id, out: true });
    await prisma.guildMember.updateMany({ where: { personId: raiders[2]!.person.id }, data: { status: "LEFT" } });
    await sweep();
    const description = embedOf(posts()[0]!).description as string;
    expect(description).toContain("**Changed:** Dorn in (group 1)");
    expect(description).not.toMatch(/Brumm|Cedra/);
  });

  it("reads published spots only, never a draft saved since", async () => {
    at("2027-01-06T12:00:00Z");
    const [h1] = await raids();
    await save([spot(h1!.id, 0, 1, 1)]);
    await sweep();
    // Unlocked to change it, and saved as a draft: the post stays up as published.
    await save([spot(h1!.id, 0, 1, 1), spot(h1!.id, 6, 1, 2)], false);
    await sweep();
    expect(embedOf(posts()[0]!).fields[0]).toEqual({ name: "Group 1", value: "Aldo", inline: true });
  });
});

describe("when posts come down", () => {
  it("deletes a cancelled night's posts at once", async () => {
    at("2027-01-06T12:00:00Z");
    await save(await someSpots());
    await sweep();
    const sent = posts();
    await cancelNightAs(client, OFFICER, wed.id);
    await sweep();
    expect(sent.every((m) => m.deleted)).toBe(true);
    expect(await prisma.lineupPost.count()).toBe(0);
  });

  it("keeps a post whose delete failed, tries again, and posts nothing new until it's gone", async () => {
    at("2027-01-06T12:00:00Z");
    await save(await someSpots());
    await sweep();
    const sent = posts();
    // Discord answers 503 once for the second post.
    const real = sent[1]!.delete;
    sent[1]!.delete = async () => {
      sent[1]!.delete = real;
      throw Object.assign(new Error("Service Unavailable"), { status: 503 });
    };
    await cancelNightAs(client, OFFICER, wed.id);
    await sweep();
    expect(sent.map((m) => m.deleted)).toEqual([true, false, true]);
    expect(await prisma.lineupPost.count()).toBe(1);
    await sweep();
    expect(sent.every((m) => m.deleted)).toBe(true);
    expect(await prisma.lineupPost.count()).toBe(0);
  });

  it("gives a post up once Discord says it can't reach the channel for good", async () => {
    at("2027-01-06T12:00:00Z");
    await save(await someSpots());
    await sweep();
    for (const m of posts()) m.delete = async () => Promise.reject(Object.assign(new Error("Missing Access"), { code: 50001 }));
    await cancelNightAs(client, OFFICER, wed.id);
    await sweep();
    expect(await prisma.lineupPost.count()).toBe(0);
  });

  it("keeps them until an hour after the night ends, then deletes them", async () => {
    at("2027-01-06T12:00:00Z");
    await save(await someSpots());
    await sweep();
    at("2027-01-07T04:59:00Z"); // 10:59 PM, ended at 10
    await sweep();
    expect(posts()).toHaveLength(3);
    at("2027-01-07T05:00:00Z");
    await sweep();
    expect(posts()).toHaveLength(0);
    expect(await prisma.lineupPost.count()).toBe(0);
  });

  it("takes the night before's posts down before the next night's go up", async () => {
    at("2027-01-06T12:00:00Z");
    await save(await someSpots());
    await sweep();
    const wedPosts = posts();
    const next = await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id, startsAt: { gt: WED } }, orderBy: { startsAt: "asc" } });
    const s = await lineupSheet(directory(), as(officer), { raidNightId: next.id });
    await saveLineup(directory(), as(officer), { raidNightId: next.id, version: s.version, order: s.cards.flatMap((c) => c.raidIds), spots: [{ raidId: s.raids[0]!.id, group: 1, slot: 1, key: raiders[0]!.memberId, spec: "MAIN" }], publishRaids: [s.raids[0]!.id] });
    await prisma.nightLineup.update({ where: { raidNightId: next.id }, data: { finalRaidIds: [s.raids[0]!.id] } });
    // Over an hour after Wednesday, inside next week's 24 hours.
    at(new Date(next.startsAt.getTime() - 3600_000).toISOString());
    await sweep();
    expect(wedPosts.every((m) => m.deleted)).toBe(true);
    expect(posts()).toHaveLength(1);
    expect(BigInt(posts()[0]!.id)).toBeGreaterThan(BigInt(wedPosts.at(-1)!.id));
  });

  it("posts again below a reposted schedule post", async () => {
    at("2027-01-06T12:00:00Z");
    await save(await someSpots());
    await sweep();
    const old = posts();
    // The schedule post deleted by hand and posted again lower down.
    const schedule = here.sent[0]!;
    const again = await here.send({ components: [] });
    await prisma.team.update({ where: { id: team.id }, data: { messageId: again.id } });
    schedule.deleted = true;
    await sweep();
    expect(old.every((m) => m.deleted)).toBe(true);
    const lineups = here.sent.filter((m) => !m.deleted && m !== again);
    expect(lineups).toHaveLength(3);
    for (const m of lineups) expect(BigInt(m.id)).toBeGreaterThan(BigInt(again.id));
  });

  it("posts one deleted by hand again, with those after it, on the check", async () => {
    at("2027-01-06T12:00:00Z");
    await save(await someSpots());
    await sweep();
    const [, middle, last] = posts();
    middle!.deleted = true;
    await sweepLineupPosts(client as never, undefined, true);
    await lineupPostsIdle();
    expect(last!.deleted).toBe(true);
    expect(titles()).toEqual(["Hyjal Summit 1 (20)", "Hyjal Summit 2 (20)", "Barrow Deeps (10)"]);
  });

  it("asks Discord itself on the check, as discord.js's cache never hears of a delete (engineering review)", async () => {
    at("2027-01-06T12:00:00Z");
    await save(await someSpots());
    await sweep();
    const [, middle, last] = posts();
    middle!.vanished = true;
    await sweepLineupPosts(client as never, undefined, true);
    await lineupPostsIdle();
    expect(last!.deleted).toBe(true);
    expect(posts().filter((m) => !m.vanished).map((m) => embedOf(m).title)).toEqual(["Hyjal Summit 1 (20)", "Hyjal Summit 2 (20)", "Barrow Deeps (10)"]);
  });

  it("treats an edit Discord answers with Unknown Message as a post deleted by hand, and carries on", async () => {
    at("2027-01-06T12:00:00Z");
    await save(await someSpots());
    await sweep();
    const [, middle, last] = posts();
    middle!.vanished = true;
    const [, h2] = await raids();
    // A change to Hyjal 2 edits its post, which Discord no longer has.
    await save([...(await someSpots()).filter((x) => x.raidId !== h2!.id), spot(h2!.id, 5, 1, 1)]);
    await sweep();
    await sweep();
    expect(last!.deleted).toBe(true);
    const live = posts().filter((m) => !m.vanished);
    expect(live.map((m) => embedOf(m).title)).toEqual(["Hyjal Summit 1 (20)", "Hyjal Summit 2 (20)", "Barrow Deeps (10)"]);
    expect(embedOf(live[1]!).fields[0].value).toContain("Fenn");
  });

  it("deletes a post it sent but couldn't record, so the next round doesn't post it twice (engineering review)", async () => {
    at("2027-01-06T12:00:00Z");
    await save(await someSpots());
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const blip = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Error("database blip"));
    await sweep();
    blip.mockRestore();
    error.mockRestore();
    await sweep();
    expect(titles()).toEqual(["Hyjal Summit 1 (20)", "Hyjal Summit 2 (20)", "Barrow Deeps (10)"]);
    expect(here.sent.slice(1).filter((m) => m.deleted)).toHaveLength(1);
  });

  it("takes nothing down to post it again lower while it can't post there (engineering review)", async () => {
    at("2027-01-06T12:00:00Z");
    const next = await publishNext([0]);
    await postLineupNow(directory(), as(officer), { raidNightId: next.night.id, raidId: next.raidId });
    await sweep();
    const [early] = posts();
    // The bot loses Send Messages in the channel.
    Object.assign(here, { guild: { members: { me: { id: "bot" } } }, permissionsFor: () => ({ has: (bit: bigint) => bit !== PermissionFlagsBits.SendMessages }) });
    await save(await someSpots());
    await sweep();
    expect(early!.deleted).toBe(false);
    expect(posts()).toEqual([early]);
    // Given it back, Wednesday goes above and next week's below it.
    Object.assign(here, { permissionsFor: () => ({ has: () => true }) });
    await sweep();
    expect(early!.deleted).toBe(true);
    expect(titles()).toEqual(["Hyjal Summit 1 (20)", "Hyjal Summit 2 (20)", "Barrow Deeps (10)", "Hyjal Summit 1 (20)"]);
  });

  it("follows changes by itself once started", async () => {
    at("2027-01-06T12:00:00Z");
    stop = startLineupPosts(client as never, 0);
    await lineupPostsIdle();
    // Through audited changes only, each announced after it commits. (The save helper's final marks are a bare
    // write with no announcement, so a round started by the save could read the raids before they were final.)
    await save(await someSpots(), true, undefined, false);
    for (const r of (await sheet()).raids) await postLineupNow(directory(), as(officer), { raidNightId: wed.id, raidId: r.id });
    await lineupPostsIdle();
    expect(titles()).toHaveLength(3);
  });
});

describe("what changed", () => {
  const s = (personId: string, group: number, slot: number, spec: "MAIN" | "OFF" = "MAIN") => ({ personId, group, slot, spec });
  it("pairs who came in with who left their spot, then their group", () => {
    expect(lineupChanges([s("a", 1, 1), s("b", 2, 1), s("c", 3, 1)], [s("d", 1, 1), s("e", 2, 3), s("c", 4, 1, "OFF"), s("f", 5, 1)])).toEqual([
      { kind: "swap", personId: "d", otherId: "a", group: 1 },
      { kind: "swap", personId: "e", otherId: "b", group: 2 },
      { kind: "moved", personId: "c", group: 4 },
      { kind: "in", personId: "f", group: 5 },
    ]);
    expect(lineupChanges([s("a", 1, 1), s("b", 1, 2)], [s("a", 1, 1, "OFF")])).toEqual([
      { kind: "spec", personId: "a", os: true },
      { kind: "out", personId: "b" },
    ]);
  });

  it("is nothing for a team with no schedule post", async () => {
    await prisma.team.update({ where: { id: team.id }, data: { messageId: null } });
    expect(await prepareLineupPosts(team.id)).toMatchObject({ nights: [], raids: [] });
  });
});

describe("final raids and Post to Discord now", () => {
  const postNow = (raidId?: string) => postLineupNow(directory(), as(officer), { raidNightId: wed.id, raidId });
  /** Leaves a raid out of the publish, as publishing one raid at a time would. */
  async function unpublish(raidId: string) {
    const l = await prisma.nightLineup.findUniqueOrThrow({ where: { raidNightId: wed.id } });
    await prisma.nightLineup.update({ where: { id: l.id }, data: { publishedOrder: l.publishedOrder.filter((id) => id !== raidId) } });
    await prisma.lineupSpot.deleteMany({ where: { raidNightId: wed.id, raidId, published: true } });
  }

  it("at the 24 hours posts only final raids, and one made final later at once", async () => {
    const [h1, h2, b] = await raids();
    await save(await someSpots(), true, undefined, false);
    await setFinal([h1!.id, b!.id]);
    at("2027-01-06T12:00:00Z");
    await sweep();
    expect(titles()).toEqual(["Hyjal Summit 1 (20)", "Barrow Deeps (10)"]);
    // Hyjal's bench waits for Hyjal 2; Barrow's card is whole.
    expect(posts().map(embedOf)[0]!.fields.some((f: { name: string }) => f.name.startsWith("Bench"))).toBe(false);
    expect(posts().map(embedOf)[1]!.fields.some((f: { name: string }) => f.name === "Bench for Barrow")).toBe(true);
    await setFinal([h1!.id, h2!.id, b!.id]);
    await sweep();
    // Back in the night's order, with Hyjal's bench on Hyjal 2.
    expect(titles()).toEqual(["Hyjal Summit 1 (20)", "Hyjal Summit 2 (20)", "Barrow Deeps (10)"]);
    expect(embedOf(posts()[1]!).fields.some((f: { name: string }) => f.name === "Bench for Hyjal")).toBe(true);
  });

  it("posts a raid locked in and posted now with its new lineup, not the one before (Security review 7)", async () => {
    const [h1, h2, b] = await raids();
    const mine = [spot(h1!.id, 0, 1, 1), spot(h1!.id, 1, 1, 2), spot(h2!.id, 3, 1, 1), spot(b!.id, 4, 1, 1)];
    await save(mine);
    // Two days out, nothing is up; then Aldo's spot goes to Fenn, locked in and posted now.
    const s = await sheet();
    const order = s.cards.flatMap((c) => c.raidIds);
    const open = await saveLineup(directory(), as(officer), { raidNightId: wed.id, version: s.version, order, spots: s.spots, finalOff: [h1!.id] });
    const locked = await saveLineup(directory(), as(officer), { raidNightId: wed.id, version: open.version, order, spots: [spot(h1!.id, 5, 1, 1), ...mine.slice(1)], finalOn: [h1!.id] });
    expect(locked.published).toEqual([h1!.id]);
    await postLineupNow(directory(), as(officer), { raidNightId: wed.id, raidId: h1!.id });
    await sweep();
    const first = embedOf(posts()[0]!);
    expect(JSON.stringify(first.fields)).toContain("Fenn");
    expect(JSON.stringify(first.fields)).not.toContain("Aldo");
    expect(first.description ?? "").not.toContain("Changed");
    // Still itself once the minute is up.
    vi.setSystemTime(new Date(Date.now() + LOCK_HOLD_MS + 1000));
    await sweep();
    expect(posts()[0]!.payloads).toHaveLength(1);
  });

  it("never takes down a post when its raid stops being final", async () => {
    await save(await someSpots());
    at("2027-01-06T12:00:00Z");
    await sweep();
    await setFinal([]);
    await sweep();
    expect(titles()).toHaveLength(3);
  });

  it("posts the night's final raids before the 24 hours, and says when", async () => {
    const [h1, h2] = await raids();
    await save(await someSpots(), true, undefined, false);
    await setFinal([h1!.id]);
    expect(await lineupDiscord(wed.id)).toMatchObject({
      blocker: null,
      night: { postAt: new Date(WED.getTime() - 24 * 3600_000), early: false },
      raids: [{ raidId: h1!.id, state: "waiting", final: true }, { raidId: h2!.id, state: "waiting", final: false }, { state: "waiting" }],
    });
    const answer = await postNow();
    expect(answer.night.early).toBe(true);
    expect(answer.raids[0]).toMatchObject({ state: "due" });
    await sweep();
    expect(titles()).toEqual(["Hyjal Summit 1 (20)"]);
    expect((await lineupDiscord(wed.id))!.raids.map((r) => r.state)).toEqual(["up", "waiting", "waiting"]);
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { action: "lineup.postNow" } });
    expect(entry).toMatchObject({ actorPersonId: officer.id, change: { raid: false } });
  });

  it("posts one raid now, final or not, and never a draft", async () => {
    const [h1, h2, b] = await raids();
    await save(await someSpots(), true, undefined, false);
    await postNow(h2!.id);
    await sweep();
    expect(titles()).toEqual(["Hyjal Summit 2 (20)"]);
    // A later save that isn't published never reaches the post.
    await save([spot(h2!.id, 6, 1, 1)], false);
    await sweep();
    expect(embedOf(posts()[0]!).fields[0].value).toBe("Dorn");
    await unpublish(b!.id);
    await expect(postNow(b!.id)).rejects.toMatchObject({ code: "not_published" });
    expect((await lineupDiscord(wed.id))!.raids.find((r) => r.raidId === b!.id)).toMatchObject({ state: "draft" });
    // Hyjal 1 posted later goes above it.
    await postNow(h1!.id);
    await sweep();
    expect(titles()).toEqual(["Hyjal Summit 1 (20)", "Hyjal Summit 2 (20)"]);
  });

  it("refuses with a reason", async () => {
    await expect(postNow()).rejects.toMatchObject({ code: "not_published" });
    await save(await someSpots(), true, undefined, false);
    await expect(postNow()).rejects.toMatchObject({ code: "nothing_final" });
    const [h1] = await raids();
    await prisma.team.update({ where: { id: team.id }, data: { messageId: null } });
    await expect(postNow(h1!.id)).rejects.toMatchObject({ code: "no_schedule_post" });
    expect(await lineupDiscord(wed.id)).toMatchObject({ blocker: "no_schedule_post" });
    await expect(postLineupNow(directory(), as(officer), { raidNightId: wed.id, raidId: "nope" })).rejects.toMatchObject({ code: "bad_request" });
    expect(await prisma.auditLog.count({ where: { action: "lineup.postNow" } })).toBe(0);
  });

  it("keeps an earlier night's posts up beside a later one's, in the order they happen (owner, 2027-01-01)", async () => {
    at("2027-01-06T12:00:00Z");
    await save(await someSpots());
    await sweep();
    const wedPosts = posts();
    const next = await publishNext([0]);
    expect(await postLineupNow(directory(), as(officer), { raidNightId: next.night.id, raidId: next.raidId })).toMatchObject({ blocker: null });
    await sweep();
    // Wednesday's stay where they were, and next week's goes below them.
    expect(titles()).toEqual(["Hyjal Summit 1 (20)", "Hyjal Summit 2 (20)", "Barrow Deeps (10)", "Hyjal Summit 1 (20)"]);
    expect(posts().slice(0, 3)).toEqual(wedPosts);
    // Each says its own night first, the date in bold, so two Hyjal 1s never read as one.
    const t = (d: Date) => Math.floor(d.getTime() / 1000);
    expect(embedOf(posts()[0]!).description.split("\n")[0]).toBe(`**<t:${t(WED)}:F>** · <t:${t(WED)}:R>`);
    expect(embedOf(posts()[3]!).description.split("\n")[0]).toBe(`**<t:${t(next.night.startsAt)}:F>** · <t:${t(next.night.startsAt)}:R>`);
    expect(await lineupDiscord(next.night.id)).toMatchObject({ blocker: null, raids: expect.arrayContaining([expect.objectContaining({ raidId: next.raidId, state: "up" })]) });
    // Each comes down an hour after its own night.
    at("2027-01-07T05:00:00Z");
    await sweep();
    expect(titles()).toEqual(["Hyjal Summit 1 (20)"]);
    expect(wedPosts.every((m) => m.deleted)).toBe(true);
  });

  it("puts a night that goes in before ones already up above them, posting those again silently with their Changed line", async () => {
    at("2027-01-06T12:00:00Z");
    // Next week's lineup, posted early, then changed, so it has a Changed line.
    const next = await publishNext([0]);
    await postLineupNow(directory(), as(officer), { raidNightId: next.night.id, raidId: next.raidId });
    await sweep();
    await publishNext([1]);
    await sweep();
    const early = posts();
    expect(early).toHaveLength(1);
    expect(embedOf(early[0]!).description).toContain("**Changed:**");
    // Wednesday, sooner, goes up now: above next week's, which is posted again below it.
    await save(await someSpots());
    await sweep();
    expect(early[0]!.deleted).toBe(true);
    expect(titles()).toEqual(["Hyjal Summit 1 (20)", "Hyjal Summit 2 (20)", "Barrow Deeps (10)", "Hyjal Summit 1 (20)"]);
    const [first, , , moved] = posts();
    expect(embedOf(moved!).description).toContain("**Changed:**");
    const flags = (m: FakeMessage) => (m.payloads[0] as { flags?: number }).flags;
    expect(flags(moved!)).toBe(MessageFlags.SuppressNotifications);
    // A raid's first post is sent as usual.
    expect(flags(first!)).toBeUndefined();
    expect(flags(early[0]!)).toBeUndefined();
  });

  it("names who published each raid, where the lineup says", async () => {
    await save(await someSpots());
    const [h1] = await raids();
    await prisma.nightLineup.update({ where: { raidNightId: wed.id }, data: { raidPublished: { [h1!.id]: { at: "2027-01-05T10:00:00.000Z", byId: officer.id } } } });
    at("2027-01-06T12:00:00Z");
    await sweep();
    const [first, second] = posts().map(embedOf);
    expect(first!.timestamp).toBe("2027-01-05T10:00:00.000Z");
    // A raid the lineup has no time for goes by the night's publish.
    expect(second!.timestamp).toBe(NOW.toISOString());
  });

  it("never lets a raid with nobody in it hold the channel (security review 3)", async () => {
    const [h1, , b] = await raids();
    // Only Barrow is locked in, and nobody is published in it.
    await save([spot(h1!.id, 0, 1, 1)], true, undefined, false);
    await setFinal([b!.id]);
    await expect(postNow()).rejects.toMatchObject({ code: "nobody_placed" });
    await expect(postNow(b!.id)).rejects.toMatchObject({ code: "nobody_placed" });
    // Inside the 24 hours it doesn't hold the channel either: the next night goes up.
    at("2027-01-06T12:00:00Z");
    const next = await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id, startsAt: { gt: WED } }, orderBy: { startsAt: "asc" } });
    const s = await lineupSheet(directory(), as(officer), { raidNightId: next.id });
    await saveLineup(directory(), as(officer), { raidNightId: next.id, version: s.version, order: s.cards.flatMap((c) => c.raidIds), spots: [{ raidId: s.raids[0]!.id, group: 1, slot: 1, key: raiders[0]!.memberId, spec: "MAIN" }], publishRaids: [s.raids[0]!.id] });
    await postLineupNow(directory(), as(officer), { raidNightId: next.id, raidId: s.raids[0]!.id });
    await sweep();
    expect(posts()).toHaveLength(1);
  });

  it("refuses someone who isn't an officer", async () => {
    await save(await someSpots());
    await expect(postLineupNow(directory(), as(raiders[3]!.person), { raidNightId: wed.id })).rejects.toThrow(/denied|allowed/i);
  });
});
