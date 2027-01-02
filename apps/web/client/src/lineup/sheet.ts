import { text } from "../text.js";
import { groupBuffs, raidBuffs, type BuffCount, type Played, type WowClass } from "./buffList.js";
import { isSub, SUB_GROUP, SUBS_MAX, type LineupCard, type LineupPerson, type LineupRaid, type SavedTo, type SpecRole, type Spot, type SpotSpec } from "./api.js";

// The lineup sheet's working state and every change an officer makes to it,
// as pure functions: Undo is a stack of earlier states, and the tests run
// them without a browser. The server checks every rule again on Save draft
// and Publish night. A person plays at most once per card (the raids of one
// instance tonight): placing them where they already are on that card moves
// them, and someone in the way swaps into the spot they left, or goes back to
// the Bench when they came from it.
//
// Subs are spots in group 0 (SUB_GROUP): the same moves place, swap and take
// them out, and they take the person's one place on the card. They never
// count: not the fill, roles, tokens or buffs.

export type Sheet = { spots: Spot[]; order: string[] };
export type At = { raidId: string; group: number; slot: number };
/** `blocked` is why nothing changed: someone saved to another copy of that raid (who's already saved). */
export type Change = { sheet: Sheet; label: string; blocked?: string; savedTo?: SavedTo };

/** The other copy of a raid someone is saved to this lockout, which keeps them out of this one. */
export const savedElsewhere = (p: Pick<LineupPerson, "saved"> | undefined, raid: Pick<LineupRaid, "id" | "instance"> | undefined) =>
  raid ? p?.saved.find((s) => s.instance === raid.instance && s.raidId !== raid.id) : undefined;

const T = text.lineup;

export const firstName = (p: Pick<LineupPerson, "name"> | undefined) => p?.name?.split(" ")[0] ?? T.noName;
export const same = (a: At, b: At) => a.raidId === b.raidId && a.group === b.group && a.slot === b.slot;
export const spotAt = (sheet: Sheet, at: At) => sheet.spots.find((s) => same(s, at));

/** Cards in the sheet's order: each card sits where its first raid is. */
export function orderedCards(cards: readonly LineupCard[], order: readonly string[]): LineupCard[] {
  const at = new Map(order.map((id, i) => [id, i]));
  const first = (c: LineupCard) => Math.min(...c.raidIds.map((id) => at.get(id) ?? Infinity));
  return cards.map((c, i) => ({ c, i })).sort((a, b) => first(a.c) - first(b.c) || a.i - b.i).map(({ c }) => c);
}

/** The order sent with a save: every card's raids, card after card. */
export const orderOf = (cards: readonly LineupCard[]) => cards.flatMap((c) => c.raidIds);

export const cardOfRaid = (cards: readonly LineupCard[], raidId: string) => cards.find((c) => c.raidIds.includes(raidId));

/** Someone's spot on a card, if any. */
export const spotOn = (sheet: Sheet, card: LineupCard, key: string) => sheet.spots.find((s) => s.key === key && card.raidIds.includes(s.raidId));

const raidName = (raids: readonly LineupRaid[], raidId: string) => raids.find((r) => r.id === raidId)?.name ?? "";

/** The spec someone would play: OS only when they have one. */
export const playable = (p: LineupPerson, spec: SpotSpec): SpotSpec => (spec === "OFF" && p.offSpec ? "OFF" : "MAIN");

/**
 * Puts someone in a spot. They leave any other spot on that card; someone
 * already in the spot swaps into the spot they left, or goes back to the
 * Bench. The spec carries over from where they were, unless one is given.
 */
