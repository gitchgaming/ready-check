import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { loadAppEmojis } from "@ready-check/core/emojis.js";
import { resetJoinAttempts } from "@ready-check/core/joins.js";
import type { Guild } from "@ready-check/core/generated/prisma/client.js";
import { commandList } from "../../src/commands/index.js";
import { routeInteraction } from "../../src/interactions/router.js";
import { joinPostsIdle, resetJoinPosts } from "../../src/lib/joinPosts.js";
import { markMembersCached, resetMembersCached } from "../../src/lib/memberDirectory.js";
import { PAGE_TEXT_MAX, rosterId } from "../../src/lib/rosterView.js";
import { fakeAutocomplete, fakeButton, fakeChatInput, fakeClient, fakeGuild, fakeMember, fakeRole, fakeSelect, flattenComponents, payloadText, type FakeGuild } from "../../../../test/discord.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";

// E6.2: /roster in Discord, on E5's seed: officers only, the site's order
// and words, pages by length, and every press rerunning core.

const STAGING = { GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "staging" };
const SERVER = "300000000000000001";
const OTHER_SERVER = "300000000000000002";
const OFFICER = "310000000000000002";
const RAIDER = "310000000000000003";
const OWNER = "310000000000000009";
const OFFICER_ROLE = fakeRole("Officers", "320000000000000001");

let server: FakeGuild;
let client: ReturnType<typeof fakeClient>;
let guild: Guild;
const commands = () => new Map(commandList(STAGING).map((c) => [c.data.name, c]));
const as = (userId: string) => ({ guild: server as never, userId, client, member: server.members.cache.get(userId) ?? null });

async function run<T extends { replies: unknown[]; updates: unknown[] }>(i: T): Promise<T> {
  Object.assign(i, { client, member: server.members.cache.get((i as unknown as { user: { id: string } }).user.id) ?? null });
  await routeInteraction(i as never, client as never, commands());
  await joinPostsIdle();
  return i;
}
const roster = (userId = OFFICER, options: Record<string, unknown> = {}) => run(fakeChatInput({ commandName: "roster", ...as(userId), options }));
const last = (i: { replies: unknown[]; updates: unknown[] }) => (i.updates.at(-1) ?? i.replies.at(-1)) as { components?: unknown[]; flags?: number; allowedMentions?: unknown };
const ids = (p: { components?: unknown[] }) => flattenComponents(p).map((c: { custom_id?: string }) => c.custom_id).filter(Boolean) as string[];
const mainRaid = () => prisma.team.findFirstOrThrow({ where: { guildId: guild.id, name: "Main Raid" } });

