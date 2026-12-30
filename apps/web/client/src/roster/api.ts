import type { AttendanceData } from "../components/attendance.js";
import type { PageNight } from "../schedule/api.js";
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
  offRole: SpecRole | null;
  isMain: boolean;
};
export type RosterPlace = {
  /** Null for a guild Freelancer with no place on this team (feature 3). */
  teamMemberId: string | null;
  guildFreelancerId: string | null;
  /** The listed row's version, which Manage's buttons carry (feature 4). */
  version: number;
  personId: string;
  /** A Guild Leader or Officer by the guild's mapped roles: their badge replaces Raider's. */
  lead: "GUILD_LEADER" | "OFFICER" | null;
  /** Their Discord name: officers only (null for raiders, who see character names). */
  displayName: string | null;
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
export type RosterData = { team: TeamSummary & { guildId: string }; roster: RosterPlace[]; canManage: boolean };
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

// Feature 4, slice 1: Add, Take off, Make and Remove a Freelancer, and Undo.
export type MemberName = { displayName: string; username: string } | null;
export type CandidateCharacter = { id: string; firstName: string; lastName: string; class: WowClass; mainOn?: string };
export type AddCandidate = { personId: string; member: MemberName; freelancer: boolean; characters: CandidateCharacter[]; canAdd: boolean };
export type FreelancerCandidate = { personId: string; member: MemberName; characters: { id: string; firstName: string; lastName: string; class: WowClass }[] };
export type PlaceRefusal = { code: string; team?: string; character?: string };
export type Change = { id: string; version: number; at: string };
export type ChangeResult = { status: "ok"; change: Change } | { status: "refused"; refusal: PlaceRefusal } | { status: "signedOut" } | { status: "unreachable" };
export type UndoCheck = { ok: true } | { ok: false; refusal: PlaceRefusal };

export const getCandidates = (teamId: string): Promise<ApiResult<{ people: AddCandidate[] }>> =>
  fetchApi<{ people: AddCandidate[] }>(`/api/teams/${encodeURIComponent(teamId)}/candidates`);
export const getFreelancerCandidates = (guildId: string): Promise<ApiResult<{ people: FreelancerCandidate[] }>> =>
  fetchApi<{ people: FreelancerCandidate[] }>(`/api/guilds/${encodeURIComponent(guildId)}/freelancers/candidates`);
export const checkPlaceUndo = (teamMemberId: string, kind: "restore" | "add" | "type", version: number): Promise<ApiResult<UndoCheck>> =>
  fetchApi<UndoCheck>(`/api/places/${encodeURIComponent(teamMemberId)}/undo?kind=${kind}&version=${version}`);
export const checkFreelancerUndo = (guildFreelancerId: string, version: number): Promise<ApiResult<UndoCheck>> =>
  fetchApi<UndoCheck>(`/api/freelancers/${encodeURIComponent(guildFreelancerId)}/undo?version=${version}`);

/** POSTs a change: its answer, or core's refusal (a PLACE_REFUSALS code). */
export async function postChange(guildId: string, path: string, body: object): Promise<ChangeResult> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { status: "unreachable" };
  }
  const json = (await res.json().catch(() => ({}))) as Partial<Change> & { error?: string; team?: string; character?: string };
  if (res.status === 401) return { status: "signedOut" };
  if (!res.ok) {
    if (typeof json.error !== "string" || res.status === 403) return { status: "unreachable" };
    return { status: "refused", refusal: { code: json.error, ...(json.team ? { team: json.team } : {}), ...(json.character ? { character: json.character } : {}) } };
  }
  noteOwnChange(guildId);
  return { status: "ok", change: { id: json.id ?? "", version: json.version ?? 0, at: json.at ?? new Date().toISOString() } };
}

export const addPlace = (guildId: string, teamId: string, body: { personId: string; type: "RAIDER" | "TRIAL"; mainId?: string; alsoFreelances?: boolean }) =>
  postChange(guildId, `/api/teams/${encodeURIComponent(teamId)}/places`, body);
export const takeOff = (guildId: string, teamMemberId: string, version: number, reason: string) =>
  postChange(guildId, `/api/places/${encodeURIComponent(teamMemberId)}/end`, { version, ...(reason ? { reason } : {}) });
export const undoTakeOff = (guildId: string, teamMemberId: string, version: number) =>
  postChange(guildId, `/api/places/${encodeURIComponent(teamMemberId)}/restore`, { version });
export const undoAddPlace = (guildId: string, teamMemberId: string, version: number) =>
  postChange(guildId, `/api/places/${encodeURIComponent(teamMemberId)}/undo-add`, { version });
export const makeFreelancer = (guildId: string, personId: string) => postChange(guildId, `/api/guilds/${encodeURIComponent(guildId)}/freelancers`, { personId });
export const removeFreelancer = (guildId: string, guildFreelancerId: string, version: number, reason: string) =>
  postChange(guildId, `/api/freelancers/${encodeURIComponent(guildFreelancerId)}/end`, { version, ...(reason ? { reason } : {}) });
export const undoRemoveFreelancer = (guildId: string, guildFreelancerId: string, version: number) =>
  postChange(guildId, `/api/freelancers/${encodeURIComponent(guildFreelancerId)}/restore`, { version });

// Slice 2: Raider to Trial or back, and its Undo.
export const changePlaceType = (guildId: string, teamMemberId: string, version: number, type: "RAIDER" | "TRIAL") =>
  postChange(guildId, `/api/places/${encodeURIComponent(teamMemberId)}/type`, { version, type });
export const undoChangeType = (guildId: string, teamMemberId: string, version: number) =>
  postChange(guildId, `/api/places/${encodeURIComponent(teamMemberId)}/undo-type`, { version });

// Slice 3: Remove from the guild, what it would end first.
export type RemoveRefusalReason = "self" | "not-member" | "owner" | "holds-role" | "standing";
export type RemovalPreview =
  | { ok: true; teams: string[]; freelancer: boolean; pending: boolean; version: number; fingerprint: string }
  | { ok: false; refusal: RemoveRefusalReason };
export const getRemoval = (guildId: string, personId: string): Promise<ApiResult<RemovalPreview>> =>
  fetchApi<RemovalPreview>(`/api/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(personId)}/removal`);
export const removeMember = (guildId: string, personId: string, body: { version: number; fingerprint: string; reason?: string }) =>
  postChange(guildId, `/api/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(personId)}/remove`, body);

// The player page (officers): GET /api/places/:teamMemberId/player.
export type PlayerSpec = { spec: string; role: SpecRole };
export type PlayerData = {
  teamMemberId: string;
  version: number;
  type: "RAIDER" | "TRIAL" | "FREE_LANCER";
  lead: "GUILD_LEADER" | "OFFICER" | null;
  ended: boolean;
  addedAt: string;
  reviewBy: string | null;
  team: { id: string; name: string };
  guild: { id: string; name: string; timezone: string };
  personId: string;
  displayName: string;
  joinedAt: string | null;
  character: { id: string; firstName: string; lastName: string; class: string; main: PlayerSpec | null; off: PlayerSpec | null } | null;
  note: { text: string; updatedAt: string } | null;
  nights: PageNight[];
  can: { manage: boolean; note: boolean; attendance: boolean };
  /** Officers only. */
  attendance?: AttendanceData;
  member: { displayName: string; username: string } | null;
};

export const getPlayer = (id: string): Promise<ApiResult<PlayerData> | { status: "notFound" }> => fetchApiOrMissing<PlayerData>(`/api/places/${encodeURIComponent(id)}/player`);
