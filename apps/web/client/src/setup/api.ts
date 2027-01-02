import {
  fetchApi,
  sendApi,
  type ChangeResult,
  type GuildSetup,
  type Holders,
  type Level,
  type MappedRole,
  type ServerRole,
  type SetupData,
  type UnmapPreview,
} from "../session.js";

// The setup page's calls and callback shapes, kept out of the .tsx files so
// their generics never read as words on the page (pageText.test.ts).

export const getSetup = () => fetchApi<SetupData>("/api/setup");
export const getGuild = (guildId: string) => fetchApi<GuildSetup>(`/api/guilds/${guildId}/setup`);
export const getHolders = (guildId: string, roleId: string) =>
  fetchApi<Holders>(`/api/guilds/${guildId}/roles/${roleId}/holders`);
export const getUnmapPreview = (guildId: string, roleId: string) =>
  fetchApi<UnmapPreview>(`/api/guilds/${guildId}/roles/${roleId}/unmap-preview`);

/** A mapping's path, at a level. */
export const rolePath = (guildId: string, level: Level, roleId: string) =>
  `/api/guilds/${guildId}/${level === "GUILD_LEADER" ? "leader" : "officer"}-roles/${roleId}`;

export type CreatedGuild = { guild: { id: string; name: string } };

export type Run = () => Promise<void>;
/**
 * A change's answer. `quiet` names the group whose heading shows a brief
 * "Saved ✓" in place of a toast, the words only for screen readers (UX's
 * Undo rule, 2026-12-30: Undo only where a change is hard to put back).
 */
export type Toast = { message: string; undo?: Run; quiet?: string };
export type Submit = (name: string, timezone: string) => Promise<boolean>;
export type Settle = (result: ChangeResult<unknown>) => Promise<boolean>;
export type Call = () => Promise<ChangeResult<unknown>>;
export type UndoWith = (call: Call, done: string) => Run;
export type MapRole = (level: Level, role: ServerRole) => Promise<void>;
export type UnmapRole = (level: Level, mapped: MappedRole, includesYou: boolean) => Promise<void>;
export type Unmap = (includesYou: boolean) => Promise<void>;

// The plan's piece 2: create and rename teams.
export type SavedTeam = { team: { id: string; name: string } };
/** The wizard's place (owner, 2026-12-30): only moves forward; Done ends it. */
export const setSetupStepCall = (guildId: string, step: string) => sendApi<{ setupStep: string | null }>("PUT", `/api/guilds/${guildId}/setup-step`, { step });
export const createTeamCall = (guildId: string, name: string) => sendApi<SavedTeam>("POST", `/api/guilds/${guildId}/teams`, { name });
export const renameTeamCall = (teamId: string, name: string) => sendApi<SavedTeam>("PATCH", `/api/teams/${teamId}`, { name });
/** A name form's answer: true when it went through, or the words saying why not. */
export type NameAnswer = Promise<string | true>;
export type NameSubmit = (name: string) => NameAnswer;
export type TeamCall = () => Promise<ChangeResult<SavedTeam>>;
export type TeamDone = (saved: SavedTeam) => Toast;

// The wizard's raid steps: a team's weekly nights and their raids.
export type WeeklyRaid = { id: string; instance: string; kind: string; size: number; title: string | null; name: string };
export type WeeklyNight = { id: string; weekday: number; hour: number; minute: number; lengthMinutes: number; raids: WeeklyRaid[] };
export type RaidChoice = { code: string; name: string; size: number; bosses?: number };
/** nights come in lockout order, from resetWeekday (1 = Monday; Tuesday unless the guild changed it). */
export type WeeklyNights = { teamId: string; timezone: string; resetWeekday?: number; nights: WeeklyNight[]; instances: RaidChoice[] };

export const getNights = (teamId: string) => fetchApi<WeeklyNights>(`/api/teams/${teamId}/nights`);
export const addNightCall = (teamId: string, night: { weekday: number; hour: number; minute: number; lengthMinutes?: number }) =>
  sendApi<{ night: { id: string } }>("POST", `/api/teams/${teamId}/nights`, night);
export const removeNightCall = (nightId: string) => sendApi<{ ok: true }>("DELETE", `/api/nights/${nightId}`);
export const addRaidCall = (nightId: string, instance: string) =>
  sendApi<{ raid: { id: string } }>("POST", `/api/nights/${nightId}/raids`, { instance, title: null });
export const titleRaidCall = (raidId: string, title: string | null) => sendApi<{ ok: true }>("PATCH", `/api/raids/${raidId}`, { title });
export const removeRaidCall = (raidId: string) => sendApi<{ ok: true }>("DELETE", `/api/raids/${raidId}`);
export type OnProblem = (words: string) => void;

// The Discord posts step.
export const schedulePostCall = (teamId: string, channelId: string | null) =>
  sendApi<{ ok: true }>("PUT", `/api/teams/${teamId}/schedule-post`, { channelId });
export const joinPostCall = (guildId: string, channelId: string | null, message: string) =>
  sendApi<{ ok: true }>("PUT", `/api/guilds/${guildId}/join-post`, { channelId, message: message.trim() === "" ? null : message });
