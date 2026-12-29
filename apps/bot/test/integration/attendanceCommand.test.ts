import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Guild, Team } from "@ready-check/core/generated/prisma/client.js";
import { commandList } from "../../src/commands/index.js";
import { routeInteraction } from "../../src/interactions/router.js";
import { markMembersCached, resetMembersCached } from "../../src/lib/memberDirectory.js";
import { resetSchedulePosts, schedulePostsIdle, startSchedulePosts } from "../../src/lib/schedulePosts.js";
import { fakeAutocomplete, fakeButton, fakeChannel, fakeChatInput, fakeClient, fakeGuild, fakeMember, fakeRole, type FakeChannel, type FakeGuild } from "../../../../test/discord.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeTeamMember, resetForever } from "../../../../test/forever.js";

// Piece 6 in Discord: the post's Status button, /attendance and Undo, with
// the post's counts following.

const SERVER = "300000000000000001";
const OFFICER = "310000000000000002";
const RAIDER = "310000000000000003";
const TRIAL = "310000000000000004";
const OWNER = "310000000000000009";
const OFFICER_ROLE = fakeRole("Officers", "320000000000000001");
const NOW = new Date("2027-01-04T15:00:00Z"); // Monday 9:00 AM Central
const TONIGHT = Math.floor(new Date("2027-01-05T01:00:00Z").getTime() / 1000);

let server: FakeGuild;
let client: ReturnType<typeof fakeClient>;
let guild: Guild;
let team: Team;
let here: FakeChannel;
let stop: (() => void) | undefined;
const commands = () => new Map(commandList({}).map((c) => [c.data.name, c]));
const as = (userId: string) => ({ guild: server as never, userId, client, channel: here, member: server.members.cache.get(userId) ?? null });
async function run<T>(i: T): Promise<T> {
  await routeInteraction(i as never, client as never, commands());
  return i;
}
const raidlead = (group: string | undefined, subcommand: string, options: Record<string, unknown> = {}) =>
  run(fakeChatInput({ commandName: "raidlead", group, subcommand, options, ...as(OFFICER) }));
const attendance = (options: Record<string, unknown> = {}, userId = RAIDER) => run(fakeChatInput({ commandName: "attendance", options, ...as(userId) }));
const press = (customId: string, userId = RAIDER) => run(fakeButton(customId, as(userId)));
type Said = { content?: string; components?: { toJSON(): { components: { custom_id: string; label: string }[] } }[] };
const last = (i: { replies: Said[]; updates?: Said[] }) => i.replies.at(-1) ?? i.updates!.at(-1)!;
const buttons = (s: Said) => (s.components ?? []).flatMap((c) => c.toJSON().components);
const postText = () => (here.sent.at(-1)!.payloads.at(-1) as { content: string }).content;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetForever();
  resetMembersCached();
  resetSchedulePosts();
  const owner = await makePerson({ discordId: OWNER, displayName: "Owner" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago" });
  await makeGuildRole(guild, owner, { roleId: OFFICER_ROLE.id, level: "OFFICER" });
  await makeGuildMember(guild, await makePerson({ discordId: OFFICER, displayName: "Kael" }));
  team = await makeForeverTeam(guild);
  const rae = await makePerson({ discordId: RAIDER, displayName: "Rae" });
  const tia = await makePerson({ discordId: TRIAL, displayName: "Tia" });
  for (const p of [rae, tia]) await makeGuildMember(guild, p);
  await makeTeamMember(team, rae);
  await makeTeamMember(team, tia, tia, { type: "TRIAL" });
  server = fakeGuild({
    id: SERVER,
    ownerId: OWNER,
    roles: [OFFICER_ROLE],
    members: [
      fakeMember({ id: OFFICER, name: "Kael", roles: [OFFICER_ROLE] }),
      fakeMember({ id: RAIDER, name: "Rae" }),
      fakeMember({ id: TRIAL, name: "Tia" }),
      fakeMember({ id: OWNER, name: "Owner" }),
    ],
  });
  here = fakeChannel("400000000000000001", { guildId: SERVER });
  client = fakeClient({ guilds: [server as never], channels: [here] });
  markMembersCached(SERVER);
  await raidlead("nights", "add", { day: "1", time: "7:00 PM" });
  const nights = await run(fakeAutocomplete({ commandName: "raidlead", group: "raid", subcommand: "add", focused: "night", options: { night: "" }, ...as(OFFICER) }));
  const monday = nights.responses.at(-1)!.find((c) => c.name === "Every Monday 7:00 PM")!.value;
  await raidlead("raid", "add", { instance: "MC", size: 40, night: monday });
  await raidlead("raid", "add", { instance: "ONY", size: 10, night: monday });
});
afterEach(() => {
  stop?.();
  stop = undefined;
  resetSchedulePosts();
  vi.useRealTimers();
});

