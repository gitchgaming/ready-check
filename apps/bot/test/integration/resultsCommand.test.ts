// Lockout planning, step 5: /results, the officers' one command, and the
// schedule post's raids once some are under way.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { setFeatures } from "@ready-check/core/features.js";
import type { Guild, Raid, Team } from "@ready-check/core/generated/prisma/client.js";
import { addOneOffRaid } from "@ready-check/core/raidNights.js";
import { closeRaid } from "@ready-check/core/raidResults.js";
import { text as site } from "../../../web/client/src/text.js";
import { commandList } from "../../src/commands/index.js";
import * as join from "../../src/commands/join.js";
import { RESULTS_PAGE, RESULTS_TEXT } from "../../src/commands/results.js";
import { routeInteraction } from "../../src/interactions/router.js";
import { postFor } from "../../src/lib/schedulePosts.js";
import { weeklyNight } from "../raidSetup.js";
import { fakeButton, fakeChatInput, fakeClient, fakeGuild, fakeSelect, flattenComponents, payloadText } from "../../../../test/discord.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeTeamMember, resetForever } from "../../../../test/forever.js";
import { FakeDirectory } from "../../../../packages/core/test/integration/access/directory.js";

const SERVER = "111111111111111111";
const OFFICER = "900000000000000002";
const OFFICER_ROLE = "502";
const RAE = "900000000000000005";
const TUESDAY = new Date("2027-01-05T16:00:00Z"); // an hour into the lockout, Central 10:00 AM
const WED_NIGHT = new Date("2027-01-07T04:00:00Z"); // two hours into Wednesday's night
const THURSDAY = new Date("2027-01-07T16:00:00Z");

let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let ony: Raid;
let hyjal: Raid;
const client = fakeClient();
const here = fakeGuild({ id: SERVER });
const base = (userId: string, guildOf = here) => ({ userId, guild: guildOf as never, client });
async function run<T>(i: T): Promise<T> {
  await routeInteraction(i as never, client as never, new Map(commandList({}).map((c) => [c.data.name, c])));
  return i;
}
const results = async (userId = OFFICER) => (await run(fakeChatInput({ commandName: "results", ...base(userId) }))).replies.at(-1) as never;
const pick = async (id: string, value: string, userId = OFFICER, guildOf = here) => (await run(fakeSelect(id, [value], base(userId, guildOf)))).updates.at(-1) as never;
const press = async (id: string, userId = OFFICER) => (await run(fakeButton(id, base(userId)))).updates.at(-1) as never;

interface Shown {
  id: string;
  placeholder?: string;
  options: { label: string; value: string; default?: boolean }[];
}
const menus = (p: never): Shown[] =>
  flattenComponents(p)
    .map((c) => (typeof c.toJSON === "function" ? c.toJSON() : c))
    .filter((c) => c.type === 3)
    .map((c) => ({ id: c.custom_id as string, placeholder: c.placeholder, options: c.options }));
