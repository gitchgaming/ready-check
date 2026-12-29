import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { commandList } from "../../src/commands/index.js";
import { rosterText } from "../../src/commands/schedule.js";
import { routeInteraction } from "../../src/interactions/router.js";
import { markMembersCached, resetMembersCached } from "../../src/lib/memberDirectory.js";
import { fakeAutocomplete, fakeButton, fakeChatInput, fakeClient, fakeGuild, fakeMember, fakeRole, type FakeGuild } from "../../../../test/discord.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeRosterCharacter, makeTeamMember, resetForever } from "../../../../test/forever.js";

// Piece 6 in Discord: /schedule and a night's roster, /timezone, and
// /raidlead attendance with its Undo.

const SERVER = "300000000000000001";
const OFFICER = "310000000000000002";
const TANK = "310000000000000003";
const HEALER = "310000000000000004";
const MAGE = "310000000000000005";
const OUTSIDER = "310000000000000006";
const OWNER = "310000000000000009";
const OFFICER_ROLE = fakeRole("Officers", "320000000000000001");
const NOW = new Date("2027-01-04T15:00:00Z");
const TONIGHT = Math.floor(new Date("2027-01-05T01:00:00Z").getTime() / 1000);

let server: FakeGuild;
let client: ReturnType<typeof fakeClient>;
let guild: Guild;
let team: Team;
const commands = () => new Map(commandList({}).map((c) => [c.data.name, c]));
const as = (userId: string) => ({ guild: server as never, userId, client, member: server.members.cache.get(userId) ?? null });
async function run<T>(i: T): Promise<T> {
  await routeInteraction(i as never, client as never, commands());
  return i;
}
const cmd = (commandName: string, options: Record<string, unknown> = {}, userId = TANK, subcommand?: string, group?: string) =>
  run(fakeChatInput({ commandName, subcommand, group, options, ...as(userId) }));
const pick = async (commandName: string, focused: string, userId = TANK, subcommand?: string, group?: string, options: Record<string, unknown> = {}) =>
  (await run(fakeAutocomplete({ commandName, subcommand, group, focused, options: { [focused]: "", ...options }, ...as(userId) }))).responses.at(-1)!;
type Said = { content?: string; components?: { toJSON(): { components: { custom_id: string }[] } }[] };
const said = (i: { replies: Said[]; updates?: Said[] }) => (i.updates?.length ? i.updates.at(-1)! : i.replies.at(-1)!);

async function placed(discordId: string, type: "RAIDER" | "TRIAL", char: Parameters<typeof makeCharacter>[1], spec: Parameters<typeof makeCharacter>[2]): Promise<Person> {
  const p = await makePerson({ discordId, displayName: discordId });
  await makeGuildMember(guild, p);
  await makeRosterCharacter(await makeTeamMember(team, p, p, { type }), await makeCharacter(p, char, spec));
  return p;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  resetMembersCached();
  const owner = await makePerson({ discordId: OWNER, displayName: "Owner" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago" });
  await makeGuildRole(guild, owner, { roleId: OFFICER_ROLE.id, level: "OFFICER" });
  await makeGuildMember(guild, await makePerson({ discordId: OFFICER, displayName: "Kael" }));
  await makeGuildMember(guild, await makePerson({ discordId: OUTSIDER, displayName: "Out" }));
  team = await makeForeverTeam(guild);
  await placed(TANK, "RAIDER", { firstName: "Grom", lastName: "Shield", class: "WARRIOR" }, { spec: "Protection", role: "TANK" });
  await placed(HEALER, "RAIDER", { firstName: "Anduin", lastName: "Light", class: "PRIEST" }, { spec: "Holy", role: "HEALER" });
  await placed(MAGE, "TRIAL", { firstName: "Jaina", lastName: "Frost", class: "MAGE" }, { spec: "Frost", role: "DAMAGE" });
  server = fakeGuild({
    id: SERVER,
    ownerId: OWNER,
    roles: [OFFICER_ROLE],
    members: [OFFICER, TANK, HEALER, MAGE, OUTSIDER, OWNER].map((id) => fakeMember({ id, name: id, roles: id === OFFICER ? [OFFICER_ROLE] : [] })),
  });
  client = fakeClient({ guilds: [server as never] });
  markMembersCached(SERVER);
  await cmd("raidlead", { day: "1", time: "7:00 PM" }, OFFICER, "add", "nights");
  const monday = (await pick("raidlead", "night", OFFICER, "add", "raid")).find((c) => c.name === "Every Monday 7:00 PM")!.value;
  await cmd("raidlead", { instance: "ONY", night: monday }, OFFICER, "add", "raid");
  await cmd("raidlead", { instance: "BARROW", night: monday }, OFFICER, "add", "raid");
});
afterEach(() => vi.useRealTimers());

const tonight = async () => (await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id }, orderBy: { startsAt: "asc" } })).id;

