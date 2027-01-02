import type { Context, Hono } from "hono";
import { z } from "zod";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Target } from "@ready-check/core/accessControl.js";
import { repostJoinPost, repostSchedulePost, setJoinPost, setSchedulePostChannel } from "@ready-check/core/discordPosts.js";
import { RaidRefused } from "@ready-check/core/raidNights.js";
import { NothingToChange } from "@ready-check/core/teams.js";
import { actorFor, guardedRoute, signedIn, siteContext, siteReason } from "./access.js";
import { missingPermissions } from "./setup.js";

// Discord posts (the setup wizard's step and the summary): where the bot
// posts a team's schedule and the guild's Ask to join post, and that post's
// message. Core holds the rules and audits; the channel is checked here,
// since only the site's directory knows channels: it must be in the
// guild's own server, and the bot must be able to post and edit there.

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const uuid = z.uuid();
const snowflake = z.string().regex(/^\d{17,20}$/);
const idParam = (c: Context, name: string) => {
  const parsed = uuid.safeParse(c.req.param(name));
  return parsed.success ? parsed.data : NIL_UUID;
};

const guildTarget = (c: Context): Target => ({ guildId: idParam(c, "guildId") });
const teamTarget = async (c: Context): Promise<Target> => {
  const row = await prisma.team.findUnique({ where: { id: idParam(c, "teamId") }, select: { id: true, guildId: true } });
  return { guildId: row?.guildId ?? NIL_UUID, teamId: row?.id ?? NIL_UUID };
};

async function bodyOf(c: Context): Promise<Record<string, unknown> | undefined> {
  const body: unknown = await c.req.json().catch(() => undefined);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;
}

/** The chosen channel, checked in the server: undefined when it's fine (or none), else the answer to send. */
function checkChannel(c: Context, serverId: string, raw: unknown): Response | undefined {
  if (raw === null) return undefined;
  const id = snowflake.safeParse(raw);
  if (!id.success) return c.json({ error: "bad_request", field: "channelId" }, 400);
  const channel = siteContext(c).directory.listChannels(serverId).find((ch) => ch.id === id.data);
  if (!channel) return c.json({ error: "bad_request", field: "channelId" }, 400);
  const missing = missingPermissions(channel);
  return missing.length ? c.json({ error: "bot_cannot_post", missing }, 422) : undefined;
}

async function answer(c: Context, work: () => Promise<unknown>): Promise<Response> {
  try {
    await work();
    return c.json({ ok: true });
  } catch (err) {
    if (err instanceof NothingToChange) return c.json({ ok: true });
    if (err instanceof AccessDenied) return c.json({ error: "not_allowed", reason: siteReason(err.rule) }, 403);
    if (err instanceof RaidRefused) return c.json({ error: err.code, field: err.code === "bad_input" ? "message" : "" }, err.code === "bad_input" ? 400 : 404);
    throw err;
  }
}

export function postRoutes(app: Hono): void {
  guardedRoute(
    app,
    "PUT",
    "/api/guilds/:guildId/join-post",
    async (c) => {
      const body = await bodyOf(c);
      if (!body || !("channelId" in body)) return c.json({ error: "bad_request", field: "body" }, 400);
      const guild = await prisma.guild.findUniqueOrThrow({ where: { id: idParam(c, "guildId") } });
      const refused = checkChannel(c, guild.serverId, body.channelId);
      if (refused) return refused;
      return answer(c, () =>
        setJoinPost(siteContext(c).directory, actorFor(signedIn(c)), { guildId: guild.id, channelId: body.channelId, message: body.message ?? null }),
      );
    },
    { target: guildTarget },
  );

  guardedRoute(
    app,
    "PUT",
    "/api/teams/:teamId/schedule-post",
    async (c) => {
      const body = await bodyOf(c);
      if (!body || !("channelId" in body)) return c.json({ error: "bad_request", field: "body" }, 400);
      const team = await prisma.team.findUniqueOrThrow({ where: { id: idParam(c, "teamId") }, include: { guild: { select: { serverId: true } } } });
      const refused = checkChannel(c, team.guild.serverId, body.channelId);
      if (refused) return refused;
      return answer(c, () => setSchedulePostChannel(siteContext(c).directory, actorFor(signedIn(c)), { teamId: team.id, channelId: body.channelId }));
    },
    { target: teamTarget },
  );

  // Settings' Repost: the old message goes, and the bot posts a new one.
  guardedRoute(app, "POST", "/api/guilds/:guildId/join-post/repost", (c) =>
    answer(c, () => repostJoinPost(siteContext(c).directory, actorFor(signedIn(c)), { guildId: idParam(c, "guildId") })),
  { target: guildTarget });

  guardedRoute(app, "POST", "/api/teams/:teamId/schedule-post/repost", (c) =>
    answer(c, () => repostSchedulePost(siteContext(c).directory, actorFor(signedIn(c)), { teamId: idParam(c, "teamId") })),
  { target: teamTarget });
}
