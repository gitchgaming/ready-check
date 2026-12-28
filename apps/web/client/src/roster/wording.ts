import { text } from "../text.js";
type TeamCounts = { raiders: number; trials: number; freelancers: number };

// E6.1: the roster's lines, from text.ts, out of the .tsx so the unit tests reach them.

const T = text.roster;
const DAY = 86_400_000;

/** "34 Raiders · 5 Trials · 3 Freelancers", or "No one on <team> yet." for an empty team. */
export function summaryLine(counts: TeamCounts, teamName: string): string {
  return counts.raiders + counts.trials + counts.freelancers === 0 ? T.empty(teamName) : T.summary(counts.raiders, counts.trials, counts.freelancers);
}

/** "Trial, week N": whole weeks since the place started, plus one; a start in the future (clock skew) is week 1. */
export function trialWeek(addedAt: Date | string, now: Date): string {
  const days = Math.floor((now.getTime() - new Date(addedAt).getTime()) / DAY);
  return T.trialWeek(Math.max(0, Math.floor(days / 7)) + 1);
}

type Named = { firstName: string; lastName: string };
/** "Shieldy Shieldheart, alt of Thalorindale" */
export function altLine(alt: Named, main: Named): string {
  return T.altOf(T.characterName(alt.firstName, alt.lastName), main.firstName);
}
