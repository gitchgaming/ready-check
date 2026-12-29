import type { Context, Hono } from "hono";
import { z } from "zod";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Target } from "@ready-check/core/accessControl.js";
import { InvalidNote, PlayerNotFound, playerPage, setOfficerNote } from "@ready-check/core/players.js";
import { actorFor, guardedRoute, signedIn, siteContext, siteReason } from "./access.js";

// The player page (officers): one place on a team (core's playerPage,
// roster.manage), with the Discord name from the member cache, and the
// guild's officer note on their roster main (note.write). Its actions are
// manage.ts's (Change type, Take off, Remove from the guild).

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const uuid = z.uuid();
const idParam = (c: Context) => {
  const parsed = uuid.safeParse(c.req.param("teamMemberId"));
  return parsed.success ? parsed.data : NIL_UUID;
};

async function placeTarget(c: Context): Promise<Target> {
  const id = idParam(c);
  const place = await prisma.teamMember.findUnique({ where: { id }, select: { teamId: true, team: { select: { guildId: true } } } });
  return { guildId: place?.team.guildId ?? NIL_UUID, teamId: place?.teamId ?? NIL_UUID, teamMemberId: id };
}

async function noteTarget(c: Context): Promise<Target> {
  const id = idParam(c);
  const main = await prisma.rosterCharacter.findFirst({ where: { teamMemberId: id, endedAt: null, isMain: true }, select: { characterId: true, guildId: true } });
  return { guildId: main?.guildId ?? NIL_UUID, characterId: main?.characterId ?? NIL_UUID };
}

export type PlayerPageResponse = Awaited<ReturnType<typeof playerPage>> & { member: { displayName: string; username: string } | null };

function refusal(c: Context, err: unknown) {
  if (err instanceof AccessDenied) return c.json({ error: "not_allowed", reason: siteReason(err.rule) }, 403);
  if (err instanceof PlayerNotFound) return c.json({ error: "not_found" }, 404);
  if (err instanceof InvalidNote) return c.json({ error: "invalid", field: "note" }, 400);
  throw err;
}

export function playerRoutes(app: Hono): void {
  guardedRoute(
    app,
    "GET",
    "/api/places/:teamMemberId/player",
    async (c) => {
      try {
        const { directory } = siteContext(c);
        const page = await playerPage(directory, actorFor(signedIn(c)), idParam(c));
        const answer: PlayerPageResponse = { ...page, member: directory.memberName(page.guild.serverId, page.discordId) ?? null };
        return c.json(answer);
      } catch (err) {
        return refusal(c, err);
      }
    },
    { target: placeTarget },
  );

  guardedRoute(
    app,
    "PUT",
    "/api/places/:teamMemberId/note",
    async (c) => {
      const body: unknown = await c.req.json().catch(() => undefined);
      if (!body || typeof body !== "object" || Array.isArray(body)) return c.json({ error: "bad_request" }, 400);
      try {
        return c.json(await setOfficerNote(siteContext(c).directory, actorFor(signedIn(c)), { teamMemberId: idParam(c), text: (body as Record<string, unknown>).text }));
      } catch (err) {
        return refusal(c, err);
      }
    },
    { target: noteTarget },
  );
}
