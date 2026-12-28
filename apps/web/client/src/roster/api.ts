import { fetchApi, fetchApiOrMissing, type ApiResult } from "../session.js";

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
