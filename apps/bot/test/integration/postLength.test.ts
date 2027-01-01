// The schedule post at its biggest, with every icon as long as Discord
// writes it (owner, 2026-12-30: role marks for damage dealers too): 12 raids
// with the longest titles on every night, and a long Called out list, still
// within Discord's 4,000 characters of text in one message.
import { readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMOJI_DIR, loadAppEmojis } from "@ready-check/core/emojis.js";
import type { NightFreelancer, RosterPerson } from "@ready-check/core/nightRoster.js";
import { CALLED_OUT_SHOWN, POST_TEXT_MAX, calledOutText, drawSchedulePost, postTextLength, SIGNED_UP_SHOWN, signedUpCounts, signedUpText } from "../../src/lib/schedulePosts.js";
import { componentCount, payloadText } from "../../../../test/discord.js";
import { type SchedulePostState } from "@ready-check/core/schedulePost.js";

/** Every image's emoji, as long as Discord's markup gets: <:name_hash8:19-digit id>. */
async function loadLongEmojis(names: string[]) {
  const emojis = new Map(names.map((n, i) => [String(i), { name: `${n}_0123abcd`, toString: () => `<:${n}_0123abcd:${"1".repeat(19)}>` }]));
  await loadAppEmojis({ application: { emojis: { fetch: async () => emojis } } } as never);
}

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TWELVE = Array.from({ length: 12 }, (_, i) => ({ instance: i % 3 === 0 ? "ONY" : i % 3 === 1 ? "HYJAL" : "BARROW", size: [40, 20, 10][i % 3]!, title: `Group ${String(i + 1).padStart(2, "0")} ${"x".repeat(31)}`, number: null, cancelled: false, movedFrom: new Date("2026-12-30T02:00:00Z"), down: 12, bosses: 13 }));

