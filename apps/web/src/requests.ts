import type { Context, Hono } from "hono";
import { z } from "zod";
import { prisma } from "@ready-check/core/db.js";
import { approveRequest, declineRequest, decisionRefusal, listJoinRequests, type WaitingRequest } from "@ready-check/core/joins.js";
import { AccessDenied, type Target } from "@ready-check/core/accessControl.js";
import { freelancerLimitOf } from "@ready-check/core/freelancers.js";
import { actorFor, guardedRoute, signedIn, siteContext, siteReason } from "./access.js";

// E6.3: the requests page. The queue, and Approve and Decline, behind
// join.decide (officers and guild leaders). Every rule is E4's core
// (approveRequest, declineRequest): the guild comes from the request's row,
// and the post redraw and the DM follow from core's announcement, exactly as
// a decision in Discord. The contract is
// /mnt/project-files/rework/e6-3-requests-page-contract.md.

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const uuid = z.uuid();
const asId = (raw: unknown) => {
  const parsed = uuid.safeParse(raw);
  return parsed.success ? parsed.data : NIL_UUID;
};

/** One request as the page gets it: no Discord ids, names from the member cache. */
export type RequestCard = Omit<WaitingRequest, "discordId" | "personId"> & {
  /** Their server display name and @username, when the cache has them (never a ghost). */
  member: { displayName: string; username: string } | null;
};
export type RequestsResponse = { guild: { id: string; name: string; timezone: string }; officerChannelSet: boolean; waiting: RequestCard[] };
export type ApproveResponse = {
  status: "APPROVED";
  type: string;
  team: { id: string; name: string } | null;
  /** A Trial's review date on the team, else null. */
  reviewBy: string | null;
  /** A Freelancer's chosen teams, A to Z; null for any team (and for Raiders and Trials). */
  limit: string[] | null;
  ghost: boolean;
};
export type DeclineResponse = { status: "DECLINED"; askAgain: "week" | "now"; ghost: boolean };

/** The request's JSON object, or undefined when the body isn't one. */
async function jsonObject(c: Context): Promise<Record<string, unknown> | undefined> {
  try {
    const body: unknown = await c.req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** A decision's target: the request, and the team when one is named (a hostile id becomes the nil UUID, so 403). */
async function decisionTarget(c: Context): Promise<Target> {
  const memberId = asId(c.req.param("memberId"));
  const teamId = (await jsonObject(c))?.teamId;
  return teamId === undefined || teamId === null ? { memberId } : { memberId, teamId: asId(teamId) };
}

/** A core refusal as the API's answer (the codes in core's DECISION_REFUSALS); anything else is a 500. */
async function answerRefusal(c: Context, err: unknown) {
  if (err instanceof AccessDenied) return c.json({ error: "not_allowed", reason: siteReason(err.rule) }, 403);
  const refusal = await decisionRefusal(err);
  if (!refusal) throw err;
  const status = refusal.code === "own_request" ? 403 : refusal.code === "bad_reason" || refusal.code === "bad_request" ? 400 : 409;
  const { code, ...rest } = refusal;
  return c.json({ error: code, ...rest }, status);
}

const isGhost = async (memberId: string) =>
  (await prisma.guildMember.findUnique({ where: { id: memberId }, select: { person: { select: { isTest: true } } } }))?.person.isTest ?? false;

export function requestRoutes(app: Hono): void {
  guardedRoute(
    app,
    "GET",
    "/api/guilds/:guildId/requests",
    async (c) => {
      const { directory } = siteContext(c);
      const guild = await prisma.guild.findUniqueOrThrow({
        where: { id: asId(c.req.param("guildId")) },
        select: { id: true, name: true, timezone: true, serverId: true, alertsChannelId: true },
      });
      const waiting = await listJoinRequests(directory, actorFor(signedIn(c)), guild.id);
      const body: RequestsResponse = {
        guild: { id: guild.id, name: guild.name, timezone: guild.timezone },
        officerChannelSet: guild.alertsChannelId !== null,
        waiting: waiting.map(({ discordId, personId: _personId, ...w }) => ({
          ...w,
          member: w.isTest ? null : (directory.memberName(guild.serverId, discordId) ?? null),
        })),
      };
      return c.json(body);
    },
    { target: (c) => ({ guildId: asId(c.req.param("guildId")) }) },
  );

  guardedRoute(
    app,
    "POST",
    "/api/requests/:memberId/approve",
    async (c) => {
      const body = await jsonObject(c);
      if (!body) return c.json({ error: "bad_request" }, 400);
      const { directory } = siteContext(c);
      const memberId = asId(c.req.param("memberId"));
      const teamId = body.teamId === undefined || body.teamId === null ? undefined : asId(body.teamId);
      try {
        const row = await approveRequest(directory, actorFor(signedIn(c)), {
          memberId,
          requestedAt: body.requestedAt,
          type: body.type,
          ...(teamId ? { teamId } : {}),
          // A Freelancer's teams: "all" or the ids selected (the team limit); core checks the rest.
          ...(body.teams !== undefined ? { teams: body.teams as never } : {}),
        });
        const place = teamId
          ? await prisma.teamMember.findFirst({
              where: { teamId, personId: row.personId, endedAt: null },
              select: { reviewBy: true, team: { select: { id: true, name: true } } },
            })
          : null;
        // The place core stored, never the request's own words.
        if (!row.decidedType) throw new Error("An approved request has no place type.");
        const answer: ApproveResponse = {
          status: "APPROVED",
          type: row.decidedType,
          team: place?.team ?? null,
          reviewBy: place?.reviewBy?.toISOString() ?? null,
          limit: row.decidedType === "FREE_LANCER" ? await freelancerLimitOf(row.guildId, row.personId) : null,
          ghost: await isGhost(memberId),
        };
        return c.json(answer);
      } catch (err) {
        return answerRefusal(c, err);
      }
    },
    { target: decisionTarget },
  );

  guardedRoute(
    app,
    "POST",
    "/api/requests/:memberId/decline",
    async (c) => {
      const body = await jsonObject(c);
      if (!body) return c.json({ error: "bad_request" }, 400);
      const { directory } = siteContext(c);
      const memberId = asId(c.req.param("memberId"));
      try {
        await declineRequest(directory, actorFor(signedIn(c)), {
          memberId,
          requestedAt: body.requestedAt,
          reason: body.reason === "" ? undefined : body.reason,
          askAgain: body.askAgain,
        });
        const answer: DeclineResponse = { status: "DECLINED", askAgain: body.askAgain as "week" | "now", ghost: await isGhost(memberId) };
        return c.json(answer);
      } catch (err) {
        return answerRefusal(c, err);
      }
    },
    { target: decisionTarget },
  );
}