describe("call-outs in Discord", () => {
  it("Status on the post calls a raider out of Next Up, privately with Undo, and the post's counts follow", async () => {
    await raidlead("team", "post");
    stop = startSchedulePosts(client, 0);
    expect(postText()).toContain("1 Raider and 1 Trial in");
    const status = buttons(here.sent.at(-1)!.payloads[0] as Said);
    expect(status).toMatchObject([{ custom_id: `rc-att:status:${team.id}`, label: "Status" }]);
    const out = await press(`rc-att:status:${team.id}`);
    expect(last(out).content).toBe(`❌ You're out for **<t:${TONIGHT}:F>**.\n-# One call-out covers every raid that night.\n-# For other nights, use /attendance.`);
    expect((out.replies.at(-1) as { flags?: number }).flags).toBeDefined();
    await schedulePostsIdle();
    expect(postText()).toContain("0 Raiders and 1 Trial in · 1 out");
    expect(postText()).toMatch(/Molten Core \(40\) · Onyxia's Lair \(10\) · 2 in\n/); // next week's night is untouched
    // Undo brings them back in, and its own Undo puts them out again.
    const [undo] = buttons(last(out));
    expect(undo!.custom_id).toMatch(/^rc-att:set:[0-9a-f-]{36}:in$/);
    const back = await press(undo!.custom_id);
    expect(last(back).content).toContain(`✅ You're back in for **<t:${TONIGHT}:F>**.`);
    expect(buttons(last(back))[0]!.custom_id).toMatch(/:out$/);
    await schedulePostsIdle();
    expect(postText()).toContain("1 Raider and 1 Trial in");
    // Pressing the same Undo again changes nothing.
    const twice = await press(undo!.custom_id);
    expect(last(twice).content).toContain("You're already in for");
  });

  it("/attendance lists a raider's nights, and with a night calls them out of it", async () => {
    const list = await attendance();
    expect(last(list).content).toContain("### Main Raid · your attendance (Raider)\nYou're in for 4 of the next 4 raid nights.");
    expect(last(list).content).toContain(`- <t:${TONIGHT}:F> · Molten Core (40) · Onyxia's Lair (10) · ✅ In`);
    const picks = await run(fakeAutocomplete({ commandName: "attendance", focused: "night", options: { night: "" }, ...as(RAIDER) }));
    const choices = picks.responses.at(-1)!;
    expect(choices[0]!.name).toBe("Mon, Jan 4 · 7:00 PM CST · Molten Core (40), Onyxia's Lair (10) — call out");
    const out = await attendance({ night: choices[1]!.value });
    expect(last(out).content).toMatch(/^❌ You're out for \*\*<t:\d+:F>\*\*\./);
    expect(last(out).content).toContain("You're in for 3 of the next 4 raid nights.");
    expect(last(out).content).toContain("· ❌ Out");
    expect(buttons(last(out))[0]!.custom_id).toMatch(/:in$/);
    const again = await run(fakeAutocomplete({ commandName: "attendance", focused: "night", options: { night: "" }, ...as(RAIDER) }));
    expect(again.responses.at(-1)![1]!.name).toMatch(/— come back in$/);
  });

  it("tells an officer off the team there's nothing to call out of, and refuses a night from another server", async () => {
    expect(last(await attendance({}, OFFICER)).content).toBe("You're not a Raider or Trial on a team here, so there's nothing to call out of.");
    expect(last(await press(`rc-att:status:${team.id}`, OFFICER)).content).toBe("You're not a Raider or Trial on a team here, so there's nothing to call out of.");
    const otherGuild = await makeGuild({ serverId: "300000000000000077", name: "Elsewhere" });
    const otherTeam = await makeForeverTeam(otherGuild);
    expect(last(await press(`rc-att:status:${otherTeam.id}`)).content).toBe("That isn't in this server.");
    const night = await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id } });
    await prisma.raidNight.update({ where: { id: night.id }, data: {} });
    expect(last(await attendance({ night: "00000000-0000-0000-0000-000000000000" })).content).toBe("That isn't in this server.");
    expect(last(await press("rc-att:set:garbage:in")).content).toBe("That isn't in this server.");
  });

  it("says the night has started once it has", async () => {
    vi.setSystemTime(new Date("2027-01-05T01:30:00Z"));
    expect(last(await press(`rc-att:status:${team.id}`)).content).toBe("That night has started, so it can't change now. Tell an officer.");
  });
});
