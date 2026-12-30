import { featureOn } from "@ready-check/core/features.js";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { prisma } from "@ready-check/core/db.js";
import { createTeam, getRoster, listTeams, renameTeam, TeamNameTaken, TeamRemoved, type RosterEntry, type TeamSummary } from "@ready-check/core/teams.js";
import type { Target } from "@ready-check/core/accessControl.js";
import { AccessDenied, checkAccess } from "@ready-check/core/accessControl.js";
import { freelancersWithNoTeam, pickTeamsRefusal, setFreelancerTeams, type FreelancerWithNoTeam } from "@ready-check/core/freelancers.js";
import { InvalidGuildInput } from "@ready-check/core/guilds.js";
import { actorFor, guardedRoute, signedIn, siteContext, siteReason } from "./access.js";

// E6.1: the roster page's reads, behind roster.view (officers until E10).
// Every rule is core's (listTeams, getRoster); the guild is always resolved
// from the records, never from the request.

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const uuid = z.uuid();
const idParam = (c: Context, name: string) => {
  const parsed = uuid.safeParse(c.req.param(name));
  return parsed.success ? parsed.data : NIL_UUID;
};

/** A team's target, its guild read from the team row; an unknown team checks against no guild at all (403). */
async function teamTarget(c: Context): Promise<Target> {
  const teamId = idParam(c, "teamId");
  const team = await prisma.team.findUnique({ where: { id: teamId }, select: { guildId: true } });
  return { guildId: team?.guildId ?? NIL_UUID, teamId };
}

export type TeamsResponse = { guild: { id: string; name: string }; teams: TeamSummary[] };
/** canManage: roster.manage passes, so rows open the player page and Add player shows; raiders get neither. */
export type RosterResponse = { team: TeamSummary & { guildId: string }; roster: RosterEntry[]; canManage: boolean };
/** Freelancers with no team to sign up for, named from the member cache (never stored names beyond the person's own). */
export type NoTeamResponse = {
  freelancers: (Omit<FreelancerWithNoTeam, "discordId" | "personId" | "displayName"> & { member: { displayName: string; username: string } | null })[];
};
export type PickTeamsResponse = { teams: string[] | null };
export type TeamResponse = { team: { id: string; name: string } };

/** The body's name, or undefined for a body that isn't an object. */
async function nameIn(c: Context): Promise<{ name: unknown } | undefined> {
  const body: unknown = await c.req.json().catch(() => undefined);
  if (!body || typeof body !== "object" || Array.isArray(body)) return undefined;
  return { name: (body as Record<string, unknown>).name };
}

/** A create's or rename's refusal; anything else throws. */
function teamRefusal(c: Context, err: unknown) {
  if (err instanceof AccessDenied) return c.json({ error: "not_allowed", reason: siteReason(err.rule) }, 403);
  if (err instanceof InvalidGuildInput) return c.json({ error: "invalid", field: "name" }, 400);
  if (err instanceof TeamNameTaken) return c.json({ error: "name_taken" }, 409);
  if (err instanceof TeamRemoved) return c.json({ error: "team_removed" }, 404);
  throw err;
}

