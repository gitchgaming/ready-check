import type { AttendanceData } from "../components/attendance.js";
import type { SpecRole } from "../components/RoleBadge.js";
import type { PageNight } from "../schedule/api.js";
import { fetchApi, sendApi, type ApiResult, type ChangeResult } from "../session.js";

// My character's calls: GET /api/me and PATCH /api/characters/:id.

export type Spec = { spec: string; role: SpecRole };
export type MyCharacter = { id: string; firstName: string; lastName: string; class: string; main: Spec | null; off: Spec | null; onRoster: boolean; isMain: boolean };
export type MyTeam = {
  teamId: string;
  teamName: string;
  guildName: string;
  timezone: string;
  type: "RAIDER" | "TRIAL";
  nights: PageNight[];
  pastCallOuts: { id: string; startsAt: string; raids: string[] }[];
  /** Officers only: their own attendance card. */
  attendance?: AttendanceData;
};
export type MeData = { characters: MyCharacter[]; specs: Record<string, Spec[]>; teams: MyTeam[] };

export const getMe = (): Promise<ApiResult<MeData>> => fetchApi<MeData>("/api/me");
export const editCall = (id: string, edit: { firstName?: string; lastName?: string; main?: string; off?: string | null }): Promise<ChangeResult<unknown>> =>
  sendApi("PATCH", `/api/characters/${encodeURIComponent(id)}`, edit);


/** A save the page waits on. */
export type Saving = () => Promise<void>;
export type SpecEdit = { main?: string; off?: string | null };
/** Saves a spec change, with the toast's words and the change that puts it back. */
export type SpecSave = (edit: SpecEdit, words: string, back: SpecEdit) => Promise<void>;
