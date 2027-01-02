import type { LineupPerson, SpecRole } from "./api.js";
import { canGive } from "./buffList.js";
import type { BenchFilter } from "./sheet.js";
import { groupOf, type TokenGroup } from "./tierTokens.js";

// The one highlight on the lineup page (the owner: "only one thing on the page
// can ever provide highlights at any given time"). A buff pill, a tier token
// group, a raid card's role count or the Bench's filter lights the people it
// names, everywhere on the page: a moving ring on them and everyone else
// dimmed (styles.css), until it's pressed again or something else is lit. The Bench's role and class pills
// filter the Bench too; their filter stays when something else is lit, and
// only its light goes (UX, 2027-01-01).
//
// The rules, without React, so the tests' type check never pulls in React's
// DOM stubs (they shadow the e2e specs' HTMLElement); the context is in
// highlight.ts.

export type LightOf = { kind: "buff"; id: string } | { kind: "token"; group: TokenGroup } | { kind: "role"; role: SpecRole } | { kind: "bench" };
/** A light and when it was lit. */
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

/** The role a light names: a raid's role count, or the Bench's role filter (its class too, if one's picked). */
function litRole(light: Light | null, bench: BenchPick, person: Pick<LineupPerson, "wowClass">): SpecRole | null {
  if (light?.kind === "role") return light.role;
  if (light?.kind === "bench" && bench.filter !== "ALL" && (!bench.cls || person.wowClass === bench.cls)) return bench.filter;
  return null;
}

/**
 * Under a lit role, the badge that would play it for someone whose spot (or,
 * on the Bench, their MS) doesn't: their OS badge, or their MS badge while
 * they play their OS. That badge alone wears the moving ring and they aren't
 * dimmed (the owner's pick, option B, 2027-01-01). Someone already playing
 * the role, or whose both specs play it, gets the plate's ring instead: null.
 */
export function badgeLit(light: Light | null, bench: BenchPick, person: Pick<LineupPerson, "wowClass" | "state" | "role" | "offRole">, playing: "MAIN" | "OFF"): "MAIN" | "OFF" | null {
  const role = litRole(light, bench, person);
  if (!role || person.state !== "IN") return null;
  const os = playing === "OFF" && !!person.offRole;
  const here = os ? person.offRole : person.role;
  const other = os ? person.role : person.offRole;
  if (here === role || other !== role) return null;
  return os ? "MAIN" : "OFF";
}
