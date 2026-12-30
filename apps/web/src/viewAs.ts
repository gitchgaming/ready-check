import type { Context, Hono } from "hono";
import { z } from "zod";
import { AccessDenied, checkAccess } from "@ready-check/core/accessControl.js";
import { prisma } from "@ready-check/core/db.js";
import { setTestOfficer, startViewAs, stopViewAs, viewAsCandidates, ViewAsRefused } from "@ready-check/core/viewAs.js";
import { actorFor, guardedRoute, signedIn, siteContext, siteReason, siteRefusal, type SignedIn } from "./access.js";

// View as (staging only; the MVP canvas's "View as (staging)" page and
// Security's conditions). These routes are "session" in the route table: a
// leader seen as someone else is still themselves here, so they can pick
// someone else or come back. Every check is on the real person: site.enter
// here, then site.viewAs (or ghosts.officer) in core.

const uuid = z.uuid();
const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const asId = (v: unknown) => {
  const parsed = uuid.safeParse(v);
  return parsed.success ? parsed.data : NIL_UUID;
};

function refused(c: Context, err: unknown) {
  if (err instanceof AccessDenied) return c.json({ error: "not_allowed", reason: siteReason(err.rule) }, 403);
  if (err instanceof ViewAsRefused) return c.json({ error: err.code }, err.code === "ghosts_off" ? 404 : 400);
  throw err;
}

/** The guild the picker opens on: the one asked for, else the first the real person leads. */
async function pickerGuild(c: Context, real: SignedIn, asked: string | undefined): Promise<string | undefined> {
  if (asked) return asId(asked);
  const { directory, allowedServerIds } = siteContext(c);
  const guilds = await prisma.guild.findMany({ where: { serverId: { in: [...allowedServerIds] } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true } });
  for (const g of guilds) if (await checkAccess(directory, actorFor(real), "site.viewAs", { guildId: g.id }, { allowedServerIds })) return g.id;
  return undefined;
}

async function body(c: Context): Promise<Record<string, unknown> | undefined> {
  const b: unknown = await c.req.json().catch(() => undefined);
  return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : undefined;
}

export function viewAsRoutes(app: Hono): void {
  guardedRoute(app, "GET", "/api/view-as", async (c) => {
    const real = signedIn(c);
    const reason = await siteRefusal(c, real);
    if (reason) return c.json({ error: "not_allowed", reason }, 403);
    const { directory, allowedServerIds } = siteContext(c);
    const guildId = await pickerGuild(c, real, c.req.query("guild"));
    if (!guildId) return c.json({ error: "not_allowed", reason: "not_allowed" }, 403);
    try {
      const people = await viewAsCandidates(directory, actorFor(real), guildId, allowedServerIds);
      const guild = await prisma.guild.findUniqueOrThrow({ where: { id: guildId }, select: { id: true, name: true } });
      return c.json({ guild, people });
    } catch (err) {
      return refused(c, err);
    }
  });

  guardedRoute(app, "POST", "/api/view-as", async (c) => {
    const real = signedIn(c);
    const reason = await siteRefusal(c, real);
    if (reason) return c.json({ error: "not_allowed", reason }, 403);
    const b = await body(c);
    if (!b || typeof b.guildId !== "string" || typeof b.personId !== "string") return c.json({ error: "bad_request" }, 400);
    const { directory, allowedServerIds } = siteContext(c);
    try {
      const ghost = await startViewAs(directory, { kind: "person", person: { id: real.person.id, discordId: real.discordId } }, real.sessionId, { guildId: asId(b.guildId), personId: asId(b.personId) }, allowedServerIds);
      return c.json({ viewing: ghost.id });
    } catch (err) {
      return refused(c, err);
    }
  });

  // Back to me: always allowed, and only ever this session's own choice.
  guardedRoute(app, "DELETE", "/api/view-as", async (c) => {
    const real = signedIn(c);
    await stopViewAs(real.sessionId, real.person.id);
    // Cleared either way; someone the site keeps out hears no more than anywhere else.
    const reason = await siteRefusal(c, real);
    if (reason) return c.json({ error: "not_allowed", reason }, 403);
    return c.json({ viewing: null });
  });

  guardedRoute(app, "PUT", "/api/view-as/officer", async (c) => {
    const real = signedIn(c);
    const reason = await siteRefusal(c, real);
    if (reason) return c.json({ error: "not_allowed", reason }, 403);
    const b = await body(c);
    if (!b || typeof b.guildId !== "string" || typeof b.personId !== "string" || typeof b.on !== "boolean") return c.json({ error: "bad_request" }, 400);
    try {
      await setTestOfficer(siteContext(c).directory, actorFor(real), { guildId: asId(b.guildId), personId: asId(b.personId), on: b.on });
      return c.json({ officer: b.on });
    } catch (err) {
      return refused(c, err);
    }
  });
}
