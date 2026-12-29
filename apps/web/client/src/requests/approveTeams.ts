// Option B (approve-team-checkboxes-contract.md): the Approve panel's
// Place and Teams boxes, as pure rules, so the unit tests reach them and
// Discord's picker (the bot's lib/approvePicker.ts) can be checked against
// the same table.

export type Place = "RAIDER" | "TRIAL" | "FREE_LANCER";
/** What's picked: the place, and the team ids selected (one at most for a Raider or Trial; none is "Team to be decided"). */
export type Pick = { place: Place; teams: string[] };

/** Trial for a Raider request, Freelancer for a Freelancer one; a Freelancer starts with every team, a Raider or Trial with the only team when there's one. */
export function startPick(commitment: "EVERY_RAID" | "WHEN_FREE", teamIds: string[]): Pick {
  if (commitment === "WHEN_FREE") return { place: "FREE_LANCER", teams: [...teamIds] };
  return { place: "TRIAL", teams: teamIds.length === 1 ? [...teamIds] : [] };
}

/** To Freelancer: every team. From Freelancer: keeps the team only when exactly one was selected. Raider and Trial keep each other's. */
export function setPlace(pick: Pick, place: Place, teamIds: string[]): Pick {
  if (place === pick.place) return pick;
  if (place === "FREE_LANCER") return { place, teams: [...teamIds] };
  if (pick.place === "FREE_LANCER") return { place, teams: pick.teams.length === 1 ? [...pick.teams] : [] };
  return { place, teams: pick.teams.slice(0, 1) };
}

/** A Freelancer's team on or off (the last one stays); a Raider or Trial's one team, or null for "Team to be decided". */
export function pickTeam(pick: Pick, id: string | null, teamIds: string[]): Pick {
  if (pick.place !== "FREE_LANCER") return { ...pick, teams: id ? [id] : [] };
  if (id === null) return pick;
  if (pick.teams.includes(id)) return pick.teams.length === 1 ? pick : { ...pick, teams: pick.teams.filter((t) => t !== id) };
  return { ...pick, teams: teamIds.filter((t) => t === id || pick.teams.includes(t)) };
}

/** "all" exactly when every team shown is still selected, or none were shown; otherwise the ids, which stay a limit. */
export function teamsToSend({ shown, checked }: { shown: string[]; checked: string[] }): "all" | string[] {
  if (shown.every((id) => checked.includes(id))) return "all";
  return shown.filter((id) => checked.includes(id));
}
