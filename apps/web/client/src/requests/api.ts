import type { SpecRole } from "../schedule/api.js";
import { fetchApi, retryAfterSeconds, type ApiResult, type ClosedReason } from "../session.js";
import { noteOwnChange } from "../live.js";
import type { PlaceType, WowClass } from "../roster/api.js";

// E6.3: the requests page's calls and shapes, out of the .tsx so their
// generics never read as words on the page.

export type RequestCharacter = { id: string; firstName: string; lastName: string; class: WowClass; main: string | null; off: string | null; mainRole: SpecRole | null; offRole: SpecRole | null };
export type RequestCard = {
  memberId: string;
  displayName: string;
  commitment: "EVERY_RAID" | "WHEN_FREE";
  requestedAt: string;
  requestedAtMs: number;
  note: string | null;
  post: { serverId: string; channelId: string; messageId: string } | null;
  isTest: boolean;
  mayDecide: boolean;
  /** They hold a Guild Leader or Officer role: their badge, and Approve starts on Raider. */
  lead: "GUILD_LEADER" | "OFFICER" | null;
  member: { displayName: string; username: string } | null;
  characters: RequestCharacter[];
};
export type RequestsData = { guild: { id: string; name: string; timezone: string }; officerChannelSet: boolean; waiting: RequestCard[] };

export const getRequests = (guildId: string): Promise<ApiResult<RequestsData>> =>
  fetchApi<RequestsData>(`/api/guilds/${encodeURIComponent(guildId)}/requests`);

export type Approved = { status: "APPROVED"; type: PlaceType; team: { id: string; name: string } | null; reviewBy: string | null; limit?: string[] | null; ghost: boolean };
export type Declined = { status: "DECLINED"; askAgain: "week" | "now"; ghost: boolean };

/** A decision's answer: done, refused with one of core's codes, or the site's own refusals. */
export type DecisionResult<T> =
  | { status: "ok"; data: T }
  | { status: "refused"; code: string; by?: string; decided?: string; main?: string; team?: string }
  | { status: "signedOut" }
  | { status: "closed"; reason: ClosedReason }
  | { status: "busy"; retryAfter: number }
  | { status: "unreachable" };

async function decide<T>(guildId: string, memberId: string, action: "approve" | "decline", body: Record<string, unknown>): Promise<DecisionResult<T>> {
  let res: Response;
  try {
    res = await fetch(`/api/requests/${encodeURIComponent(memberId)}/${action}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { status: "unreachable" };
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string; reason?: string; by?: string; status?: string; main?: string; team?: string };
  if (res.status === 401) return { status: "signedOut" };
  if (res.status === 429) return { status: "busy", retryAfter: retryAfterSeconds(res) };
  if (res.status === 403 && json.error === "not_allowed") return { status: "closed", reason: (json.reason as ClosedReason | undefined) ?? "not_allowed" };
  if (!res.ok) {
    if (typeof json.error !== "string") return { status: "unreachable" };
    return { status: "refused", code: json.error, ...(json.by ? { by: json.by } : {}), ...(json.status ? { decided: json.status } : {}),
      ...(typeof json.main === "string" ? { main: json.main } : {}),
      ...(typeof json.team === "string" ? { team: json.team } : {}),
    };
  }
  // The stream will echo this change; it's this page's own (D6).
  noteOwnChange(guildId);
  return { status: "ok", data: json as T };
}

/** A Raider or Trial's team (null: decided later), or a Freelancer's teams ("all", "later" or the ids selected). */
export const approve = (guildId: string, r: RequestCard, type: PlaceType, where: { teamId: string | null } | { teams: "all" | "later" | string[] }) =>
  decide<Approved>(guildId, r.memberId, "approve", { requestedAt: r.requestedAtMs, type, ...where });
export const decline = (guildId: string, r: RequestCard, reason: string, askAgain: "week" | "now") =>
  decide<Declined>(guildId, r.memberId, "decline", { requestedAt: r.requestedAtMs, reason, askAgain });
