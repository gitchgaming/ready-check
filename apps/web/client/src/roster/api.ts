import { fetchApiOrMissing, type ApiResult } from "../session.js";

// The staging roster's call and shapes (E2), out of the .tsx so their
// generics never read as words on the page.

export type PlaceType = "RAIDER" | "TRIAL" | "FREE_LANCER";
export type WowClass = "DRUID" | "HUNTER" | "MAGE" | "PALADIN" | "PRIEST" | "ROGUE" | "SHAMAN" | "WARLOCK" | "WARRIOR";
export type StagingCharacter = { id: string; firstName: string; lastName: string; class: WowClass; main: string | null; off: string | null; isMain: boolean };
export type StagingPlace = { teamMemberId: string; displayName: string; type: PlaceType; reviewBy: string | null; characters: StagingCharacter[] };
export type StagingTeam = { id: string; name: string; counts: { raiders: number; trials: number; freelancers: number }; roster: StagingPlace[] };
export type StagingWaiting = {
  memberId: string;
  displayName: string;
  commitment: "EVERY_RAID" | "WHEN_FREE";
  requestedAt: string;
  characters: { id: string; firstName: string; lastName: string; class: WowClass; main: string | null; off: string | null }[];
};
export type StagingRoster = { guilds: { id: string; name: string; teams: StagingTeam[]; waiting?: StagingWaiting[] }[] };
export type RosterResult = ApiResult<StagingRoster> | { status: "loading" } | { status: "notFound" };

export const getStagingRoster = () => fetchApiOrMissing<StagingRoster>("/api/staging/roster");
