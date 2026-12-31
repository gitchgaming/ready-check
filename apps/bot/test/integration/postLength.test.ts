// The schedule post at its biggest, with every icon as long as Discord
// writes it (owner, 2026-12-30: role marks for damage dealers too): 12 raids
// with the longest titles on every night, and a long Called out list, still
// within Discord's 4,000 characters of text in one message.
import { readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMOJI_DIR, loadAppEmojis } from "@ready-check/core/emojis.js";
import type { NightFreelancer, RosterPerson } from "@ready-check/core/nightRoster.js";
import { CALLED_OUT_SHOWN, POST_TEXT_MAX, calledOutText, drawSchedulePost, postTextLength } from "../../src/lib/schedulePosts.js";
import { payloadText } from "../../../../test/discord.js";
import { type SchedulePostState } from "@ready-check/core/schedulePost.js";

/** Every image's emoji, as long as Discord's markup gets: <:name_hash8:19-digit id>. */
async function loadLongEmojis(names: string[]) {
  const emojis = new Map(names.map((n, i) => [String(i), { name: `${n}_0123abcd`, toString: () => `<:${n}_0123abcd:${"1".repeat(19)}>` }]));
  await loadAppEmojis({ application: { emojis: { fetch: async () => emojis } } } as never);
}

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TWELVE = Array.from({ length: 12 }, (_, i) => ({ instance: i % 3 === 0 ? "ONY" : i % 3 === 1 ? "HYJAL" : "BARROW", size: [40, 20, 10][i % 3]!, title: `Group ${String(i + 1).padStart(2, "0")} ${"x".repeat(31)}`, number: null, cancelled: false, movedFrom: new Date("2026-12-30T02:00:00Z"), down: 12, bosses: 13 }));

/** Every component in a payload, nested ones included (Discord counts them all, up to 40). */
function componentCount(payload: unknown): number {
  let n = 0;
  const walk = (v: unknown, inComponents: boolean) => {
    if (Array.isArray(v)) return v.forEach((x) => walk(x, inComponents));
    if (!v || typeof v !== "object") return;
    const o = (typeof (v as { toJSON?: () => unknown }).toJSON === "function" ? (v as { toJSON: () => unknown }).toJSON() : v) as Record<string, unknown>;
    if (inComponents && typeof o.type === "number") n++;
    for (const [k, x] of Object.entries(o)) walk(x, inComponents || k === "components" || k === "accessory");
  };
  walk(payload, false);
  return n;
}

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
