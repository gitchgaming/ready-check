import type { Context, Hono } from "hono";
import { z } from "zod";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Target } from "@ready-check/core/accessControl.js";
import { addToTeam, changeType, endPlace, removalPreview, removeFromGuild, type RemovalPreview } from "@ready-check/core/teams.js";
import { addFreelancer, endFreelancer, freelancerCandidates, restoreFreelancer } from "@ready-check/core/freelancers.js";
import { addCandidates, placeRefusal, restorePlace, undoAdd, undoChangeType, undoCheck, type AddCandidate, type PlaceRefusal } from "@ready-check/core/places.js";
import { actorFor, guardedRoute, signedIn, siteContext, siteReason } from "./access.js";

// Feature 4, slice 1: Add, Take off, Make a Freelancer, Remove as
// Freelancer, and their Undos, behind roster.manage and freelancer.manage.
// Every rule is core's; the guild comes from the records. Refusals are
// core's PLACE_REFUSALS codes, worded in text.ts (text.manage.refusal).

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const uuid = z.uuid();
const idParam = (c: Context, name: string) => {
  const parsed = uuid.safeParse(c.req.param(name));
  return parsed.success ? parsed.data : NIL_UUID;
};

type MemberName = { displayName: string; username: string } | null;

export type CandidatesResponse = {
  people: (Omit<AddCandidate, "discordId" | "displayName"> & { member: MemberName })[];
};
export type FreelancerCandidatesResponse = {
  people: { personId: string; member: MemberName; characters: { id: string; firstName: string; lastName: string; class: string }[] }[];
};
/** A change's answer: what an Undo button needs (the row's id and version) and when it happened. */
export type ChangeResponse = { id: string; version: number; at: string };
export type UndoCheckResponse = { ok: true } | { ok: false; refusal: PlaceRefusal };
export type RemovalResponse = RemovalPreview;

async function readBody(c: Context): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await c.req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const versionOf = (raw: unknown): number | null => (typeof raw === "number" && Number.isInteger(raw) && raw > 0 ? raw : null);

/** Runs a change, turning core's refusals into answers: 403 for access, 400 for a request no page sends, 409 for the rest. */
async function refusing(c: Context, run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof AccessDenied) return c.json({ error: "not_allowed", reason: siteReason(err.rule) }, 403);
    const refusal = placeRefusal(err);
    if (!refusal) throw err;
    return c.json({ error: refusal.code, ...refusal }, refusal.code === "bad_request" ? 400 : 409);
  }
}

async function teamTarget(c: Context): Promise<Target> {
  const teamId = idParam(c, "teamId");
  const team = await prisma.team.findUnique({ where: { id: teamId }, select: { guildId: true } });
  return { guildId: team?.guildId ?? NIL_UUID, teamId };
}

async function serverOfGuild(guildId: string): Promise<string> {
  return (await prisma.guild.findUniqueOrThrow({ where: { id: guildId }, select: { serverId: true } })).serverId;
}

