import type { Context, Hono } from "hono";
import { z } from "zod";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Target } from "@ready-check/core/accessControl.js";
import { archivedMember, listArchived, NotArchived, reinstateMember, reinstateRefusal, type ArchivedMember } from "@ready-check/core/archive.js";
import { actorFor, guardedRoute, signedIn, siteContext, siteReason } from "./access.js";

// The Archive (member.reinstate, officers): the guild's archived members,
// one archived member for their player page, and Reinstate with the places
// the officer chose there. Names come from the member cache, never stored.
// Refusals are core's REINSTATE_REFUSALS codes, worded in text.archive.

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const uuid = z.uuid();
const idParam = (c: Context, name: string) => {
  const parsed = uuid.safeParse(c.req.param(name));
  return parsed.success ? parsed.data : NIL_UUID;
};

type MemberName = { displayName: string; username: string } | null;
/** One archived person as the pages get them: no Discord id. */
export type ArchivedPerson = Omit<ArchivedMember, "discordId"> & { member: MemberName };
export type ArchiveResponse = { guild: { id: string; name: string; timezone: string }; people: ArchivedPerson[] };
export type ArchivedResponse = ArchivedPerson & { guild: { id: string; name: string; timezone: string } };

async function memberTarget(c: Context): Promise<Target> {
  const id = idParam(c, "memberId");
  const member = await prisma.guildMember.findUnique({ where: { id }, select: { guildId: true } });
  return { guildId: member?.guildId ?? NIL_UUID, memberId: id };
}

function refusal(c: Context, err: unknown) {
  if (err instanceof AccessDenied) return c.json({ error: "not_allowed", reason: siteReason(err.rule) }, 403);
  if (err instanceof NotArchived) return c.json({ error: "not_found" }, 404);
  const r = reinstateRefusal(err);
  if (r) return c.json({ error: r.code, ...r }, r.code === "bad_place" ? 400 : 409);
  throw err;
}

export function archiveRoutes(app: Hono): void {
  guardedRoute(
    app,
    "GET",
    "/api/guilds/:guildId/archive",
    async (c) => {
      const { directory } = siteContext(c);
      const guildId = idParam(c, "guildId");
      try {
        const people = await listArchived(directory, actorFor(signedIn(c)), guildId);
        const guild = await prisma.guild.findUniqueOrThrow({ where: { id: guildId }, select: { id: true, name: true, timezone: true, serverId: true } });
        const body: ArchiveResponse = {
          guild: { id: guild.id, name: guild.name, timezone: guild.timezone },
          people: people.map(({ discordId, ...p }) => ({ ...p, member: directory.memberName(guild.serverId, discordId) ?? null })),
        };
        return c.json(body);
      } catch (err) {
        return refusal(c, err);
      }
    },
    { target: (c) => ({ guildId: idParam(c, "guildId") }) },
  );

  guardedRoute(
    app,
    "GET",
    "/api/members/:memberId/archived",
    async (c) => {
      const { directory } = siteContext(c);
      try {
        const { discordId, ...a } = await archivedMember(directory, actorFor(signedIn(c)), idParam(c, "memberId"));
        const serverId = (await prisma.guild.findUniqueOrThrow({ where: { id: a.guild.id }, select: { serverId: true } })).serverId;
        const body: ArchivedResponse = { ...a, member: directory.memberName(serverId, discordId) ?? null };
        return c.json(body);
      } catch (err) {
        return refusal(c, err);
      }
    },
    { target: memberTarget },
  );

  guardedRoute(
    app,
    "POST",
    "/api/members/:memberId/reinstate",
    async (c) => {
      const body: unknown = await c.req.json().catch(() => undefined);
      if (!body || typeof body !== "object" || Array.isArray(body)) return c.json({ error: "bad_request" }, 400);
      const { version, places } = body as Record<string, unknown>;
      try {
        const result = await reinstateMember(siteContext(c).directory, actorFor(signedIn(c)), { memberId: idParam(c, "memberId"), version, places });
        return c.json({ ok: true, ...result });
      } catch (err) {
        return refusal(c, err);
      }
    },
    { target: memberTarget },
  );
}