export function place(sheet: Sheet, ctx: { cards: readonly LineupCard[]; raids: readonly LineupRaid[]; people: readonly LineupPerson[] }, key: string, at: At, spec?: SpotSpec): Change {
  const card = cardOfRaid(ctx.cards, at.raidId);
  if (!card) return { sheet, label: "" };
  const from = spotOn(sheet, card, key);
  const there = spotAt(sheet, at);
  const person = ctx.people.find((p) => p.key === key);
  if (!person) return { sheet, label: "" };
  if (there?.key === key) return { sheet, label: "" };
  // Someone no longer in keeps only the raid they were saved in; the save would refuse them anywhere else.
  const isIn = (k: string) => ctx.people.find((p) => p.key === k)?.state === "IN";
  if (!isIn(key) && at.raidId !== from?.raidId) return { sheet, label: "" };
  const name = (k: string) => firstName(ctx.people.find((p) => p.key === k));
  // Saved to another copy of this raid: the game won't let them in, here or swapped into their old raid.
  const raidOf = (id: string) => ctx.raids.find((r) => r.id === id);
  const keptOut = at.raidId !== from?.raidId ? savedElsewhere(person, raidOf(at.raidId)) : undefined;
  if (keptOut) return { sheet, label: "", blocked: T.savedBlocked(name(key), keptOut.raidName), savedTo: keptOut };
  const swapped = there && from && there.raidId !== from.raidId ? ctx.people.find((p) => p.key === there.key) : undefined;
  const swapOut = swapped ? savedElsewhere(swapped, raidOf(from!.raidId)) : undefined;
  if (swapOut) return { sheet, label: "", blocked: T.savedBlocked(name(there!.key), swapOut.raidName), savedTo: swapOut };
  let spots = sheet.spots.filter((s) => s !== from && s !== there);
  spots = [...spots, { ...at, key, spec: playable(person, spec ?? from?.spec ?? "MAIN") }];
  let label: string;
  // Someone no longer in leaves rather than take the mover's old place: on another raid, or as a sub.
  if (there && from && !isIn(there.key) && (there.raidId !== from.raidId || isSub(from))) label = T.step.inFor(name(key), name(there.key));
  else if (there && from) {
    spots.push({ ...there, raidId: from.raidId, group: from.group, slot: from.slot });
    // A sub swapped in for someone placed: the one placed becomes the sub.
    label = isSub(from) && !isSub(at) && from.raidId === at.raidId ? T.step.subIn(name(key), name(there.key)) : T.step.swapPlaces(name(key), name(there.key));
  } else if (there) label = (isIn(there.key) ? T.step.swap : T.step.inFor)(name(key), name(there.key));
  else if (from) label = T.step.move(name(key), raidName(ctx.raids, at.raidId), at.group);
  else label = T.step.place(name(key), raidName(ctx.raids, at.raidId), at.group);
  return { sheet: { ...sheet, spots }, label };
}

export function takeOut(sheet: Sheet, ctx: { cards: readonly LineupCard[]; people: readonly LineupPerson[] }, spot: Spot): Change {
  const card = cardOfRaid(ctx.cards, spot.raidId);
  return { sheet: { ...sheet, spots: sheet.spots.filter((s) => !same(s, spot)) }, label: T.step.takeOut(firstName(ctx.people.find((p) => p.key === spot.key)), card?.short ?? "") };
}

/** Plays a placed spot's MS or OS. */
export function setSpec(sheet: Sheet, people: readonly LineupPerson[], spot: Spot, spec: SpotSpec): Change {
  const p = people.find((x) => x.key === spot.key);
  const next = p ? playable(p, spec) : "MAIN";
  if (!p || next === spot.spec) return { sheet, label: "" };
  const spots = sheet.spots.map((s) => (same(s, spot) ? { ...s, spec: next } : s));
  return { sheet: { ...sheet, spots }, label: T.step.spec(firstName(p), (next === "OFF" ? p.offSpec : p.spec) ?? "") };
}

/** Moves a card up or down the night. */
export function moveCard(sheet: Sheet, cards: readonly LineupCard[], key: string, by: -1 | 1): Change {
  const list = orderedCards(cards, sheet.order);
  const i = list.findIndex((c) => c.key === key);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return { sheet, label: "" };
  const next = [...list];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return { sheet: { ...sheet, order: orderOf(next) }, label: T.step.order };
}

const inTonight = (people: readonly LineupPerson[]) => new Set(people.filter((p) => p.state === "IN").map((p) => p.key));

/**
 * Fill from the card above: its raids' groups, in order, go into this card's
 * raids group after group (a 40's groups 1 to 4 fill the first 20 and 5 to 8
 * the second; a 20's halves fill two 10s). Only people still in and not on
 * this card already are copied, each playing the same spec, into open spots.
 * (The split is the spec's; the boards mark it "To confirm".)
 */
/**
 * Fill is offered from a 40 onto a card of 20s or 40s (the owner, 2027-01-01):
 * a 40's groups split into two 20s. A 10 never offers it, where it does little.
 */