export function rosterRoutes(app: Hono): void {
  // The plan's piece 2: create and rename teams on the setup page
  // (team.manage). Core holds every rule: guild names' rules, unique among
  // the guild's live teams ignoring capitals, audited and announced.
  guardedRoute(
    app,
    "POST",
    "/api/guilds/:guildId/teams",
    async (c) => {
      const body = await nameIn(c);
      if (!body) return c.json({ error: "bad_request" }, 400);
      try {
        const team = await createTeam(siteContext(c).directory, actorFor(signedIn(c)), { guildId: idParam(c, "guildId"), name: body.name });
        const answer: TeamResponse = { team: { id: team.id, name: team.name } };
        return c.json(answer, 201);
      } catch (err) {
        return teamRefusal(c, err);
      }
    },
    { target: (c) => ({ guildId: idParam(c, "guildId") }) },
  );

  guardedRoute(
    app,
    "PATCH",
    "/api/teams/:teamId",
    async (c) => {
      const body = await nameIn(c);
      if (!body) return c.json({ error: "bad_request" }, 400);
      try {
        const team = await renameTeam(siteContext(c).directory, actorFor(signedIn(c)), idParam(c, "teamId"), body.name);
        const answer: TeamResponse = { team: { id: team.id, name: team.name } };
        return c.json(answer);
      } catch (err) {
        return teamRefusal(c, err);
      }
    },
    { target: teamTarget },
  );

  guardedRoute(
    app,
    "GET",
    "/api/guilds/:guildId/teams",
    async (c) => {
      const { directory } = siteContext(c);
      const guild = await prisma.guild.findUniqueOrThrow({ where: { id: idParam(c, "guildId") }, select: { id: true, name: true } });
      const all = await listTeams(directory, actorFor(signedIn(c)), guild.id);
      // With several teams off, only the guild's first team shows (listTeams is oldest first).
      const body: TeamsResponse = { guild, teams: featureOn("multipleTeams") ? all : all.slice(0, 1) };
      return c.json(body);
    },
    { target: (c) => ({ guildId: idParam(c, "guildId") }) },
  );

  guardedRoute(
    app,
    "GET",
    "/api/teams/:teamId/roster",
    async (c) => {
      const { directory } = siteContext(c);
      const actor = actorFor(signedIn(c));
      const teamId = idParam(c, "teamId");
      const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId } });
      if (team.removedAt) return c.json({ error: "team_removed" }, 404);
      let roster: RosterEntry[];
      try {
        roster = await getRoster(directory, actor, teamId);
      } catch (err) {
        if (err instanceof TeamRemoved) return c.json({ error: "team_removed" }, 404);
        throw err;
      }
      const summary = (await listTeams(directory, actor, team.guildId)).find((t) => t.id === teamId);
      if (!summary) return c.json({ error: "team_removed" }, 404);
      const canManage = await checkAccess(directory, actor, "roster.manage", { teamId });
      const body: RosterResponse = { team: { ...summary, guildId: team.guildId }, roster, canManage };
      return c.json(body);
    },
    { target: teamTarget },
  );

  guardedRoute(
    app,
    "GET",
    "/api/guilds/:guildId/freelancers/no-team",
    async (c) => {
      const { directory } = siteContext(c);
      const guildId = idParam(c, "guildId");
      const guild = await prisma.guild.findUniqueOrThrow({ where: { id: guildId }, select: { serverId: true } });
      const rows = await freelancersWithNoTeam(directory, actorFor(signedIn(c)), guildId);
      const body: NoTeamResponse = {
        freelancers: rows.map(({ discordId, personId: _p, displayName: _d, ...r }) => ({ ...r, member: directory.memberName(guild.serverId, discordId) ?? null })),
      };
      return c.json(body);
    },
    { target: (c) => ({ guildId: idParam(c, "guildId") }) },
  );

  guardedRoute(
    app,
    "POST",
    "/api/freelancers/:guildFreelancerId/teams",
    async (c) => {
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        return c.json({ error: "bad_request" }, 400);
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) return c.json({ error: "bad_request" }, 400);
      const { version, teams } = body as Record<string, unknown>;
      const { directory } = siteContext(c);
      try {
        const { teamIds } = await setFreelancerTeams(directory, actorFor(signedIn(c)), idParam(c, "guildFreelancerId"), version, teams);
        const names = teamIds
          ? (await prisma.team.findMany({ where: { id: { in: teamIds } }, select: { name: true, nameKey: true } })).sort((a, b) => a.nameKey.localeCompare(b.nameKey, "en")).map((t) => t.name)
          : null;
        const answer: PickTeamsResponse = { teams: names };
        return c.json(answer);
      } catch (err) {
        if (err instanceof AccessDenied) return c.json({ error: "not_allowed", reason: siteReason(err.rule) }, 403);
        const code = pickTeamsRefusal(err);
        if (!code) throw err;
        return c.json({ error: code }, code === "bad_request" ? 400 : 409);
      }
    },
    { target: (c) => ({ guildFreelancerId: idParam(c, "guildFreelancerId") }) },
  );
}