describe("the schedule post's length", () => {
  beforeAll(() => loadLongEmojis(readdirSync(EMOJI_DIR).filter((f) => f.endsWith(".png")).map((f) => f.replace(/\.png$/, ""))));
  afterAll(() => loadLongEmojis([]));

  it("fits 4,000 characters with 12 titled raids a night and a full Called out list, every role marked when it can", () => {
    const people: RosterPerson[] = Array.from({ length: 40 }, (_, i) => ({
      teamMemberId: id(100 + i),
      discordId: String(900000000000000100 + i), personId: "p",
      type: "RAIDER",
      name: `${"Abcdefghijkl".slice(0, 12)}${i} Mnopqrstuvwx`,
      wowClass: "WARLOCK",
      role: (["TANK", "HEALER", "DAMAGE"] as const)[i % 3]!,
      spec: null,
      offRole: null,
      offSpec: null,
    }));
    // Twelve Freelancers signed up too, ten of them on the bench.
    const guests: NightFreelancer[] = people.slice(0, 12).map(({ teamMemberId: _place, type: _type, ...p }, i) => ({ ...p, memberId: id(300 + i), personId: `g${i}`, type: "FREE_LANCER", left: false }));
    const startsAt = new Date(Date.now() + 3_600_000);
    const night = (n: number, kind: "MANDATORY" | "OFF_NIGHT" = "MANDATORY") => ({
      id: id(n),
      startsAt: new Date(startsAt.getTime() + n * 86_400_000),
      endsAt: new Date(startsAt.getTime() + n * 86_400_000 + 12 * 3_600_000),
      weekly: kind === "MANDATORY",
      kind,
      movedFrom: null,
      cancelled: false,
      raids: TWELVE,
      roles: [],
      raidersOut: 40,
      trialsOut: 0,
      signedUp: 0,
      upIds: [],
      upFreelancers: [],
      broughtIn: guests.slice(0, 2).map((g) => g.personId),
      bench: guests.slice(2).map((g) => g.personId),
      outIds: people.map((p) => p.teamMemberId),
    });
    const state = {
      teamId: id(1),
      teamName: "A Team Name That Is Fifty Characters Long, Exactly!",
      guildId: id(2),
      guildName: "Guild",
      timezone: "America/Chicago",
      serverId: "111111111111111111",
      channelId: null,
      messageId: null,
      raiders: 40,
      trials: 0,
      next: night(0),
      lastBeforeReset: true,
      cleared: TWELVE,
      coming: [1, 2, 3, 4].map((n) => night(n)),
      raidNights: [1, 2, 3, 4].map((n) => night(n)),
      offNights: [9, 10].map((n) => night(n, "OFF_NIGHT")),
      // The site links on too, the biggest the post gets.
      raidersSignIn: true,
    } as unknown as SchedulePostState;
    // At its biggest it leaves out what's least missed, and still fits.
    const biggest = drawSchedulePost(state, people, new Date(), "https://example.test/", guests);
    expect(postTextLength(biggest)).toBeLessThanOrEqual(POST_TEXT_MAX);
    expect(payloadText(biggest)).toContain("👥 **2/40** · 40 called out");
    expect(payloadText(biggest)).toContain("**+10 on the bench**");
    // Each Optional night keeps its + Sign up (owner, 2026-12-30), within Discord's 40 components.
    const json = JSON.stringify(biggest);
    expect(json.match(/rc-att:signup:/g)).toHaveLength(2);
    expect(componentCount(biggest)).toBeGreaterThan(20);
    expect(componentCount(biggest)).toBeLessThanOrEqual(40);
    // An Optional night everyone signed up for fits too, still naming each role's first few.
    const optional = drawSchedulePost({ ...state, next: { ...night(0, "OFF_NIGHT"), signedUp: 40, upIds: people.map((p) => p.teamMemberId), outIds: [] } }, people, new Date(), "https://example.test/");
    expect(postTextLength(optional)).toBeLessThanOrEqual(POST_TEXT_MAX);
    expect(payloadText(optional)).toMatch(/👥 \*\*40\/\d+\*\* {3}<:tank_\S+> Tanks 14 {3}<:healer_\S+> Healers 13 {3}<:dps_\S+> Damage 13\n/);
    expect(payloadText(optional)).toMatch(/\n<:tank_\S+> Abcdefghijkl0, .+\n<:healer_\S+> .+\n<:dps_\S+> /);
    expect(componentCount(optional)).toBeLessThanOrEqual(40);
    // Once it starts, it's sign-ups that close.
    const begun = drawSchedulePost({ ...state, next: { ...night(0, "OFF_NIGHT"), signedUp: 40, upIds: people.map((p) => p.teamMemberId), outIds: [] } }, people, new Date(startsAt.getTime() + 60_000));
    expect(payloadText(begun)).toContain("This night has started. Sign-ups are closed.");
    // One text too long for discord.js by itself (60 people sharing a long first name) is shortened, not thrown.
    const same = Array.from({ length: 60 }, (_, i) => ({ ...people[i % 40]!, teamMemberId: id(500 + i), name: `Abcdefghijkl Mnopqrst${String.fromCharCode(97 + (i % 26))}wxz` }));
    const long = drawSchedulePost({ ...state, next: { ...night(0, "OFF_NIGHT"), signedUp: 60, upIds: same.map((p) => p.teamMemberId), outIds: [] } }, same);
    expect(postTextLength(long)).toBeLessThanOrEqual(POST_TEXT_MAX);
    // A Freelancer who signed up is listed with the team.
    const guested = drawSchedulePost({ ...state, next: { ...night(0, "OFF_NIGHT"), signedUp: 1, upFreelancers: [guests[0]!.personId], outIds: [] } }, people, new Date(), "https://example.test/", guests);
    expect(payloadText(guested)).toMatch(/👥 \*\*1\/\d+\*\* {3}<:\w+_\S+> (Tanks|Healers|Damage) 1\n/);
    // With that night next, being in by default is about Mandatory nights only.
    expect(payloadText(optional)).toContain(" is in on Mandatory nights unless they call out.");
    expect(payloadText(biggest)).toContain(" is in unless they call out.");
    // A busy night without titles keeps every icon and all 25 names, the swords included.
    const untitled = (n: (typeof state.raidNights)[number]) => ({ ...n, raids: n.raids.map((r) => ({ ...r, title: null, movedFrom: null, down: null })) });
    const usual = { ...state, next: untitled(state.next!), raidNights: state.raidNights.map(untitled), offNights: state.offNights.map(untitled) };
    const drawn = drawSchedulePost(usual, people, new Date(), "https://example.test/", guests);
    expect(postTextLength(drawn)).toBeLessThanOrEqual(POST_TEXT_MAX);
    const text = payloadText(drawn);
    expect(text.match(/<:mark_(tank|healer|dps)_/g)).toHaveLength(CALLED_OUT_SHOWN);
    expect(text).toContain("<:mark_dps_0123abcd:");
    // With the names grouped by class (one icon a class), even the bar keeps its own squares.
    expect(text).toContain("<:seg_yellow_");
    // So does an Optional night 40 people signed up for: everyone named, each with their class icon.
    const full = drawSchedulePost({ ...usual, next: { ...untitled(night(0, "OFF_NIGHT")), signedUp: 40, upIds: people.map((p) => p.teamMemberId), outIds: [] } }, people, new Date(), "https://example.test/");
    expect(postTextLength(full)).toBeLessThanOrEqual(POST_TEXT_MAX);
    expect(payloadText(full).match(/<:warlock_\S+ Abcdefghijkl\d+/g)).toHaveLength(40);
  });

  it("lists sign-ups by role, A to Z and escaped, leaving out a role with nobody", () => {
    const up = (key: string, name: string, role: "TANK" | "HEALER" | "DAMAGE", wowClass: RosterPerson["wowClass"] = "DRUID") => ({ key, name, role, wowClass });
    expect(signedUpText([])).toEqual([]);
    const three = [up("1", "Zed", "DAMAGE", "MAGE"), up("2", "[Bree](x)", "TANK"), up("3", "Ada", "DAMAGE", "ROGUE")];
    const plain = (lines: string[]) => lines.map((l) => l.replace(/<:(\w+?)_0123abcd:\d+>/g, "($1)"));
    expect(plain(signedUpText(three))).toEqual([expect.stringMatching(/^\(tank\) \(druid\) \\\[Bree/), "(dps) (rogue) Ada  (mage) Zed"]);
    expect(plain(signedUpCounts(three))).toEqual(["(tank) Tanks 1", "(dps) Damage 2"]);
    // Without class icons (no room, or someone has no class) names are kept apart by commas.
    expect(plain(signedUpText(three, { classes: false, signedUp: 20 }))[1]).toBe("(dps) Ada, Zed");
    expect(plain(signedUpText([...three, up("4", "Cal", "DAMAGE", null)]))[1]).toBe("(dps) (rogue) Ada, Cal, (mage) Zed");
    const many = Array.from({ length: SIGNED_UP_SHOWN + 3 }, (_, i) => up(String(i), `N${String(i).padStart(2, "0")}`, "HEALER"));
    expect(plain(signedUpText(many))[0]).toMatch(/^\(healer\) \(druid\) N00 .+ N19  and 3 more$/);
  });

  it("names roles in words when the emojis didn't load", async () => {
    await loadAppEmojis({ application: { emojis: { fetch: async () => new Map() } } } as never);
    const people = [{ key: "1", name: "Zed", role: "TANK" as const, wowClass: "MAGE" as const }, { key: "2", name: "Ada", role: "TANK" as const, wowClass: "MAGE" as const }];
    expect([...signedUpCounts(people), ...signedUpText(people)]).toEqual(["Tanks 2", "Tanks: Ada, Zed"]);
    await loadLongEmojis(readdirSync(EMOJI_DIR).filter((f) => f.endsWith(".png")).map((f) => f.replace(/\.png$/, "")));
  });

  it("groups who called out by class: one line a class, A to Z, the icon once, names A to Z with their marks", () => {
    const person = (n: number, name: string, wowClass: RosterPerson["wowClass"], role: "TANK" | "HEALER" | "DAMAGE"): RosterPerson => ({
      teamMemberId: id(200 + n), discordId: String(900000000000000200 + n), personId: "p", type: "RAIDER", name: `${name} Stone`, wowClass, role, spec: null, offRole: null, offSpec: null,
    });
    const people = [person(1, "Zed", "WARRIOR", "TANK"), person(2, "Bree", "PRIEST", "HEALER"), person(3, "Ada", "WARRIOR", "DAMAGE"), person(4, "Cal", "DRUID", "HEALER")];
    const lines = calledOutText(people, people.map((p) => p.teamMemberId)).split("\n");
    expect(lines[0]).toContain("CALLED OUT · 4");
    expect(lines.slice(1)).toEqual([
      "<:druid_0123abcd:1111111111111111111> Cal <:mark_healer_0123abcd:1111111111111111111>",
      "<:priest_0123abcd:1111111111111111111> Bree <:mark_healer_0123abcd:1111111111111111111>",
      "<:warrior_0123abcd:1111111111111111111> Ada <:mark_dps_0123abcd:1111111111111111111>, Zed <:mark_tank_0123abcd:1111111111111111111>",
    ]);
  });
});