export function manageRoutes(app: Hono): void {
  guardedRoute(
    app,
    "GET",
    "/api/teams/:teamId/candidates",
    async (c) => {
      const { directory } = siteContext(c);
      const teamId = idParam(c, "teamId");
      return refusing(c, async () => {
        const people = await addCandidates(directory, actorFor(signedIn(c)), teamId);
        const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { guildId: true } });
        const serverId = await serverOfGuild(team.guildId);
        const body: CandidatesResponse = {
          people: people.map(({ discordId, displayName: _d, ...p }) => ({ ...p, member: directory.memberName(serverId, discordId) ?? null })),
        };
        return c.json(body);
      });
    },
    { target: teamTarget },
  );

  guardedRoute(
    app,
    "POST",
    "/api/teams/:teamId/places",
    async (c) => {
      const body = await readBody(c);
      if (!body) return c.json({ error: "bad_request" }, 400);
      const { personId, type, mainId, alsoFreelances } = body;
      if (typeof personId !== "string" || (mainId !== undefined && typeof mainId !== "string") || (alsoFreelances !== undefined && typeof alsoFreelances !== "boolean")) {
        return c.json({ error: "bad_request" }, 400);
      }
      const { directory } = siteContext(c);
      return refusing(c, async () => {
        const place = await addToTeam(directory, actorFor(signedIn(c)), {
          teamId: idParam(c, "teamId"),
          personId,
          type,
          ...(mainId !== undefined ? { mainId } : {}),
          ...(alsoFreelances !== undefined ? { alsoFreelances } : {}),
        });
        const answer: ChangeResponse = { id: place.id, version: place.version, at: place.addedAt.toISOString() };
        return c.json(answer);
      });
    },
    { target: teamTarget },
  );

  const placeTarget = (c: Context): Target => ({ teamMemberId: idParam(c, "teamMemberId") });

  guardedRoute(
    app,
    "POST",
    "/api/places/:teamMemberId/end",
    async (c) => {
      const body = await readBody(c);
      if (!body || (body.reason !== undefined && typeof body.reason !== "string")) return c.json({ error: "bad_request" }, 400);
      const { directory } = siteContext(c);
      const id = idParam(c, "teamMemberId");
      return refusing(c, async () => {
        const version = versionOf(body.version);
        await endPlace(directory, actorFor(signedIn(c)), id, { reason: body.reason, ...(version !== null ? { version } : {}) });
        const place = await prisma.teamMember.findUniqueOrThrow({ where: { id } });
        const answer: ChangeResponse = { id, version: place.version, at: (place.endedAt ?? new Date()).toISOString() };
        return c.json(answer);
      });
    },
    { target: placeTarget },
  );

  // Slice 2: Raider to Trial or back. The version is the row the menu showed.
  guardedRoute(
    app,
    "POST",
    "/api/places/:teamMemberId/type",
    async (c) => {
      const body = await readBody(c);
      const version = versionOf(body?.version);
      if (!body || version === null || (body.type !== "RAIDER" && body.type !== "TRIAL")) return c.json({ error: "bad_request" }, 400);
      const { directory } = siteContext(c);
      return refusing(c, async () => {
        const place = await changeType(directory, actorFor(signedIn(c)), idParam(c, "teamMemberId"), body.type, { version });
        const answer: ChangeResponse = { id: place.id, version: place.version, at: new Date().toISOString() };
        return c.json(answer);
      });
    },
    { target: placeTarget },
  );

  for (const [path, run] of [
    ["/api/places/:teamMemberId/restore", restorePlace],
    ["/api/places/:teamMemberId/undo-add", undoAdd],
    ["/api/places/:teamMemberId/undo-type", undoChangeType],
  ] as const) {
    guardedRoute(
      app,
      "POST",
      path,
      async (c) => {
        const body = await readBody(c);
        const version = versionOf(body?.version);
        if (version === null) return c.json({ error: "bad_request" }, 400);
        const { directory } = siteContext(c);
        return refusing(c, async () => {
          await run(directory, actorFor(signedIn(c)), idParam(c, "teamMemberId"), version);
          return c.json({ ok: true });
        });
      },
      { target: placeTarget },
    );
  }

  guardedRoute(
    app,
    "GET",
    "/api/places/:teamMemberId/undo",
    async (c) => {
      const version = versionOf(Number(c.req.query("version")));
      const kind = c.req.query("kind");
      if (version === null || (kind !== "restore" && kind !== "add" && kind !== "type")) return c.json({ error: "bad_request" }, 400);
      const { directory } = siteContext(c);
      return refusing(c, async () => {
        const result = await undoCheck(directory, actorFor(signedIn(c)), { kind, teamMemberId: idParam(c, "teamMemberId"), version });
        const answer: UndoCheckResponse = result === true ? { ok: true } : { ok: false, refusal: result };
        return c.json(answer);
      });
    },
    { target: placeTarget },
  );

  // Slice 3: Remove from the guild. The preview names what it ends; Remove
  // sends back its version and fingerprint, so a changed list does nothing
  // (409 removal_changed or stale) and the page shows the new one.
  const memberTarget = (c: Context): Target => ({ guildId: idParam(c, "guildId"), personId: idParam(c, "personId") });
  guardedRoute(
    app,
    "GET",
    "/api/guilds/:guildId/members/:personId/removal",
    async (c) => {
      const { directory } = siteContext(c);
      return refusing(c, async () => {
        const body: RemovalResponse = await removalPreview(directory, actorFor(signedIn(c)), { guildId: idParam(c, "guildId"), personId: idParam(c, "personId") });
        return c.json(body);
      });
    },
    { target: memberTarget },
  );
  guardedRoute(
    app,
    "POST",
    "/api/guilds/:guildId/members/:personId/remove",
    async (c) => {
      const body = await readBody(c);
      const version = versionOf(body?.version);
      if (!body || version === null || typeof body.fingerprint !== "string" || (body.reason !== undefined && typeof body.reason !== "string")) {
        return c.json({ error: "bad_request" }, 400);
      }
      const { directory } = siteContext(c);
      return refusing(c, async () => {
        await removeFromGuild(directory, actorFor(signedIn(c)), {
          guildId: idParam(c, "guildId"),
          personId: idParam(c, "personId"),
          reason: body.reason,
          version,
          fingerprint: body.fingerprint as string,
        });
        return c.json({ ok: true });
      });
    },
    { target: memberTarget },
  );

  // Guild Freelancers: Make a Freelancer, Remove as Freelancer and its Undo.
  guardedRoute(
    app,
    "GET",
    "/api/guilds/:guildId/freelancers/candidates",
    async (c) => {
      const { directory } = siteContext(c);
      const guildId = idParam(c, "guildId");
      return refusing(c, async () => {
        const people = await freelancerCandidates(directory, actorFor(signedIn(c)), guildId);
        const serverId = await serverOfGuild(guildId);
        const body: FreelancerCandidatesResponse = {
          people: people.map(({ discordId, displayName: _d, ...p }) => ({ ...p, member: directory.memberName(serverId, discordId) ?? null })),
        };
        return c.json(body);
      });
    },
    { target: (c) => ({ guildId: idParam(c, "guildId") }) },
  );

  guardedRoute(
    app,
    "POST",
    "/api/guilds/:guildId/freelancers",
    async (c) => {
      const body = await readBody(c);
      if (!body || typeof body.personId !== "string") return c.json({ error: "bad_request" }, 400);
      const { directory } = siteContext(c);
      const personId = body.personId;
      return refusing(c, async () => {
        const row = await addFreelancer(directory, actorFor(signedIn(c)), { guildId: idParam(c, "guildId"), personId });
        const answer: ChangeResponse = { id: row.id, version: row.version, at: row.addedAt.toISOString() };
        return c.json(answer);
      });
    },
    { target: (c) => ({ guildId: idParam(c, "guildId") }) },
  );

  const freelancerTarget = (c: Context): Target => ({ guildFreelancerId: idParam(c, "guildFreelancerId") });

  guardedRoute(
    app,
    "POST",
    "/api/freelancers/:guildFreelancerId/end",
    async (c) => {
      const body = await readBody(c);
      if (!body || (body.reason !== undefined && typeof body.reason !== "string")) return c.json({ error: "bad_request" }, 400);
      const { directory } = siteContext(c);
      const id = idParam(c, "guildFreelancerId");
      return refusing(c, async () => {
        const version = versionOf(body.version);
        await endFreelancer(directory, actorFor(signedIn(c)), id, { reason: body.reason, ...(version !== null ? { version } : {}) });
        const row = await prisma.guildFreelancer.findUniqueOrThrow({ where: { id } });
        const answer: ChangeResponse = { id, version: row.version, at: (row.endedAt ?? new Date()).toISOString() };
        return c.json(answer);
      });
    },
    { target: freelancerTarget },
  );

  guardedRoute(
    app,
    "POST",
    "/api/freelancers/:guildFreelancerId/restore",
    async (c) => {
      const body = await readBody(c);
      const version = versionOf(body?.version);
      if (version === null) return c.json({ error: "bad_request" }, 400);
      const { directory } = siteContext(c);
      return refusing(c, async () => {
        await restoreFreelancer(directory, actorFor(signedIn(c)), idParam(c, "guildFreelancerId"), version);
        return c.json({ ok: true });
      });
    },
    { target: freelancerTarget },
  );

  guardedRoute(
    app,
    "GET",
    "/api/freelancers/:guildFreelancerId/undo",
    async (c) => {
      const version = versionOf(Number(c.req.query("version")));
      if (version === null) return c.json({ error: "bad_request" }, 400);
      const { directory } = siteContext(c);
      return refusing(c, async () => {
        const result = await undoCheck(directory, actorFor(signedIn(c)), { kind: "freelancer", guildFreelancerId: idParam(c, "guildFreelancerId"), version });
        const answer: UndoCheckResponse = result === true ? { ok: true } : { ok: false, refusal: result };
        return c.json(answer);
      });
    },
    { target: freelancerTarget },
  );
}
