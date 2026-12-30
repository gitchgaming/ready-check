import { text } from "../text.js";

// The lineup sheet's state and every change an officer makes to it, as pure
// functions, so Undo is a stack of earlier states and a test can run them.
// The server checks every rule again on Save draft and Publish night.

export type SpecRole = "TANK" | "HEALER" | "DAMAGE";
export type SpecPick = { spec: string; role: SpecRole };

export type Person = {
  teamMemberId: string;
  name: string;
  firstName: string;
  wowClass: string | null;
  type: string;
  main: SpecPick | null;
  off: SpecPick | null;
  state: "IN" | "OUT" | "GONE";
  attendance?: { sat: number; lastSat: string | null; noShows: number; lastNoShow: string | null; calledOut: number };
};

export type Raid = { id: string; instance: string; instanceName: string; size: number; name: string; label: string; title: string | null; cancelled: boolean };

export type Spot = { raidId: string; group: number; slot: number; teamMemberId: string; spec: string; offSpec: boolean };

export type SheetData = {
  night: { id: string; teamId: string; teamName: string; guildId: string; startsAt: string; endsAt: string; timezone: string; kind: "MANDATORY" | "OFF_NIGHT"; cancelled: boolean };
  version: number;
  order: string[];
  raids: Raid[];
  people: Person[];
  spots: Spot[];
  published: { at: string; by: string | null; changedSince: boolean } | null;
  postsAt: string;
  savedAt: string | null;
};

export type Sheet = { spots: Spot[]; order: string[] };
export type Step = { before: Sheet; label: string };

const T = text.lineup;

/** The spec someone plays: their main unless asked for the off-spec they have. */
export function specFor(p: Person, off: boolean): SpecPick | null {
  if (off && p.off) return p.off;
  return p.main ?? p.off;
}

export const roleOf = (p: Person, spec: string): SpecRole => (p.off?.spec === spec ? p.off.role : (p.main?.role ?? "DAMAGE"));

export const instanceOf = (raids: readonly Raid[], raidId: string) => raids.find((r) => r.id === raidId)?.instance;

/** Someone's spot in one instance tonight, if any. */
export function spotIn(sheet: Sheet, raids: readonly Raid[], instance: string, teamMemberId: string): Spot | undefined {
  return sheet.spots.find((s) => s.teamMemberId === teamMemberId && instanceOf(raids, s.raidId) === instance);
}

export const spotAt = (sheet: Sheet, raidId: string, group: number, slot: number) => sheet.spots.find((s) => s.raidId === raidId && s.group === group && s.slot === slot);

const raidName = (raids: readonly Raid[], raidId: string) => raids.find((r) => r.id === raidId)?.name ?? "";

/**
 * Puts someone in a spot, playing `spec`. They leave any other spot in that
 * instance (one per instance). Someone already there swaps into the spot
 * they left, or goes back to the Bench.
 */
export function place(sheet: Sheet, raids: readonly Raid[], people: readonly Person[], who: { teamMemberId: string; spec: string; offSpec: boolean }, at: { raidId: string; group: number; slot: number }): { sheet: Sheet; label: string } {
  const instance = instanceOf(raids, at.raidId)!;
  const from = spotIn(sheet, raids, instance, who.teamMemberId);
  const there = spotAt(sheet, at.raidId, at.group, at.slot);
  const name = (id: string) => people.find((p) => p.teamMemberId === id)?.firstName ?? "";
  if (there?.teamMemberId === who.teamMemberId) return { sheet, label: "" };
  let spots = sheet.spots.filter((s) => s !== from && s !== there);
  spots = [...spots, { ...at, teamMemberId: who.teamMemberId, spec: who.spec, offSpec: who.offSpec }];
  if (there && from) spots.push({ ...there, raidId: from.raidId, group: from.group, slot: from.slot });
  const label = there ? T.stepSwap(name(who.teamMemberId), name(there.teamMemberId)) : T.stepPlace(name(who.teamMemberId), raidName(raids, at.raidId), at.group);
  return { sheet: { ...sheet, spots }, label };
}

export function takeOut(sheet: Sheet, raids: readonly Raid[], people: readonly Person[], spot: Spot): { sheet: Sheet; label: string } {
  const name = people.find((p) => p.teamMemberId === spot.teamMemberId)?.firstName ?? "";
  const inst = raids.find((r) => r.id === spot.raidId)?.instanceName ?? "";
  return { sheet: { ...sheet, spots: sheet.spots.filter((s) => s !== spot) }, label: T.stepTakeOut(name, inst) };
}

