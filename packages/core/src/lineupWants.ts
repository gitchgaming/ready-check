import type { SpecRole, WowClass } from "./generated/prisma/client.js";
import { SPECS } from "./specs.js";

// What an open spot in a lineup wants (LineupWant): the specs that would fit
// there, each as "CLASS:Spec" ("PRIEST:Holy", "DRUID:Feral (bear)"), or only
// "ANY" when any warm body will do. A spot with no want reads "Open". Wants
// are drawn, on the sheet and on Discord, from wantSummary: a role whose every
// spec is wanted reads as "any healer", the rest spec by spec.

export const WANT_ANY = "ANY";

const ROLES: readonly SpecRole[] = ["TANK", "HEALER", "DAMAGE"];

/** Every spec a spot can want, in the pick list's order: tanks, healers, damage, then class and spec A to Z. */
export const WANTABLE: readonly { key: string; wowClass: WowClass; spec: string; role: SpecRole }[] = ROLES.flatMap((role) =>
  (Object.keys(SPECS) as WowClass[])
    .sort()
    .flatMap((wowClass) => SPECS[wowClass].filter((s) => s.role === role).map((s) => ({ key: `${wowClass}:${s.spec}`, wowClass, spec: s.spec, role }))),
);
const ORDER = new Map(WANTABLE.map((w, i) => [w.key, i]));

/** The most wanted entries one spot may hold: every spec there is (lineup_want_specs allows 40). */
export const WANTS_MAX = WANTABLE.length;

/**
 * A want as stored: known specs once each in the list's order, or ["ANY"]
 * when Any is among them (Any stands alone). Null when nothing is left:
 * then the spot has no want. Unknown entries make the whole want unreadable.
 */
export function cleanWant(raw: unknown): string[] | null | "bad" {
  if (!Array.isArray(raw) || raw.length > WANTS_MAX + 1) return "bad";
  if (raw.some((x) => typeof x !== "string" || (x !== WANT_ANY && !ORDER.has(x)))) return "bad";
  if (raw.includes(WANT_ANY)) return [WANT_ANY];
  const keys = [...new Set(raw as string[])].sort((a, b) => ORDER.get(a)! - ORDER.get(b)!);
  return keys.length ? keys : null;
}

/** A stored want read defensively: anything unknown is left out. */
export function storedWant(specs: readonly string[]): string[] | null {
  const ok = cleanWant(specs.filter((s) => s === WANT_ANY || ORDER.has(s)));
  return ok === "bad" ? null : ok;
}

export type WantPart =
  /** Anyone will do. */
  | { kind: "any" }
  /** Every spec of a role. */
  | { kind: "role"; role: SpecRole }
  | { kind: "spec"; wowClass: WowClass; spec: string; role: SpecRole };

/** How a want reads: Any alone, else each role whose every spec is wanted as one part, then the other specs. */
export function wantSummary(specs: readonly string[]): WantPart[] {
  if (specs.includes(WANT_ANY)) return [{ kind: "any" }];
  const wanted = new Set(specs);
  const parts: WantPart[] = [];
  for (const role of ROLES) {
    const all = WANTABLE.filter((w) => w.role === role);
    if (all.every((w) => wanted.has(w.key))) parts.push({ kind: "role", role });
    else for (const w of all) if (wanted.has(w.key)) parts.push({ kind: "spec", wowClass: w.wowClass, spec: w.spec, role });
  }
  return parts;
}

/** The one role a want asks for, when every part is that role; null for Any or mixed roles. */
export function wantRole(specs: readonly string[]): SpecRole | null {
  const roles = new Set(wantSummary(specs).map((p) => (p.kind === "any" ? null : p.role)));
  return roles.size === 1 ? [...roles][0]! : null;
}
