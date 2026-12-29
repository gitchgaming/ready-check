import { fetchApi, fetchApiOrMissing, type ApiResult } from "../session.js";
import { noteOwnChange } from "../live.js";

// E6.1: the roster page's calls and shapes, out of the .tsx so their
// generics never read as words on the page.

export type PlaceType = "RAIDER" | "TRIAL" | "FREE_LANCER";
export type WowClass = "DRUID" | "HUNTER" | "MAGE" | "PALADIN" | "PRIEST" | "ROGUE" | "SHAMAN" | "WARLOCK" | "WARRIOR";
export type SpecRole = "TANK" | "HEALER" | "DAMAGE";
export type RosterCharacter = {
  id: string;
  firstName: string;
  lastName: string;
  class: WowClass;
  main: string | null;
  off: string | null;
  mainRole: SpecRole | null;
  isMain: boolean;
};
export type RosterPlace = {
  /** Null for a guild Freelancer with no place on this team (feature 3). */
  teamMemberId: string | null;
  guildFreelancerId: string | null;
  personId: string;
  displayName: string;
  type: PlaceType;
  /** A guild Freelancer listed here without a place on this team. */
  freelancer: boolean;
  /** Their places on the guild's other teams. */
  alsoOn: { type: PlaceType; teamName: string; mainName: string | null }[];
  /** A limited Freelancer's chosen teams, A to Z; null for any team. */
  limitedTo?: string[] | null;
  addedAt: string;
  reviewBy: string | null;
  reviewDue: boolean;
  characters: RosterCharacter[];
};
export type TeamCounts = { raiders: number; trials: number; freelancers: number };
export type TeamSummary = { id: string; name: string; counts: TeamCounts };
export type TeamsData = { guild: { id: string; name: string }; teams: TeamSummary[] };
export type RosterData = { team: TeamSummary & { guildId: string }; roster: RosterPlace[] };
export type Missing = { status: "notFound" };

export const getTeams = (guildId: string): Promise<ApiResult<TeamsData>> => fetchApi<TeamsData>(`/api/guilds/${encodeURIComponent(guildId)}/teams`);
export const getRoster = (teamId: string): Promise<ApiResult<RosterData> | Missing> =>
  fetchApiOrMissing<RosterData>(`/api/teams/${encodeURIComponent(teamId)}/roster`);

// Pick now or Decide later: Freelancers with no team to sign up for, and Pick their teams.
export type NoTeamFreelancer = { guildFreelancerId: string; version: number; character: string | null; member: { displayName: string; username: string } | null };
export type NoTeamData = { freelancers: NoTeamFreelancer[] };
export const getNoTeam = (guildId: string): Promise<ApiResult<NoTeamData>> =>
  fetchApi<NoTeamData>(`/api/guilds/${encodeURIComponent(guildId)}/freelancers/no-team`);

export type PickTeamsResult =
  | { status: "ok"; teams: string[] | null }
  | { status: "refused"; code: string }
  | { status: "signedOut" }
  | { status: "unreachable" };

export async function pickTeams(guildId: string, guildFreelancerId: string, version: number, teams: "all" | string[]): Promise<PickTeamsResult> {
  let res: Response;
  try {
    res = await fetch(`/api/freelancers/${encodeURIComponent(guildFreelancerId)}/teams`, {
      method: "POST",
      credentials: "same-origin",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ version, teams }),
    });
  } catch {
    return { status: "unreachable" };
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string; teams?: string[] | null };
  if (res.status === 401) return { status: "signedOut" };
  if (!res.ok) return typeof json.error === "string" ? { status: "refused", code: json.error } : { status: "unreachable" };
  // The stream will echo this change; it's this page's own (D6).
  noteOwnChange(guildId);
  return { status: "ok", teams: json.teams ?? null };
}
