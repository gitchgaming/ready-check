import { createContext, useContext } from "react";
import type { LineupPerson, SpecRole } from "./api.js";
import { canGive } from "./buffList.js";
import type { BenchFilter } from "./sheet.js";
import { groupOf, type TokenGroup } from "./tierTokens.js";

// The one highlight on the lineup page (the owner: "only one thing on the page
// can ever provide highlights at any given time"). A buff pill, a tier token
// group, a raid card's role count or the Bench's filter lights the people it
// names, everywhere on the page: they blink once, then stay lit until it's
// pressed again or something else is lit. The Bench's role and class pills
// filter the Bench too; their filter stays when something else is lit, and
// only its light goes (UX, 2027-01-01).

export type LightOf = { kind: "buff"; id: string } | { kind: "token"; group: TokenGroup } | { kind: "role"; role: SpecRole } | { kind: "bench" };
/** A light and when it was lit, so the plates blink once each time. */
export type Light = LightOf & { n: number };

/** The Bench's filter: a role (or All) and a class. */
export type BenchPick = { filter: BenchFilter; cls: string | null };

/** Whether a light is this one (ignoring when it was lit). */
export function sameLight(a: Light | null, b: LightOf): boolean {
  if (!a || a.kind !== b.kind) return false;
  if (a.kind === "buff") return a.id === (b as { id: string }).id;
  if (a.kind === "token") return a.group === (b as { group: TokenGroup }).group;
  if (a.kind === "role") return a.role === (b as { role: SpecRole }).role;
  return true;
}

/**
 * Whether a light names this person. `played` is the spec and role of the
 * spot they're in, or, on the Bench, every spec and role they can play.
 */
export function lights(light: Light | null, bench: BenchPick, person: Pick<LineupPerson, "wowClass" | "state">, played: { specs: readonly (string | null)[]; roles: readonly (SpecRole | null)[] }): boolean {
  if (!light || person.state !== "IN") return false;
  switch (light.kind) {
    case "buff":
      return canGive(light.id, person.wowClass, played.specs);
    case "token":
      return groupOf(person.wowClass) === light.group;
    case "role":
      return played.roles.includes(light.role);
    case "bench":
      return (bench.filter === "ALL" || played.roles.includes(bench.filter)) && (!bench.cls || person.wowClass === bench.cls);
  }
}

export type HighlightValue = {
  light: Light | null;
  bench: BenchPick;
  /** Light this, or turn it off if it's already lit. */
  toggle: (l: LightOf) => void;
  /** How many tonight a buff could come from (the buff pills' labels). */
  count: (buffId: string) => number;
};

export const HighlightContext = createContext<HighlightValue | null>(null);
export const useHighlight = () => useContext(HighlightContext);

/**
 * The next light and Bench filter after pressing a Bench pill (UX): an
 * unfilled pill filters and lights those people; a filled one turns off, and
 * the Bench's light with it once nothing's filtered; All clears both.
 */
export function pressBench(light: Light | null, bench: BenchPick, press: { filter: BenchFilter } | { cls: string }, n: number): { light: Light | null; bench: BenchPick } {
  const onlyOff = (next: BenchPick) => ({ bench: next, light: light?.kind === "bench" && next.filter === "ALL" && !next.cls ? null : light });
  if ("filter" in press) {
    if (press.filter === "ALL") return onlyOff({ filter: "ALL", cls: null });
    if (bench.filter === press.filter) return onlyOff({ ...bench, filter: "ALL" });
    return { bench: { ...bench, filter: press.filter }, light: { kind: "bench", n } };
  }
  if (bench.cls === press.cls) return onlyOff({ ...bench, cls: null });
  return { bench: { ...bench, cls: press.cls }, light: { kind: "bench", n } };
}
