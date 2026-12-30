// Option B (approve-team-checkboxes-contract.md), with Pick now or Decide
// later: the Approve panel's Place, Teams choice and team boxes, as pure
// rules, so the unit tests reach them and Discord's picker (the bot's
// lib/approvePicker.ts) is checked against the same table.

export type Place = "RAIDER" | "TRIAL" | "FREE_LANCER";
export type Mode = "now" | "later";
/**
 * What's picked: the place, Pick now or Decide later, and the team ids
 * selected under Pick now (one at most for a Raider or Trial). Under Decide
 * later the teams are ignored. `chose` is whether the officer chose the mode
 * themselves: until they do, switching place moves to that place's start.
 */
export type Pick = { place: Place; mode: Mode; teams: string[]; chose?: boolean };

/** Pick now's starting teams for a place: every team for a Freelancer; the only team for a Raider or Trial when there's one. */
function startTeams(place: Place, teamIds: string[]): string[] {
  if (place === "FREE_LANCER") return [...teamIds];
  return teamIds.length === 1 ? [...teamIds] : [];
}

/** A place's own starting point: see startPick. */
export function startFor(place: Place, teamIds: string[]): Pick {
  if (teamIds.length === 0) return { place, mode: place === "FREE_LANCER" ? "now" : "later", teams: [], chose: false };
  if (place === "FREE_LANCER" || teamIds.length === 1) return { place, mode: "now", teams: startTeams(place, teamIds), chose: false };
  return { place, mode: "later", teams: [], chose: false };
}

/**
 * Trial for a Raider request (Raider when they hold a mapped role), Freelancer
 * for a Freelancer one. A Freelancer
 * starts on Pick now with every team; a Raider or Trial on Pick now with the
 * only team when there's one, and on Decide later when there are more. With
 * no teams there's nothing to pick: a Raider or Trial waits for one, a
 * Freelancer can sign up for any team.
 */
export function startPick(commitment: "EVERY_RAID" | "WHEN_FREE", teamIds: string[], freelancers = true, leads = false): Pick {
  // While Freelancers are switched off, every request starts as a Trial, and
  // someone holding a Guild Leader or Officer role as a Raider (owner,
  // 2026-12-30: leaders and officers are treated as Raiders).
  return startFor(commitment === "WHEN_FREE" && freelancers ? "FREE_LANCER" : leads ? "RAIDER" : "TRIAL", teamIds);
}

/** Whether Pick now and Decide later show at all: only when the guild has teams. */
export function showsTeamChoice(teamIds: string[]): boolean {
  return teamIds.length > 0;
}

/**
 * Until the officer has chosen Pick now or Decide later, switching place
 * moves to that place's own start. Once they've chosen, the mode is kept:
 * under Pick now, to Freelancer selects every team; from Freelancer keeps
 * the team only when exactly one was selected, else none is picked yet;
 * Raider and Trial keep each other's. With no teams there's no choice.
 */
export function setPlace(pick: Pick, place: Place, teamIds: string[]): Pick {
  if (place === pick.place) return pick;
  const chose = pick.chose ?? true;
  if (teamIds.length === 0 || !chose) return startFor(place, teamIds);
  if (pick.mode === "later") return { place, mode: "later", teams: [], chose };
  if (place === "FREE_LANCER") return { place, mode: "now", teams: [...teamIds], chose };
  if (pick.place === "FREE_LANCER") return { place, mode: "now", teams: pick.teams.length === 1 ? [...pick.teams] : [], chose };
  return { place, mode: "now", teams: pick.teams.slice(0, 1), chose };
}

/** Pick now or Decide later, chosen by the officer. Pick now starts the place's teams afresh (every team for a Freelancer). */
export function setMode(pick: Pick, mode: Mode, teamIds: string[]): Pick {
  if (teamIds.length === 0) return pick;
  if (mode === pick.mode) return { ...pick, chose: true };
  return mode === "later" ? { ...pick, mode, teams: [], chose: true } : { ...pick, mode, teams: startTeams(pick.place, teamIds), chose: true };
}

/** Under Pick now: a Freelancer's team on or off (the last one stays); a Raider or Trial's one team. */
export function pickTeam(pick: Pick, id: string, teamIds: string[]): Pick {
  if (pick.mode === "later" || !teamIds.includes(id)) return pick;
  if (pick.place !== "FREE_LANCER") return { ...pick, teams: [id] };
  if (pick.teams.includes(id)) return pick.teams.length === 1 ? pick : { ...pick, teams: pick.teams.filter((t) => t !== id) };
  return { ...pick, teams: teamIds.filter((t) => t === id || pick.teams.includes(t)) };
}

/**
 * Approve is offered only when it can work: Pick now needs a team picked (a
 * Freelancer always keeps one). With the guild's team ids, a picked team
 * that's gone doesn't count; with no teams there's nothing to pick.
 */
export function canApprove(pick: Pick, teamIds?: string[]): boolean {
  if (pick.mode === "later") return true;
  if (teamIds && teamIds.length === 0) return true;
  return pick.teams.some((t) => !teamIds || teamIds.includes(t));
}

/** "all" exactly when every team shown is still selected, or none were shown; otherwise the ids, which stay a limit. */
export function teamsToSend({ shown, checked }: { shown: string[]; checked: string[] }): "all" | string[] {
  if (shown.every((id) => checked.includes(id))) return "all";
  return shown.filter((id) => checked.includes(id));
}

/**
 * What the site sends core (the bot's `decision` is the same): a Raider or
 * Trial's team, or none under Decide later; a Freelancer's teams, "later"
 * under Decide later (never a team, whatever was picked before), "all" in a
 * guild with no teams.
 */
export function approvePayload(pick: Pick, teamIds: string[]): { teamId: string | null } | { teams: "all" | "later" | string[] } {
  if (pick.place !== "FREE_LANCER") return { teamId: pick.mode === "later" ? null : (pick.teams.find((t) => teamIds.includes(t)) ?? null) };
  if (teamIds.length === 0) return { teams: "all" };
  if (pick.mode === "later") return { teams: "later" };
  return { teams: teamsToSend({ shown: teamIds, checked: pick.teams }) };
}
