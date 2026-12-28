import type { Context, Hono } from "hono";
import { z } from "zod";
import { prisma } from "@ready-check/core/db.js";
import { getRoster, listTeams, TeamRemoved, type RosterEntry, type TeamSummary } from "@ready-check/core/teams.js";
import { listJoinRequests } from "@ready-check/core/joins.js";
import type { Target } from "@ready-check/core/accessControl.js";
import { actorFor, guardedRoute, signedIn, siteContext } from "./access.js";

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
export type RosterResponse = { team: TeamSummary & { guildId: string }; roster: RosterEntry[] };

export function rosterRoutes(app: Hono): void {
  guardedRoute(
    app,
    "GET",
    "/api/guilds/:guildId/teams",
    async (c) => {
      const { directory } = siteContext(c);
      const guild = await prisma.guild.findUniqueOrThrow({ where: { id: idParam(c, "guildId") }, select: { id: true, name: true } });
      const body: TeamsResponse = { guild, teams: await listTeams(directory, actorFor(signedIn(c)), guild.id) };
      return c.json(body);
    },
    { target: (c) => ({ guildId: idParam(c, "guildId") }) },
  );

  // E3's pending requests, oldest first, until E6.3's requests page (join.decide: officers).
  guardedRoute(
    app,
    "GET",
    "/api/guilds/:guildId/requests",
    async (c) => {
      const { directory } = siteContext(c);
      return c.json({ waiting: await listJoinRequests(directory, actorFor(signedIn(c)), idParam(c, "guildId")) });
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
      const body: RosterResponse = { team: { ...summary, guildId: team.guildId }, roster };
      return c.json(body);
    },
    { target: teamTarget },
  );
}
