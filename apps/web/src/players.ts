import type { Context, Hono } from "hono";
import { z } from "zod";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Target } from "@ready-check/core/accessControl.js";
import { quickLook } from "@ready-check/core/quickLook.js";
import { InvalidNote, notedCharacter, PlayerNotFound, playerPage, setOfficerNote, type PlayerRef } from "@ready-check/core/players.js";
import { actorFor, guardedRoute, signedIn, siteContext, siteReason } from "./access.js";

// The player page (officers): one place on a team, or a
// Freelancer (core's playerPage, roster.manage), with the Discord name from the member cache, and the
// guild's officer note on their roster main (note.write). Its actions are
// manage.ts's (Change type, Take off, Remove from the guild).

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const uuid = z.uuid();
const idParam = (c: Context, name: string) => {
  const parsed = uuid.safeParse(c.req.param(name));
  return parsed.success ? parsed.data : NIL_UUID;
};

async function placeTarget(c: Context): Promise<Target> {
  const id = idParam(c, "teamMemberId");
  const place = await prisma.teamMember.findUnique({ where: { id }, select: { teamId: true, team: { select: { guildId: true } } } });
  return { guildId: place?.team.guildId ?? NIL_UUID, teamId: place?.teamId ?? NIL_UUID, teamMemberId: id };
}

async function memberTarget(c: Context): Promise<Target> {
  const id = idParam(c, "memberId");
  const member = await prisma.guildMember.findUnique({ where: { id }, select: { guildId: true } });
  return { guildId: member?.guildId ?? NIL_UUID, memberId: id };
}

/** note.write names the guild and the character the page shows. */
async function placeNoteTarget(c: Context): Promise<Target> {
  return noteTarget({ teamMemberId: idParam(c, "teamMemberId") });
}
async function memberNoteTarget(c: Context): Promise<Target> {
  return noteTarget({ memberId: idParam(c, "memberId") });
}
async function noteTarget(ref: PlayerRef): Promise<Target> {
  const found = await notedCharacter(ref);
  return { guildId: found?.guildId ?? NIL_UUID, characterId: found?.characterId ?? NIL_UUID };
}

export type PlayerPageResponse = Awaited<ReturnType<typeof playerPage>> & { member: { displayName: string; username: string } | null };

function refusal(c: Context, err: unknown) {
  if (err instanceof AccessDenied) return c.json({ error: "not_allowed", reason: siteReason(err.rule) }, 403);
  if (err instanceof PlayerNotFound) return c.json({ error: "not_found" }, 404);
  if (err instanceof InvalidNote) return c.json({ error: "invalid", field: "note" }, 400);
  throw err;
}

/** The two ways to name a player: their place on a team, or a Freelancer's membership of the guild. */
const REFS = [
  { path: "/api/places/:teamMemberId", ref: (c: Context) => ({ teamMemberId: idParam(c, "teamMemberId") }), target: placeTarget, note: placeNoteTarget },
  { path: "/api/members/:memberId", ref: (c: Context) => ({ memberId: idParam(c, "memberId"), teamId: c.req.query("team") }), target: memberTarget, note: memberNoteTarget },
] as const;

export function playerRoutes(app: Hono): void {
  for (const { path, ref, target, note } of REFS) {
    guardedRoute(
      app,
      "GET",
      `${path}/player`,
      async (c) => {
        try {
          const { directory } = siteContext(c);
          const page = await playerPage(directory, actorFor(signedIn(c)), ref(c));
          const answer: PlayerPageResponse = { ...page, member: directory.memberName(page.guild.serverId, page.discordId) ?? null };
          return c.json(answer);
        } catch (err) {
          return refusal(c, err);
        }
      },
      { target },
    );

    // The Roster's quick look: whoever may see the Roster (roster.view); core holds back what's officers' only.
    guardedRoute(
      app,
      "GET",
      `${path}/quick`,
      async (c) => {
        try {
          return c.json(await quickLook(siteContext(c).directory, actorFor(signedIn(c)), ref(c)));
        } catch (err) {
          return refusal(c, err);
        }
      },
      { target },
    );

    guardedRoute(
      app,
      "PUT",
      `${path}/note`,
      async (c) => {
        const body: unknown = await c.req.json().catch(() => undefined);
        if (!body || typeof body !== "object" || Array.isArray(body)) return c.json({ error: "bad_request" }, 400);
        try {
          // ?team= is only for reading (the Lineup's card): a note goes on the place the membership names (engineering).
          return c.json(await setOfficerNote(siteContext(c).directory, actorFor(signedIn(c)), { ...ref(c), teamId: undefined, text: (body as Record<string, unknown>).text }));
        } catch (err) {
          return refusal(c, err);
        }
      },
      { target: note },
    );
  }
}