const chosen = (m: Shown) => m.options.find((o) => o.default)?.label ?? m.placeholder;
const menuOf = (p: never, raid: Raid) => menus(p).find((m) => m.id.includes(raid.id))!;
const saved = (raid: Raid) => prisma.raidRun.findMany({ where: { raidId: raid.id }, select: { bossesDown: true } });
const raidOf = (instance: string) => prisma.raid.findFirstOrThrow({ where: { teamId: team.id, instance }, orderBy: { weekStart: "asc" } });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(TUESDAY);
  vi.stubEnv("SITE_URL", "https://example.test");
  await resetForever();
  const officer = await makePerson({ discordId: OFFICER, displayName: "Mira" });
  const rae = await makePerson({ discordId: RAE, displayName: "Rae" });
  directory = new FakeDirectory().join(SERVER, OFFICER, [OFFICER_ROLE]).join(SERVER, RAE).defineRole(SERVER, OFFICER_ROLE);
  join.setJoinDirectory(() => directory);
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago" });
  await makeGuildRole(guild, officer, { roleId: OFFICER_ROLE, level: "OFFICER" });
  await makeGuildMember(guild, rae);
  team = await makeForeverTeam(guild);
  await makeTeamMember(team, rae);
  await weeklyNight(directory, OFFICER, team.id, 3, 20, 0, ["ONY", "HYJAL"]);
  await weeklyNight(directory, OFFICER, team.id, 1, 20, 0, ["BARROW", "BARROW", "BARROW"]);
  [ony, hyjal] = [await raidOf("ONY"), await raidOf("HYJAL")];
});
afterEach(() => {
  setFeatures();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("/results", () => {
  it("answers privately, and says so while no raid has started", async () => {
    const reply = await results();
    expect(payloadText(reply)).toBe(`**Results · this lockout (Jan 5 – 11)**\n${RESULTS_TEXT.none}\n${RESULTS_TEXT.earlier}`);
    expect((reply as { flags: number }).flags & 64).toBe(64);
    expect(JSON.stringify(reply)).toContain(`https://example.test/schedule?guild=${guild.id}&team=${team.id}`);
  });

  it("has a dropdown for each raid that started, saves each pick, and says where an unfinished raid goes", async () => {
    vi.setSystemTime(WED_NIGHT);
    const first = await results();
    expect(menus(first).map(chosen)).toEqual(["Not filled in", "Not filled in"]);
    expect(payloadText(first)).toContain("-# Onyxia's Lair · Wed");
    expect(menuOf(first, hyjal).options.map((o) => o.label)).toEqual(["13/13 bosses · Cleared", ...Array.from({ length: 12 }, (_, i) => `${12 - i}/13 bosses`), "0/13 bosses · No kills"]);
    const cleared = await pick(menuOf(first, ony).id, "1");
    expect(chosen(menuOf(cleared, ony))).toBe("1/1 boss · Cleared");
    const moved = await pick(menuOf(cleared, hyjal).id, "12");
    expect(chosen(menuOf(moved, hyjal))).toBe("12/13 bosses · moves to Mon");
    // Its dropdown is still Wednesday's, so a slip is put right there.
    const right = await pick(menuOf(moved, hyjal).id, "13");
    expect(chosen(menuOf(right, hyjal))).toBe("13/13 bosses · Cleared");
    const blank = await pick(menuOf(right, hyjal).id, "blank");
    expect([chosen(menuOf(blank, hyjal)), menuOf(blank, hyjal).options.some((o) => o.value === "blank")]).toEqual(["Not filled in", false]);
    expect(await saved(ony)).toEqual([{ bossesDown: 1 }]);
  });

  it("on its next night, offers no fewer bosses than before", async () => {
    vi.setSystemTime(WED_NIGHT);
    await pick(menuOf(await results(), hyjal).id, "12");
    vi.setSystemTime(new Date("2027-01-12T03:00:00Z")); // Monday's night
    const monday = await results();
    expect(payloadText(monday)).toContain("-# Hyjal Summit · Mon");
    expect(menuOf(monday, hyjal).options.map((o) => o.value)).toEqual(["13", "12"]);
    // No Mandatory night is left, so it stays.
    const kept = await pick(menuOf(monday, hyjal).id, "12");
    expect(chosen(menuOf(kept, hyjal))).toBe("12/13 bosses");
  });

  it("shows a refusal on top and what's saved, under a new id so Discord drops the refused pick", async () => {
    vi.setSystemTime(WED_NIGHT);
    const open = menuOf(await results(), hyjal).id;
    await prisma.raid.update({ where: { id: hyjal.id }, data: { cancelledAt: new Date() } });
    const refused = await pick(open, "5");
    expect(payloadText(refused)).toMatch(/^That raid is cancelled\. Restore it first\.\n/);
    expect(menuOf(refused, hyjal)).toBeUndefined();
    expect(menuOf(refused, ony).id).toMatch(/:0:1$/);
    expect(await saved(hyjal)).toEqual([]);
  });

  it("says so when a message left open over the reset saves to the lockout before", async () => {
    vi.setSystemTime(WED_NIGHT);
    const id = menuOf(await results(), hyjal).id;
    vi.setSystemTime(new Date("2027-01-12T16:00:00Z"));
    const after = payloadText(await pick(id, "9"));
    expect(after).toContain(RESULTS_TEXT.savedEarlier("Jan 5 – 11"));
    expect(after).toContain("this lockout (Jan 12 – 18)");
    expect(await saved(hyjal)).toEqual([{ bossesDown: 9 }]);
  });

  it("leaves out a raid closed before its night, and keeps one closed after", async () => {
    const officer = { kind: "person" as const, person: await prisma.person.findFirstOrThrow({ where: { discordId: OFFICER } }) };
    await closeRaid(directory, officer, ony.id);
    vi.setSystemTime(WED_NIGHT);
    await closeRaid(directory, officer, hyjal.id);
    const shown = await results();
    expect(menus(shown)).toHaveLength(1);
    expect(chosen(menuOf(await pick(menuOf(shown, hyjal).id, "6"), hyjal))).toBe("6/13 bosses");
  });

  it(`pages past ${RESULTS_PAGE}, within Discord's 40 components`, async () => {
    const officer = { kind: "person" as const, person: await prisma.person.findFirstOrThrow({ where: { discordId: OFFICER } }) };
    for (let i = 0; i < 10; i++) await addOneOffRaid(directory, officer, { raidNightId: ony.raidNightId, instance: "BARROW" });
    vi.setSystemTime(WED_NIGHT);
    const first = await results();
    expect(menus(first)).toHaveLength(RESULTS_PAGE);
    expect(flattenComponents(first).length).toBeLessThanOrEqual(36);
    const second = await press(`rc-res:page:${team.id}:1`);
    expect(menus(second)).toHaveLength(4);
    const after = await pick(menus(second)[0]!.id, "8");
    expect(chosen(menus(after)[0]!)).toBe("8/8 bosses · Cleared");
    expect(menus(await press(`rc-res:page:${team.id}:9`))).toHaveLength(4); // past the end is the last
  });

  it("switches between teams when there are several", async () => {
    setFeatures({ multipleTeams: true });
    const alt = await makeForeverTeam(guild, { name: "Alt Raid" });
    const shown = await results();
    expect(menus(shown)[0]!.options.map((o) => [o.label, o.default])).toEqual([["Main Raid", true], ["Alt Raid", false]]);
    expect(menus(await pick("rc-res:team", alt.id))[0]!.options.map((o) => o.default)).toEqual([false, true]);
  });

  it("is officers' only, however it's reached", async () => {
    vi.setSystemTime(WED_NIGHT);
    expect(payloadText(await results(RAE))).toBe(RESULTS_TEXT.officersOnly);
    const id = menuOf(await results(), hyjal).id;
    expect(payloadText(await pick(id, "5", RAE))).toBe(RESULTS_TEXT.officersOnly);
    expect(payloadText(await press(`rc-res:page:${team.id}:0`, RAE))).toBe(RESULTS_TEXT.officersOnly);
    expect(payloadText(await pick("rc-res:team", team.id, RAE))).toBe(RESULTS_TEXT.officersOnly);
    expect(await saved(hyjal)).toEqual([]);
    directory.setReady(SERVER, false);
    expect(payloadText(await results())).toBe(RESULTS_TEXT.starting);
  });

  it("refuses another server's raid and ids that aren't its own", async () => {
    vi.setSystemTime(WED_NIGHT);
    const id = menuOf(await results(), hyjal).id;
    expect(payloadText(await pick(id, "5", OFFICER, fakeGuild({ id: "222222222222222222" })))).toBe(RESULTS_TEXT.notHere);
    for (const [bad, value] of [[id, "x"], [`${id}:1`, "5"], [id.replace(hyjal.id, "nope"), "5"], [id.replace(/:0:0$/, ":0:99"), "5"]] as const) expect(payloadText(await pick(bad, value))).toBe(RESULTS_TEXT.notHere);
    expect(await saved(hyjal)).toEqual([]);
  });

  it("refuses in the site's words", () => {
    for (const code of ["night_cancelled", "raid_cancelled", "fewer_than_before", "more_than_after", "team_removed", "not_found"] as const) expect(RESULTS_TEXT.refusal(code)).toBe(site.schedule.refusal(code));
    const words = site.schedule.result;
    expect([RESULTS_TEXT.bosses(1, 13), RESULTS_TEXT.cleared, RESULTS_TEXT.noKills, RESULTS_TEXT.notFilledIn]).toEqual([words.bosses(1, 13), words.cleared, words.noKills, words.notFilledIn]);
  });
});

describe("the schedule post in a lockout under way", () => {
  const post = async () => payloadText((await postFor(team.id) as unknown as { payload: never }).payload);

  it("lists a night's raids a line each once one was moved there, and what's cleared", async () => {
    expect(await post()).toContain("· Onyxia's Lair (40) · Hyjal Summit (20)");
    vi.setSystemTime(WED_NIGHT);
    await pick(menuOf(await results(), ony).id, "1");
    await pick(menuOf(await results(), hyjal).id, "12");
    // Wednesday still runs: how each went, and Monday already has Hyjal.
    expect(await post()).toContain("\nOnyxia's Lair (40) · 1/1 boss\nHyjal Summit (20) · 12/13 bosses\n");
    expect(await post()).toContain("\n-# **1/40** ready · Barrow Deeps (10) ×3\n-# ↪ Hyjal Summit (20) · cont'd from Wed · 12/13 bosses");
    // With none down there's nothing to continue.
    await pick(menuOf(await results(), hyjal).id, "0");
    expect(await post()).toContain("\n-# ↪ Hyjal Summit (20) · moved from Wed · 0/13 bosses");
    await pick(menuOf(await results(), hyjal).id, "12");
    vi.setSystemTime(THURSDAY);
    const next = await post();
    expect(next).toMatch(/<t:\d+:R> · last before reset\n↪ Hyjal Summit \(20\) · cont'd from Wed · 12\/13 bosses\nBarrow Deeps 1 – 3 \(10\)\n/);
    expect(next).toContain("\n**This lockout:** Onyxia's Lair cleared.");
  });

  it("counts sign-ups against an Optional night's raids, with its own heading", async () => {
    const { addRaid } = await import("@ready-check/core/raidNights.js");
    const officer = { kind: "person" as const, person: await prisma.person.findFirstOrThrow({ where: { discordId: OFFICER } }) };
    for (const instance of ["HYJAL", "BARROW"]) await addRaid(directory, officer, { teamId: team.id, date: "2027-01-09", hour: 20, minute: 0, instance, kind: "OFF_NIGHT" });
    expect(await post()).toMatch(/-# \*\*OPTIONAL\*\*\n\*\*<t:\d+:F>\*\*\n-# \*\*0\/30\*\* ready · Hyjal Summit \(20\) · Barrow Deeps \(10\)/);
    vi.setSystemTime(THURSDAY);
    expect(await post()).toMatch(/· \*\*Optional\*\* · Hyjal Summit 2 \(20\) · Barrow Deeps 4 \(10\)\n(⬛){10}\n\*\*0\/30\*\* ready(\n|$)/);
    // Then who signed up, in Called out's layout (owner, 2027-01-01).
    const { setSignUp } = await import("@ready-check/core/callOuts.js");
    const night = await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id, kind: "OFF_NIGHT" } });
    const rae = { kind: "person" as const, person: await prisma.person.findFirstOrThrow({ where: { discordId: RAE } }) };
    await setSignUp(directory, rae, { raidNightId: night.id, on: true });
    expect(await post()).toMatch(/🟩(⬛){9}\n\*\*1\/30\*\* ready\nTanks 0 {3}Healers 0 {3}Damage 1\n-# \*\*SIGNED UP · 1\*\*\n\S/);
  });
});
