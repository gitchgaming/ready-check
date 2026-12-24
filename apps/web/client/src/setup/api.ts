import {
  fetchApi,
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
export type Toast = { message: string; undo?: Run };
export type Submit = (name: string, timezone: string) => Promise<boolean>;
export type Settle = (result: ChangeResult<unknown>) => Promise<boolean>;
export type Call = () => Promise<ChangeResult<unknown>>;
export type UndoWith = (call: Call, done: string) => Run;
export type MapRole = (level: Level, role: ServerRole) => Promise<void>;
export type UnmapRole = (level: Level, mapped: MappedRole, includesYou: boolean) => Promise<void>;
export type Unmap = (includesYou: boolean) => Promise<void>;