export function fillOffered(raids: readonly LineupRaid[], from: LineupCard | undefined, to: LineupCard): boolean {
  if (!from) return false;
  const size = (c: LineupCard) => Math.min(...c.raidIds.map((id) => raids.find((r) => r.id === id)?.size ?? 0));
  return size(from) >= 40 && size(to) > 10;
}

export function fill(sheet: Sheet, ctx: { raids: readonly LineupRaid[]; people: readonly LineupPerson[] }, from: LineupCard, to: LineupCard): Change {
  const raid = (id: string) => ctx.raids.find((r) => r.id === id)!;
  const groups: Spot[][] = [];
  for (const id of from.raidIds) for (let g = 1; g <= raid(id).groups; g++) groups.push(sheet.spots.filter((s) => s.raidId === id && s.group === g).sort((a, b) => a.slot - b.slot));
  const here = inTonight(ctx.people);
  const taken = new Set(sheet.spots.filter((s) => to.raidIds.includes(s.raidId)).map((s) => s.key));
  const added: Spot[] = [];
  let skipped = 0;
  let next = 0;
  for (const id of to.raidIds)
    for (let g = 1; g <= raid(id).groups; g++) {
      const group = (groups[next++] ?? []).filter((s) => here.has(s.key) && !taken.has(s.key));
      // Someone saved to another copy of this raid stays out; the line says how many.
      const kept = group.filter((s) => savedElsewhere(ctx.people.find((p) => p.key === s.key), raid(id)));
      skipped += kept.length;
      for (const s of kept) group.splice(group.indexOf(s), 1);
      const open = [1, 2, 3, 4, 5].filter((slot) => !spotAt(sheet, { raidId: id, group: g, slot }));
      group.slice(0, open.length).forEach((s, i) => {
        added.push({ raidId: id, group: g, slot: open[i]!, key: s.key, spec: s.spec });
        taken.add(s.key);
      });
    }
  return { sheet: { ...sheet, spots: [...sheet.spots, ...added] }, label: skipped ? `${T.step.fill(to.short, from.short)}. ${T.step.fillSkipped(skipped)}` : T.step.fill(to.short, from.short) };
}

export type BenchFilter = "ALL" | SpecRole;

/** A person's rank for sorting: Raiders (the guild leader and officers among them), Trials, then Freelancers (the owner). */
const rankOf = (p: LineupPerson) => (p.lead || p.type === "RAIDER" ? 0 : p.type === "TRIAL" ? 1 : 2);

/** The Bench's order in each role: rank, then class (as the class pills, A to Z), then name (the owner). */
export const benchOrder = (a: LineupPerson, b: LineupPerson) =>
  rankOf(a) - rankOf(b) || (a.wowClass ?? "~").localeCompare(b.wowClass ?? "~") || (a.name ?? "").localeCompare(b.name ?? "");

/** Who's on the Bench for a card: in tonight, with no spot on it; by role, MS first, then those who can play it as OS. */
export function bench(sheet: Sheet, people: readonly LineupPerson[], card: LineupCard, filter: BenchFilter, cls: string | null = null) {
  const free0 = people.filter((p) => p.state === "IN" && !spotOn(sheet, card, p.key)).sort(benchOrder);
  // Saved to another copy of every raid on this card: folded at the bottom, and they can't be placed here.
  const keptOut = (p: LineupPerson) => card.raidIds.every((id) => p.saved.some((s) => s.raidId !== id && s.instance === card.instance));
  const saved = free0.filter(keptOut);
  const everyone = free0.filter((p) => !keptOut(p));
  // A class pill narrows the roles' list; each class's count follows the role picked (MS or OS), so Healers + Priest counts priest healers.
  const plays = (p: LineupPerson) => filter === "ALL" || p.role === filter || p.offRole === filter;
  const classCounts = new Map<string, number>();
  for (const p of everyone) if (p.wowClass && plays(p)) classCounts.set(p.wowClass, (classCounts.get(p.wowClass) ?? 0) + 1);
  const free = cls ? everyone.filter((p) => p.wowClass === cls) : everyone;
  const roles: SpecRole[] = filter === "ALL" ? ["TANK", "HEALER", "DAMAGE"] : [filter];
  return {
    total: everyone.length,
    saved,
    classCounts,
    groups: roles.flatMap((role) => {
      const ms = free.filter((p) => p.role === role);
      const os = filter === "ALL" ? [] : free.filter((p) => p.role !== role && p.offRole === role);
      return [
        { role, os: false, people: ms },
        ...(os.length ? [{ role, os: true, people: os }] : []),
      ].filter((g) => g.people.length > 0 || (!g.os && filter !== "ALL"));
    }),
    counts: { ALL: free.length, TANK: free.filter((p) => p.role === "TANK").length, HEALER: free.filter((p) => p.role === "HEALER").length, DAMAGE: free.filter((p) => p.role === "DAMAGE").length },
  };
}