describe("/schedule", () => {
  it("shows a raider their team's nights with their own status", async () => {
    await cmd("attendance", { night: await tonight() }, HEALER);
    const text = said(await cmd("schedule", {}, HEALER)).content!;
    expect(text).toContain("### Main Raid · schedule\n");
    expect(text).toContain(`- <t:${TONIGHT}:F> · Onyxia's Lair (40) · Barrow Deeps (10) · 2 in, 1 out · you: ❌ Out`);
    expect(text).toMatch(/· 3 in · you: ✅ In\n/);
  });

  it("shows a night's roster by role and class, and who called out, by character name", async () => {
    await cmd("attendance", { night: await tonight() }, HEALER);
    const choices = await pick("schedule", "night");
    expect(choices[0]!.name).toBe("Mon, Jan 4 · 7:00 PM CST · Onyxia's Lair (40), Barrow Deeps (10)");
    const text = said(await cmd("schedule", { night: choices[0]!.value })).content!;
    expect(text).toBe(
      [
        `### Main Raid · <t:${TONIGHT}:F>`,
        "Onyxia's Lair (40) · Barrow Deeps (10)",
        "**2 in**: 1 Tank, 1 Damage",
        "**Tanks (1)**",
        "Warrior: `Grom Shield`",
        "**Damage (1)**",
        "Mage: `Jaina Frost` (Trial)",
        "**Called out (1)**",
        "`Anduin Light` · Priest",
      ].join("\n"),
    );
  });

  it("is only for the team's own people and officers", async () => {
    expect(said(await cmd("schedule", {}, OUTSIDER)).content).toBe("You're not on a team here, so there's no schedule to show. Officers see every team's.");
    expect(said(await cmd("schedule", { night: await tonight() }, OUTSIDER)).content).toBe("You're not on a team here, so there's no schedule to show. Officers see every team's.");
    expect(await pick("schedule", "night", OUTSIDER)).toEqual([]);
    expect(said(await cmd("schedule", {}, OFFICER)).content).toContain("· 3 in\n"); // no "you:" for someone off the team
  });
});

describe("a night's roster at its biggest", () => {
  it("fits Discord's 2000 characters with 40 people, 12-letter names, three raids and called-out people", () => {
    const classes = ["WARRIOR", "PRIEST", "MAGE", "ROGUE", "DRUID", "HUNTER", "WARLOCK", "PALADIN", "SHAMAN"] as const;
    const people = Array.from({ length: 40 }, (_, i) => ({
      teamMemberId: String(i).padStart(4, "0"),
      type: i % 5 === 0 ? ("TRIAL" as const) : ("RAIDER" as const),
      name: `${"Abcdefghijkl".slice(0, 12)} ${"Mnopqrstuvwx"}`,
      wowClass: classes[i % classes.length]!,
      role: i < 5 ? ("TANK" as const) : i < 13 ? ("HEALER" as const) : ("DAMAGE" as const),
      spec: null,
      offRole: null,
      offSpec: null,
    }));
    const text = rosterText({
      nightId: "n", teamId: "t", teamName: "Abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwx", timezone: "UTC", startsAt: NOW, weekly: true, cancelled: false,
      raids: [{ instance: "ONY", size: 40, title: null, cancelled: false }, { instance: "ONY", size: 40, title: null, cancelled: false }, { instance: "HYJAL", size: 20, title: null, cancelled: false }],
      in: people.slice(0, 34), out: people.slice(34),
    });
    expect(text.length).toBeLessThanOrEqual(2000);
    expect(text).not.toMatch(/…$/);
    expect(text).toContain("**Called out (6)**");
  });
});

describe("/timezone", () => {
  it("sets the person's zone, which pickers then use, and clears it", async () => {
    const zones = await pick("timezone", "zone");
    expect(zones[0]).toEqual({ name: "Use each guild's own time", value: "guild" });
    expect((await pick("timezone", "zone", TANK, undefined, undefined, { zone: "london" }))[0]!.value).toBe("Europe/London");
    expect(said(await cmd("timezone", { zone: "Europe/London" })).content).toMatch(/^Your timezone is now .* \(Europe\/London, GMT today\)\./);
    expect((await pick("schedule", "night"))[0]!.name).toMatch(/^Tue, Jan 5 · 1:00 AM GMT/);
    expect(said(await cmd("timezone", { zone: "Mars/Olympus" })).content).toBe("That isn't a timezone I know. Pick one from the list.");
    expect(said(await cmd("timezone", { zone: "guild" })).content).toBe("Pickers show times in each guild's own time again.");
    expect(said(await cmd("timezone")).content).toMatch(/^You haven't set a timezone/);
  });
});

describe("/raidlead attendance", () => {
  it("lets an officer call someone out, even after the night starts, with an Undo", async () => {
    const members = await pick("raidlead", "member", OFFICER, "attendance");
    expect(members.map((m) => m.name)).toEqual(["Anduin Light · Priest", "Grom Shield · Warrior", "Jaina Frost · Mage · Trial"]);
    const healer = members[0]!.value;
    const night = (await pick("raidlead", "night", OFFICER, "attendance"))[0]!.value;
    vi.setSystemTime(new Date("2027-01-05T02:00:00Z"));
    const out = await cmd("raidlead", { member: healer, night, state: "out" }, OFFICER, "attendance");
    expect(said(out).content).toBe(`❌ Anduin Light is out for **<t:${TONIGHT}:F>**.`);
    const undo = said(out).components![0]!.toJSON().components[0]!.custom_id;
    expect(undo).toBe(`rc-att:of:${night}:${healer}:in`);
    const back = await run(fakeButton(undo, as(OFFICER)));
    expect(said(back).content).toBe(`✅ Anduin Light is back in for **<t:${TONIGHT}:F>**.`);
    // A raider pressing an officer's Undo is refused.
    const raider = await run(fakeButton(undo.replace(/:in$/, ":out"), as(TANK)));
    expect(said(raider).content).toBe("Only officers and guild leaders can change someone's attendance.");
  });

  it("shows no names to a raider's picker", async () => {
    expect(await pick("raidlead", "member", TANK, "attendance")).toEqual([]);
  });
});