/** Flips a placed spot between MS and OS. */
export function flip(sheet: Sheet, people: readonly Person[], spot: Spot): { sheet: Sheet; label: string } {
  const p = people.find((x) => x.teamMemberId === spot.teamMemberId);
  if (!p?.off || !p.main) return { sheet, label: "" };
  const next = spot.offSpec ? p.main : p.off;
  const spots = sheet.spots.map((s) => (s === spot ? { ...s, spec: next.spec, offSpec: !spot.offSpec } : s));
  return { sheet: { ...sheet, spots }, label: T.stepFlip(p.firstName, next.spec) };
}

/** The instance before this one tonight, for Fill from. */
export function previousInstance(order: readonly string[], instance: string): string | undefined {
  const i = order.indexOf(instance);
  return i > 0 ? order[i - 1] : undefined;
}

/**
 * Fill from the card above: the source instance's groups, in order across
 * its raids, go into this instance's raids, group after group. A 40's groups
 * 1 to 4 fill the first 20 and 5 to 8 the second; each 20's halves fill two
 * 10s. Only people still in tonight are copied, each playing the same spec.
 * (The split is the spec's; the boards still mark it "To confirm".)
 */
export function fill(sheet: Sheet, raids: readonly Raid[], people: readonly Person[], from: string, to: string): { sheet: Sheet; label: string } {
  const source = raids.filter((r) => r.instance === from && !r.cancelled);
  const target = raids.filter((r) => r.instance === to && !r.cancelled);
  const groups: Spot[][] = [];
  for (const r of source)
    for (let g = 1; g <= r.size / 5; g++) groups.push(sheet.spots.filter((s) => s.raidId === r.id && s.group === g).sort((a, b) => a.slot - b.slot));
  const inTonight = new Set(people.filter((p) => p.state === "IN").map((p) => p.teamMemberId));
  const added: Spot[] = [];
  let next = 0;
  for (const r of target)
    for (let g = 1; g <= r.size / 5; g++) {
      const group = groups[next++] ?? [];
      group.filter((s) => inTonight.has(s.teamMemberId)).forEach((s, i) => added.push({ ...s, raidId: r.id, group: g, slot: i + 1 }));
    }
  const name = (code: string) => raids.find((r) => r.instance === code)?.instanceName ?? code;
  return { sheet: { ...sheet, spots: [...sheet.spots, ...added] }, label: T.stepFill(name(to), name(from)) };
}

export function moveInstance(sheet: Sheet, instance: string, by: -1 | 1): Sheet {
  const order = [...sheet.order];
  const i = order.indexOf(instance);
  const j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return sheet;
  [order[i], order[j]] = [order[j]!, order[i]!];
  return { ...sheet, order };
}

/** Who's on the Bench for an instance: in tonight, with no spot in any of its raids. */
export function bench(sheet: Sheet, raids: readonly Raid[], people: readonly Person[], instance: string): Person[] {
  return people.filter((p) => p.state === "IN" && !spotIn(sheet, raids, instance, p.teamMemberId));
}

/** Role counts of a set of spots, from the spec played. */
export function roleCounts(spots: readonly Spot[], people: readonly Person[]): Record<SpecRole, number> {
  const counts: Record<SpecRole, number> = { TANK: 0, HEALER: 0, DAMAGE: 0 };
  for (const s of spots) {
    const p = people.find((x) => x.teamMemberId === s.teamMemberId);
    if (p && p.state === "IN") counts[roleOf(p, s.spec)]++;
  }
  return counts;
}

/** "In tonight on main spec: 4 tanks · …; Can tank 10 · Can heal 15": the instance bar's supply line. */
export function supply(people: readonly Person[]) {
  const inTonight = people.filter((p) => p.state === "IN");
  const main = (r: SpecRole) => inTonight.filter((p) => p.main?.role === r).length;
  const can = (r: SpecRole) => inTonight.filter((p) => p.main?.role === r || p.off?.role === r).length;
  return { tanks: main("TANK"), healers: main("HEALER"), damage: main("DAMAGE"), canTank: can("TANK"), canHeal: can("HEALER") };
}

/** A card per instance, in the night's order. */
export function cards(order: readonly string[], raids: readonly Raid[]) {
  return order.map((instance) => ({ instance, raids: raids.filter((r) => r.instance === instance), name: raids.find((r) => r.instance === instance)?.instanceName ?? instance }));
}

/** What gets sent to the server. */
export const toSave = (sheet: Sheet) => ({ order: sheet.order, spots: sheet.spots.map(({ raidId, group, slot, teamMemberId, spec }) => ({ raidId, group, slot, teamMemberId, spec })) });
