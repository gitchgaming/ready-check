// The Approve panel's Place and Team, as pure rules, so the unit tests reach
// them and Discord's picker (the bot's lib/approvePicker.ts) is checked
// against the same table. A Raider or Trial goes on one team; a Freelancer is
// in the guild with none.

export type Place = "RAIDER" | "TRIAL" | "FREE_LANCER";
/** What's picked: the place, and the team for a Raider or Trial (null until one is picked, and always for a Freelancer). */
export type Pick = { place: Place; team: string | null };

/** The guild's only team needs no picking. */
const startTeam = (place: Place, teamIds: string[]): string | null => (place !== "FREE_LANCER" && teamIds.length === 1 ? teamIds[0]! : null);

/** Freelancer for a Freelancer request; Trial for a Raider one, or Raider when they hold a mapped role (the owner: leaders and officers are Raiders). */
export function startPick(commitment: "EVERY_RAID" | "WHEN_FREE", teamIds: string[], leads = false): Pick {
  const place: Place = commitment === "WHEN_FREE" ? "FREE_LANCER" : leads ? "RAIDER" : "TRIAL";
  return { place, team: startTeam(place, teamIds) };
}

/** Raider and Trial keep each other's team; Freelancer drops it. */
export function setPlace(pick: Pick, place: Place, teamIds: string[]): Pick {
  if (place === pick.place) return pick;
  if (place === "FREE_LANCER" || pick.place === "FREE_LANCER") return { place, team: startTeam(place, teamIds) };
  return { place, team: pick.team };
}

export function pickTeam(pick: Pick, id: string, teamIds: string[]): Pick {
  return pick.place === "FREE_LANCER" || !teamIds.includes(id) ? pick : { ...pick, team: id };
}

/** Team boxes show for a Raider or Trial when there's more than one team to pick from. */
export const showsTeams = (pick: Pick, teamIds: string[]): boolean => pick.place !== "FREE_LANCER" && teamIds.length > 1;

/** A Raider or Trial needs a team that's still there. */
export const canApprove = (pick: Pick, teamIds: string[]): boolean => pick.place === "FREE_LANCER" || (pick.team !== null && teamIds.includes(pick.team));

/** What the site sends core (the bot sends the same): the place, and its team or null. */
export const approvePayload = (pick: Pick): { type: Place; teamId: string | null } => ({ type: pick.place, teamId: pick.place === "FREE_LANCER" ? null : pick.team });
