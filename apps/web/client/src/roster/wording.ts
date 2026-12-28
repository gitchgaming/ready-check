import { text } from "../text.js";
type TeamCounts = { raiders: number; trials: number; freelancers: number };

// E6.1: the roster's lines, from text.ts, out of the .tsx so the unit tests reach them.

const T = text.roster;
const DAY = 86_400_000;

/** "34 Raiders · 5 Trials · 3 Freelancers", or "No one on <team> yet." for an empty team. */
export function summaryLine(counts: TeamCounts, teamName: string): string {
  return counts.raiders + counts.trials + counts.freelancers === 0 ? T.empty(teamName) : T.summary(counts.raiders, counts.trials, counts.freelancers);
}

/** "Also Raider on Alt Raid (Healbot Stormborn)": a place on another of the guild's teams (feature 3). */
export function alsoOnLine(a: { type: "RAIDER" | "TRIAL" | "FREE_LANCER"; teamName: string; mainName: string | null }): string {
  return T.alsoOn(text.requests.place[a.type], a.teamName, a.mainName);
}

/** "Freelancer · Main Raid only": a limited Freelancer's chosen teams (the team limit). */
export function limitedLine(teams: string[]): string {
  return T.limitedTo(teams);
}

/** "Trial, week N": whole weeks since the place started, plus one; a start in the future (clock skew) is week 1. */
export function trialWeek(addedAt: Date | string, now: Date): string {
  const days = Math.floor((now.getTime() - new Date(addedAt).getTime()) / DAY);
  return T.trialWeek(Math.max(0, Math.floor(days / 7)) + 1);
}

type Named = { firstName: string; lastName: string };
/**
 * "Shieldy Shieldheart · Warrior, alt of Thalorindale": the main's first name,
 * since their full name is on the line above, or the full name where two of
 * the team's mains share a first name (`fullMain`).
 */
export function altLine(alt: Named, main: Named, options: { className?: string; fullMain?: boolean } = {}): string {
  return T.altOf(T.characterName(alt.firstName, alt.lastName), options.className ?? null, options.fullMain ? T.characterName(main.firstName, main.lastName) : main.firstName);
}

/** "6 Tanks · 12 Healers · 24 Damage" from each person's roster main's role. */
export function rolesLine(mainRoles: ("TANK" | "HEALER" | "DAMAGE" | null)[]): string {
  const n = (r: string) => mainRoles.filter((x) => x === r).length;
  return T.roles(n("TANK"), n("HEALER"), n("DAMAGE"));
}