/** The role a spot plays. */
export const roleIn = (p: LineupPerson, spot: Pick<Spot, "spec">): SpecRole => (spot.spec === "OFF" && p.offRole ? p.offRole : p.role);
export const specIn = (p: LineupPerson, spot: Pick<Spot, "spec">): string | null => (spot.spec === "OFF" && p.offSpec ? p.offSpec : p.spec);

/**
 * A spot's person when they count: not a sub, in tonight, and not saved to
 * another copy of its raid (the game won't let them in; who's already saved).
 */
export const counted = (people: readonly LineupPerson[], s: Spot, raids: readonly Pick<LineupRaid, "id" | "instance">[] = []) => {
  if (isSub(s)) return undefined;
  const p = people.find((x) => x.key === s.key);
  if (!p || p.state !== "IN") return undefined;
  return savedElsewhere(p, raids.find((r) => r.id === s.raidId)) ? undefined : p;
};

/** A raid's spots, subs included, whose person is saved to another copy of it: they don't count, and Publish and Lock in refuse them. */
export const keptOutSpots = (sheet: Sheet, people: readonly LineupPerson[], raid: Pick<LineupRaid, "id" | "instance">): Spot[] =>
  sheet.spots.filter((s) => s.raidId === raid.id && savedElsewhere(people.find((p) => p.key === s.key), raid));

/** Takes out everyone placed in a raid who's saved to another copy of it. */
export function takeOutSaved(sheet: Sheet, people: readonly LineupPerson[], raid: LineupRaid): Change {
  const out = keptOutSpots(sheet, people, raid);
  if (out.length === 0) return { sheet, label: "" };
  return { sheet: { ...sheet, spots: sheet.spots.filter((s) => !out.includes(s)) }, label: T.step.takeOutSaved(out.length, raid.name) };
}

/** Role counts of some spots, from the spec each plays; those not in tonight don't count. */
export function roleCounts(spots: readonly Spot[], people: readonly LineupPerson[], raids: readonly Pick<LineupRaid, "id" | "instance">[] = []): Record<SpecRole, number> {
  const counts: Record<SpecRole, number> = { TANK: 0, HEALER: 0, DAMAGE: 0 };
  for (const s of spots) {
    const p = counted(people, s, raids);
    if (p) counts[roleIn(p, s)]++;
  }
  return counts;
}

/** A card's chip: placed (counted) against its raids' sizes, who's left on its bench, and how many play an OS. */
export function cardFill(sheet: Sheet, ctx: { raids: readonly LineupRaid[]; people: readonly LineupPerson[] }, card: LineupCard) {
  const spots = sheet.spots.filter((s) => card.raidIds.includes(s.raidId));
  const placed = spots.filter((s) => counted(ctx.people, s, ctx.raids)).length;
  const size = card.raidIds.reduce((n, id) => n + (ctx.raids.find((r) => r.id === id)?.size ?? 0), 0);
  const bench = ctx.people.filter((p) => p.state === "IN" && !spots.some((s) => s.key === p.key)).length;
  const off = spots.filter((s) => s.spec === "OFF" && counted(ctx.people, s, ctx.raids)).length;
  return { placed, size, bench, off };
}

/** "In tonight on MS: 4 tanks · …": the card bar's supply line. */
export function supply(people: readonly LineupPerson[]) {
  const here = people.filter((p) => p.state === "IN");
  const main = (r: SpecRole) => here.filter((p) => p.role === r).length;
  const can = (r: SpecRole) => here.filter((p) => p.role === r || p.offRole === r).length;
  return { tanks: main("TANK"), healers: main("HEALER"), damage: main("DAMAGE"), canTank: can("TANK"), canHeal: can("HEALER") };
}

const played = (people: readonly LineupPerson[], spots: readonly Spot[], raids: readonly LineupRaid[]): Played[] =>
  spots.flatMap((s) => {
    const p = counted(people, s, raids);
    return p ? [{ name: firstName(p), wowClass: p.wowClass as WowClass | null, spec: specIn(p, s) ?? "", group: s.group, key: p.key }] : [];
  });

