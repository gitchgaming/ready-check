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
  /** Null for a Freelancer, whom `memberId` (their membership) names instead. */
  teamMemberId: string | null;
  memberId: string | null;
  version: number;
  personId: string;
  /** A Guild Leader or Officer by the guild's mapped roles: their badge replaces Raider's. */
  lead: "GUILD_LEADER" | "OFFICER" | null;
  /** Their Discord name: officers only (null for raiders, who see character names). */
  displayName: string | null;
  type: PlaceType;
  /** Their places on the guild's other teams. */
  alsoOn: { type: PlaceType; teamName: string; mainName: string | null }[];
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

// Feature 4, slice 1: Add, Take off, and Undo.
export type MemberName = { displayName: string; username: string } | null;
export type CandidateCharacter = { id: string; firstName: string; lastName: string; class: WowClass; mainOn?: string };
export type AddCandidate = { personId: string; member: MemberName; characters: CandidateCharacter[]; canAdd: boolean };
export type PlaceRefusal = { code: string; team?: string; character?: string };
export type Change = { id: string; version: number; at: string };
export type ChangeResult = { status: "ok"; change: Change } | { status: "refused"; refusal: PlaceRefusal } | { status: "signedOut" } | { status: "unreachable" };
export type UndoCheck = { ok: true } | { ok: false; refusal: PlaceRefusal };

export const getCandidates = (teamId: string): Promise<ApiResult<{ people: AddCandidate[] }>> =>
  fetchApi<{ people: AddCandidate[] }>(`/api/teams/${encodeURIComponent(teamId)}/candidates`);
export const checkPlaceUndo = (teamMemberId: string, kind: "restore" | "add" | "type", version: number): Promise<ApiResult<UndoCheck>> =>
  fetchApi<UndoCheck>(`/api/places/${encodeURIComponent(teamMemberId)}/undo?kind=${kind}&version=${version}`);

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

export const addPlace = (guildId: string, teamId: string, body: { personId: string; type: "RAIDER" | "TRIAL"; mainId?: string }) =>
  postChange(guildId, `/api/teams/${encodeURIComponent(teamId)}/places`, body);
export const takeOff = (guildId: string, teamMemberId: string, version: number, reason: string) =>
  postChange(guildId, `/api/places/${encodeURIComponent(teamMemberId)}/end`, { version, ...(reason ? { reason } : {}) });
export const undoTakeOff = (guildId: string, teamMemberId: string, version: number) =>
  postChange(guildId, `/api/places/${encodeURIComponent(teamMemberId)}/restore`, { version });
export const undoAddPlace = (guildId: string, teamMemberId: string, version: number) =>
  postChange(guildId, `/api/places/${encodeURIComponent(teamMemberId)}/undo-add`, { version });

// Slice 2: Raider to Trial or back, and its Undo.
export const changePlaceType = (guildId: string, teamMemberId: string, version: number, type: "RAIDER" | "TRIAL") =>
  postChange(guildId, `/api/places/${encodeURIComponent(teamMemberId)}/type`, { version, type });
export const undoChangeType = (guildId: string, teamMemberId: string, version: number) =>
  postChange(guildId, `/api/places/${encodeURIComponent(teamMemberId)}/undo-type`, { version });

// Slice 3: Remove from the guild, what it would end first.
export type RemoveRefusalReason = "self" | "not-member" | "owner" | "holds-role" | "standing";
export type RemovalPreview =
  | { ok: true; teams: string[]; pending: boolean; version: number; fingerprint: string }
  | { ok: false; refusal: RemoveRefusalReason };
export const getRemoval = (guildId: string, personId: string): Promise<ApiResult<RemovalPreview>> =>
  fetchApi<RemovalPreview>(`/api/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(personId)}/removal`);
export const removeMember = (guildId: string, personId: string, body: { version: number; fingerprint: string; reason?: string }) =>
  postChange(guildId, `/api/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(personId)}/remove`, body);