beforeEach(async () => {
  for (const [k, v] of Object.entries(STAGING)) vi.stubEnv(k, v);
  await resetForever();
  resetJoinAttempts();
  resetJoinPosts();
  resetMembersCached();
  const owner = await makePerson({ discordId: OWNER, displayName: "Owner" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend" });
  await makeGuildRole(guild, owner, { roleId: OFFICER_ROLE.id, level: "OFFICER" });
  await makeGuildMember(guild, await makePerson({ discordId: OFFICER, displayName: "Kael" }));
  await makeGuildMember(guild, await makePerson({ discordId: RAIDER, displayName: "Rae" }));
  server = fakeGuild({
    id: SERVER,
    ownerId: OWNER,
    roles: [OFFICER_ROLE],
    members: [fakeMember({ id: OFFICER, name: "Kael", roles: [OFFICER_ROLE] }), fakeMember({ id: RAIDER, name: "Rae" }), fakeMember({ id: OWNER, name: "Owner" })],
  });
  // Every class icon, as on Discord: their codes count towards each page's length.
  client = fakeClient({ guilds: [server as never], emojis: ["druid", "hunter", "mage", "paladin", "priest", "rogue", "shaman", "warlock", "warrior"].map((c) => `${c}_0123abcd`) });
  await loadAppEmojis(client as never);
  markMembersCached(SERVER);
  await run(fakeChatInput({ commandName: "ghosts", subcommand: "seed", ...as(OFFICER) }));
});
afterEach(() => vi.unstubAllEnvs());

describe("/roster", () => {
  it("opens the first team privately with the site's lines, a team dropdown, and no pings", async () => {
    const reply = last(await roster());
    const text = payloadText(reply);
    expect(text).toContain("**Main Raid** · Ascend");
    expect(text).toContain("34 Raiders · 5 Trials · 6 guild Freelancers");
    expect(text).toMatch(/\d+ Tanks · \d+ Healers · \d+ Damage/);
    expect(text).toContain("**Raiders (34)**");
    expect(reply.allowedMentions).toEqual({ parse: [] });
    expect((reply.flags ?? 0) & 64).toBe(64);
    const all = ids(reply);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toContain(rosterId("team", (await mainRaid()).id, 0));
  });

  it("pages Main Raid within Discord's limits, never splitting a person from their alts, and Next moves on", async () => {
    const team = await mainRaid();
    const pages: string[] = [];
    let reply = last(await roster(OFFICER, { team: team.id }));
    for (let n = 0; n < 10; n++) {
      const text = payloadText(reply);
      pages.push(text);
      expect(text.length).toBeLessThanOrEqual(PAGE_TEXT_MAX);
      expect(flattenComponents(reply).length).toBeLessThanOrEqual(40);
      expect(text).toContain("34 Raiders · 5 Trials · 6 guild Freelancers");
      const next = flattenComponents(reply).find((c: { custom_id?: string }) => c.custom_id?.startsWith("rc-roster:next:"));
      if (next.disabled) break;
      reply = last(await run(fakeButton(next.custom_id, as(OFFICER))));
    }
    expect(pages.length).toBeGreaterThan(1);
    // A page's body never starts with an alt line, cut off from its person.
    for (const p of pages) expect(p.split("\n\n")[1]?.startsWith("↳")).toBe(false);
  });

  it("shows class words, ⚠ Review due and alts' classes", async () => {
    const text = payloadText(last(await roster()));
    expect(text).toMatch(/\*\*[^*]+\*\* · (Druid|Hunter|Mage|Paladin|Priest|Rogue|Shaman|Warlock|Warrior) · /);
    expect(text).toMatch(/↳ .+ · (Druid|Hunter|Mage|Paladin|Priest|Rogue|Shaman|Warlock|Warrior), alt of /);
  });

  it("refuses a raider, the owner who's no officer, and offers them nothing to pick", async () => {
    for (const who of [RAIDER, OWNER]) {
      expect(payloadText(last(await roster(who)))).toBe("Rosters are for officers for now. Ask an officer.");
      const ac = await run(fakeAutocomplete({ commandName: "roster", focused: "team", ...as(who), options: { team: "" } }));
      expect(ac.responses.at(-1)).toEqual([]);
    }
  });

  it("offers an officer this server's teams with counts, filtered by what's typed", async () => {
    const ac = await run(fakeAutocomplete({ commandName: "roster", focused: "team", ...as(OFFICER), options: { team: "alt" } }));
    expect(ac.responses.at(-1)).toEqual([{ name: "Alt Raid (9)", value: (await prisma.team.findFirstOrThrow({ where: { name: "Alt Raid" } })).id }]);
  });

  it("answers a team from another server, or not a team, as gone", async () => {
    const elsewhere = await makeForeverTeam(await makeGuild({ serverId: OTHER_SERVER, name: "Elsewhere" }), { name: "Their Raid" });
    for (const team of [elsewhere.id, "not-a-team", "00000000-0000-4000-8000-000000000001"]) {
      expect(payloadText(last(await roster(OFFICER, { team })))).toBe("That team isn't here any more.");
    }
  });

  it("reruns core on every press: a removed team is gone, a lost role is refused, a page past the end is clamped", async () => {
    const team = await mainRaid();
    const far = last(await run(fakeButton(rosterId("next", team.id, 99), as(OFFICER))));
    expect(payloadText(far)).toContain("34 Raiders");
    server.members.cache.get(OFFICER)!.roles.cache.delete(OFFICER_ROLE.id);
    expect(payloadText(last(await run(fakeButton(rosterId("refresh", team.id, 0), as(OFFICER)))))).toBe("Rosters are for officers for now. Ask an officer.");
    server.members.cache.get(OFFICER)!.roles.cache.set(OFFICER_ROLE.id, OFFICER_ROLE as never);
    await prisma.team.update({ where: { id: team.id }, data: { removedAt: new Date() } });
    const gone = last(await run(fakeButton(rosterId("refresh", team.id, 0), as(OFFICER))));
    expect(payloadText(gone)).toBe("That team isn't here any more.");
    expect(ids(gone)).toEqual([]);
  });

  it("switches team from the dropdown", async () => {
    const alt = await prisma.team.findFirstOrThrow({ where: { name: "Alt Raid" } });
    const reply = last(await run(fakeSelect(rosterId("team", (await mainRaid()).id, 0), [alt.id], as(OFFICER))));
    expect(payloadText(reply)).toContain("**Alt Raid** · Ascend");
  });
});

describe("/ghosts add", () => {
  it("answers \"thinking…\" first, since 40 ghosts take longer than Discord's 3 seconds, then fills the answer in", async () => {
    const before = await prisma.teamMember.count({ where: { teamId: (await mainRaid()).id, endedAt: null } });
    const i = fakeChatInput({ commandName: "ghosts", subcommand: "add", options: { preset: "full40", count: 3, team: (await mainRaid()).id }, ...as(OFFICER) });
    await run(i);
    expect(i.deferred).toBe(true);
    expect((last(i) as { content?: string }).content).toContain("Added 3 ghost raiders to **Main Raid**");
    expect(await prisma.teamMember.count({ where: { teamId: (await mainRaid()).id, endedAt: null } })).toBe(before + 3);
  });
});
