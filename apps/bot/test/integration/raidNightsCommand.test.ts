import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Guild } from "@ready-check/core/generated/prisma/client.js";
import { commandList } from "../../src/commands/index.js";
import { routeInteraction } from "../../src/interactions/router.js";
import { markMembersCached, resetMembersCached } from "../../src/lib/memberDirectory.js";
import { fakeAutocomplete, fakeChatInput, fakeClient, fakeGuild, fakeMember, fakeRole, type FakeGuild } from "../../../../test/discord.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";

// Piece 4 in Discord: /raidlead nights, /raidlead raid and /raidlead weeks.
// The owner's try: Monday and Wednesday with their raids, the 40 moved to
// Wednesday for one week, and the weeks in a private list.

const SERVER = "300000000000000001";
const OTHER_SERVER = "300000000000000002";
const OFFICER = "310000000000000002";
const RAIDER = "310000000000000003";
const OWNER = "310000000000000009";
const OFFICER_ROLE = fakeRole("Officers", "320000000000000001");
const NOW = new Date("2027-01-04T15:00:00Z");

let server: FakeGuild;
let client: ReturnType<typeof fakeClient>;
let guild: Guild;
const commands = () => new Map(commandList({}).map((c) => [c.data.name, c]));
const as = (userId: string) => ({ guild: server as never, userId, client, member: server.members.cache.get(userId) ?? null });

async function run<T>(i: T): Promise<T> {
  await routeInteraction(i as never, client as never, commands());
  return i;
}
const cmd = (group: string | undefined, subcommand: string, options: Record<string, unknown> = {}, userId = OFFICER) =>
  run(fakeChatInput({ commandName: "raidlead", group, subcommand, options, ...as(userId) }));
const said = (i: { replies: { content?: string; flags?: number; allowedMentions?: unknown }[] }) => i.replies.at(-1)!;
const pick = async (group: string, subcommand: string, focused: string, options: Record<string, unknown> = {}) => {
  const i = await run(fakeAutocomplete({ commandName: "raidlead", group, subcommand, focused, options: { [focused]: "", ...options }, ...as(OFFICER) }));
  return i.responses.at(-1)!;
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  resetMembersCached();
  const owner = await makePerson({ discordId: OWNER, displayName: "Owner" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago" });
  await makeGuildRole(guild, owner, { roleId: OFFICER_ROLE.id, level: "OFFICER" });
  await makeGuildMember(guild, await makePerson({ discordId: OFFICER, displayName: "Kael" }));
  await makeGuildMember(guild, await makePerson({ discordId: RAIDER, displayName: "Rae" }));
  await makeForeverTeam(guild);
  server = fakeGuild({
    id: SERVER,
    ownerId: OWNER,
    roles: [OFFICER_ROLE],
    members: [fakeMember({ id: OFFICER, name: "Kael", roles: [OFFICER_ROLE] }), fakeMember({ id: RAIDER, name: "Rae" }), fakeMember({ id: OWNER, name: "Owner" })],
  });
  client = fakeClient({ guilds: [server as never] });
  markMembersCached(SERVER);
});
afterEach(() => vi.useRealTimers());

async function mondayAndWednesday() {
  await cmd("nights", "add", { day: "1", time: "7:00 PM" });
  await cmd("nights", "add", { day: "3", time: "19:00" });
  const nights = await pick("raid", "add", "night");
  const monday = nights.find((c) => c.name === "Every Monday 7:00 PM")!.value;
  const wednesday = nights.find((c) => c.name === "Every Wednesday 7:00 PM")!.value;
  await cmd("raid", "add", { instance: "MC", size: 40, night: monday });
  await cmd("raid", "add", { instance: "ONY", size: 10, night: monday });
  await cmd("raid", "add", { instance: "ZG", size: 20, night: wednesday });
}

describe("/raidlead nights and raid", () => {
  it("sets up Monday and Wednesday, moves the 40 to Wednesday for one week, and lists the weeks privately", async () => {
    await mondayAndWednesday();
    let weeks = said(await cmd(undefined, "weeks"));
    expect(weeks.flags).toBeDefined();
    expect(weeks.allowedMentions).toEqual({ parse: [] });
    expect(weeks.content).toContain("## Main Raid: the coming weeks");
    expect(weeks.content).toContain("Monday 7:00 PM: Molten Core (40), Onyxia's Lair (10) · Wednesday 7:00 PM: Zul'Gurub (20)");
    // Only Discord timestamps for dates.
    expect(weeks.content).toMatch(/<t:\d+:F>/);

    const raids = await pick("raid", "move", "raid");
    const the40 = raids.find((c) => c.name.startsWith("Molten Core (40) · Mon, Jan 11"))!;
    const to = await pick("raid", "move", "to", { raid: the40.value });
    // Only nights in the same lockout week are offered: Wednesday the 6th.
    expect(to.map((c) => c.name)).toEqual(["Wed, Jan 6 · 7:00 PM CST · Zul'Gurub (20)"]);
    const moved = said(await cmd("raid", "move", { raid: the40.value, to: to[0]!.value }));
    expect(moved.content).toMatch(/^Moved Molten Core \(40\) to <t:\d+:F> for this lockout week only/);

    weeks = said(await cmd(undefined, "weeks"));
    expect(weeks.content).toContain("Molten Core (40), moved here this week · Zul'Gurub (20)");
  });

  it("shows a night with no raids as No raids planned, and a cancelled night in words", async () => {
    await mondayAndWednesday();
    const dates = await pick("nights", "once", "date");
    await cmd("nights", "once", { date: dates.find((c) => c.name.startsWith("Friday, January 8"))!.value, time: "8 PM" });
    const nights = await pick("nights", "cancel", "night");
    await cmd("nights", "cancel", { night: nights.find((c) => c.name.startsWith("Wed, Jan 6"))!.value });
    const weeks = said(await cmd(undefined, "weeks"));
    expect(weeks.content).toMatch(/\(one-off\) · No raids planned/);
    expect(weeks.content).toContain("· **Cancelled**");
  });

  it("refuses raiders, bad times, and ids from another server", async () => {
    expect(said(await cmd("nights", "add", { day: "1", time: "7:00 PM" }, RAIDER)).content).toBe("Only officers and guild leaders of this guild can change its raid nights.");
    expect(said(await cmd("nights", "add", { day: "1", time: "soon" })).content).toBe("That time didn't make sense. Try 7:30 PM or 19:30.");
    const other = await makeGuild({ serverId: OTHER_SERVER, name: "Elsewhere" });
    const team = await makeForeverTeam(other, { name: "Far Raid" });
    const night = await prisma.raidNight.create({ data: { guildId: other.id, teamId: team.id, date: new Date("2027-01-06T00:00:00Z"), startsAt: new Date("2027-01-07T01:00:00Z"), weekStart: new Date("2027-01-05T15:00:00Z") } });
    expect(said(await cmd("nights", "cancel", { night: night.id })).content).toBe("That isn't in this server.");
    expect((await prisma.raidNight.findUniqueOrThrow({ where: { id: night.id } })).cancelledAt).toBeNull();
  });
});