// The player page (officers): GET /api/places/:teamMemberId/player, or /api/members/:memberId/player for a Freelancer.
export type PlayerSpec = { spec: string; role: SpecRole };
/** What they signed up for over the last four lockout weeks (officers only). Never attendance. */
/** `counted`: a no-show that counts for attendance (they were in the lineup); `noShows` counts only those. */
export type SignUpsData = { nights: { id: string; startsAt: string; state: "THERE" | "NO_SHOW" | "EXCUSED" | "BENCH"; counted: boolean }[]; signedUp: number; noShows: number };
export type PlayerData = {
  /** Null for a Freelancer. */
  teamMemberId: string | null;
  memberId: string | null;
  version: number;
  type: "RAIDER" | "TRIAL" | "FREE_LANCER";
  lead: "GUILD_LEADER" | "OFFICER" | null;
  ended: boolean;
  addedAt: string;
  reviewBy: string | null;
  team: { id: string; name: string } | null;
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
  signUps?: SignUpsData;
  member: { displayName: string; username: string } | null;
};

/** The API's name for a player: their place, or a Freelancer's membership. */
export type PlayerRef = { id?: string; member?: string };
export const playerPath = (ref: PlayerRef) => (ref.id ? `/api/places/${encodeURIComponent(ref.id)}` : `/api/members/${encodeURIComponent(ref.member ?? "")}`);
/** The Lineup page's player card: someone by their membership, their place on that team first. */
export const getPlayerOnTeam = (memberId: string, teamId: string) => fetchApiOrMissing<PlayerData>(`/api/members/${encodeURIComponent(memberId)}/player?team=${encodeURIComponent(teamId)}`);
export const getPlayer = (ref: PlayerRef): Promise<ApiResult<PlayerData> | { status: "notFound" }> => fetchApiOrMissing<PlayerData>(`${playerPath(ref)}/player`);

// The Archive (member.reinstate): who an officer removed, one of them, and Reinstate.
export type ArchivedPlace = {
  teamMemberId: string;
  team: { id: string; name: string };
  type: "RAIDER" | "TRIAL";
  reviewBy: string | null;
  teamRemoved: boolean;
  characters: { id: string; firstName: string; lastName: string; isMain: boolean }[];
};
export type ArchivedPerson = {
  memberId: string;
  personId: string;
  displayName: string;
  characterName: string | null;
  archivedAt: string;
  archivedBy: { displayName: string } | null;
  reason: string | null;
  version: number;
  places: ArchivedPlace[];
  block?: { code: string; detail?: string };
  member: MemberName;
};
export type ArchiveData = { guild: { id: string; name: string; timezone: string }; people: ArchivedPerson[] };
export type ArchivedData = ArchivedPerson & { guild: { id: string; name: string; timezone: string } };
export const getArchive = (guildId: string): Promise<ApiResult<ArchiveData>> => fetchApi<ArchiveData>(`/api/guilds/${encodeURIComponent(guildId)}/archive`);
export const getArchived = (memberId: string): Promise<ApiResult<ArchivedData> | Missing> =>
  fetchApiOrMissing<ArchivedData>(`/api/members/${encodeURIComponent(memberId)}/archived`);
export type ReinstateResult = { status: "ok" } | { status: "refused"; code: string; detail?: string } | { status: "signedOut" } | { status: "unreachable" };
export async function reinstate(guildId: string, memberId: string, body: { version: number; places: { teamMemberId: string; type: "RAIDER" | "TRIAL" }[] }): Promise<ReinstateResult> {
  let res: Response;
  try {
    res = await fetch(`/api/members/${encodeURIComponent(memberId)}/reinstate`, {
      method: "POST",
      credentials: "same-origin",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { status: "unreachable" };
  }
  if (res.status === 401) return { status: "signedOut" };
  const json = (await res.json().catch(() => ({}))) as { error?: string; detail?: string };
  if (!res.ok) return typeof json.error === "string" && res.status !== 403 ? { status: "refused", code: json.error, ...(json.detail ? { detail: json.detail } : {}) } : { status: "unreachable" };
  noteOwnChange(guildId);
  return { status: "ok" };
}
