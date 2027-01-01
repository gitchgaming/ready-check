// Tier 1 tokens in WoW Forever's raids, for the raid cards' token line: which
// slots each raid drops, and which classes share each token. Source: Wowhead's
// Forever database and its Tier Set overview (patch 1.60.1, checked
// 2027-01-01; the "Tier 1 tokens in our raids" research doc has every row with
// its boss, drop counts and links). Bosses stay off the page for now (the
// owner), so they aren't here. When a new tier or raid arrives, add its rows
// here (a test pins every row, so update it too).
//
// Every token comes in three versions, one per group, and each group's
// classes are the same for every slot, so a raid's contest is one count per
// group: who placed in that raid can use it. The token follows the class, so
// specs and off-specs don't matter.

import type { WowClass } from "./buffList.js";

export type TokenGroup = "HARBINGER" | "SENTINEL" | "WARDEN";
export const TOKEN_GROUPS: readonly TokenGroup[] = ["HARBINGER", "SENTINEL", "WARDEN"];

export const GROUP_CLASSES: Record<TokenGroup, readonly WowClass[]> = {
  HARBINGER: ["WARRIOR", "SHAMAN", "WARLOCK"],
  SENTINEL: ["PALADIN", "ROGUE", "PRIEST"],
  WARDEN: ["HUNTER", "MAGE", "DRUID"],
};

export type TokenSlot = "HEAD" | "SHOULDERS" | "CHEST" | "HANDS" | "LEGS" | "FEET";

/** The slots each raid's tokens are for, in the game's slot order. A raid with none isn't listed. */
export const RAID_TOKENS: Record<string, readonly TokenSlot[]> = {
  ONY: ["HEAD"],
  HYJAL: ["SHOULDERS", "CHEST", "FEET"],
  BARROW: ["HANDS", "LEGS"],
};

export const tokenSlots = (instance: string): readonly TokenSlot[] => (Object.hasOwn(RAID_TOKENS, instance) ? RAID_TOKENS[instance]! : []);

/** The group whose token a class uses; every class has one. */
export function groupOf(wowClass: string | null | undefined): TokenGroup | null {
  if (!wowClass) return null;
  return TOKEN_GROUPS.find((g) => (GROUP_CLASSES[g] as readonly string[]).includes(wowClass)) ?? null;
}

export type TokenCount = { group: TokenGroup; count: number; byClass: { wowClass: WowClass; count: number }[]; most: boolean };

/**
 * Each group's count among the classes given (one per person placed in the
 * raid and in it), with its classes' own counts for the hover. `most` marks
 * the biggest group, ties included, and nothing when nobody's counted.
 */
export function tokenCounts(classes: readonly (string | null | undefined)[]): TokenCount[] {
  const counts = TOKEN_GROUPS.map((group) => {
    const byClass = GROUP_CLASSES[group].map((wowClass) => ({ wowClass, count: classes.filter((c) => c === wowClass).length }));
    return { group, count: byClass.reduce((n, c) => n + c.count, 0), byClass, most: false };
  });
  const top = Math.max(...counts.map((c) => c.count));
  if (top > 0) for (const c of counts) c.most = c.count === top;
  return counts;
}