/** A raid's buffs: what it's missing, what it has, and each group's own. */
export function buffsOf(sheet: Sheet, people: readonly LineupPerson[], raid: LineupRaid) {
  const spots = sheet.spots.filter((s) => s.raidId === raid.id);
  const all = played(people, spots, [raid]);
  const groups: BuffCount[][] = [];
  for (let g = 1; g <= raid.groups; g++) groups.push(groupBuffs(all.filter((p) => p.group === g)));
  return { ...raidBuffs(all), groups, placed: all.length };
}

/** Spots a card clashes on: someone twice on one card (an old save, or a renumbered night). */
/** Who's twice on one card: with `card`, only on that card (a clash on another card is that card's to mark). */
export function clashes(sheet: Sheet, cards: readonly LineupCard[], card?: LineupCard): Set<string> {
  const seen = new Map<string, number>();
  for (const s of sheet.spots) {
    const on = cardOfRaid(cards, s.raidId)?.key;
    if (card && on !== card.key) continue;
    const k = `${on}:${s.key}`;
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  return new Set([...seen].filter(([, n]) => n > 1).map(([k]) => k.split(":")[1]!));
}

/** Where a clashing person's other spot on this card is, for their plate: "Also in Hyjal Summit 2". */
export function alsoIn(sheet: Sheet, raids: readonly LineupRaid[], cards: readonly LineupCard[], at: At, key: string): string {
  const card = cardOfRaid(cards, at.raidId);
  const other = sheet.spots.find((s) => s.key === key && !(s.raidId === at.raidId && s.group === at.group && s.slot === at.slot) && cardOfRaid(cards, s.raidId)?.key === card?.key);
  if (!other) return T.plateClash(null, 0);
  if (other.raidId === at.raidId) return T.plateClash(null, other.group);
  // "Hyjal 2", as the phone's raid tabs say it, so it fits on a plate.
  const name = raidName(raids, other.raidId);
  const n = / (\d+)$/.exec(name)?.[1];
  return T.plateClash(card && n ? `${card.short.split(" ")[0]} ${n}` : name, other.group);
}

/** Where else someone plays tonight, for the selection box: "Onyxia's Lair, group 2". */
export function elsewhere(sheet: Sheet, raids: readonly LineupRaid[], cards: readonly LineupCard[], key: string, card: LineupCard): string[] {
  return orderedCards(cards, sheet.order)
    .filter((c) => c.key !== card.key)
    .flatMap((c) => {
      const s = spotOn(sheet, c, key);
      return s ? [T.where(raidName(raids, s.raidId), s.group)] : [];
    });
}

/** Whether two sheets say the same (unsaved changes). */
export function sameSheet(a: Sheet, b: Sheet): boolean {
  if (a.order.join() !== b.order.join() || a.spots.length !== b.spots.length) return false;
  const key = (s: Spot) => `${s.raidId}:${s.group}:${s.slot}:${s.key}:${s.spec}`;
  const bs = new Set(b.spots.map(key));
  return a.spots.every((s) => bs.has(key(s)));
}

/** A raid's subs, in their order. */
export const subsOf = (sheet: Sheet, raidId: string): Spot[] => sheet.spots.filter((s) => s.raidId === raidId && isSub(s)).sort((a, b) => a.slot - b.slot);

/** Where the next sub goes: the first free place in the list, if there's room. */
export const nextSubSlot = (sheet: Sheet, raidId: string): number | undefined =>
  Array.from({ length: SUBS_MAX }, (_, i) => i + 1).find((slot) => !spotAt(sheet, { raidId, group: SUB_GROUP, slot }));

/** The first open spot of a group, if any. */
export const openSlot = (sheet: Sheet, raidId: string, group: number): number | undefined => [1, 2, 3, 4, 5].find((slot) => !spotAt(sheet, { raidId, group, slot }));

/** A saved raid's short name for a plate, as the phone's tabs say it: "Hyjal 2" (another team's raid keeps only its number). */
export function savedShortName(saved: SavedTo, cards: readonly LineupCard[]): string {
  const card = cards.find((c) => c.instance === saved.instance);
  const own = saved.raidName.split(" · ")[0]!;
  if (!card || !own.startsWith(card.name)) return own;
  return `${card.short.split(" ")[0]}${own.slice(card.name.length)}`;
}
