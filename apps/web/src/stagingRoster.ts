import type { Hono } from "hono";
import { checkAccess } from "@ready-check/core/accessControl.js";
import { prisma } from "@ready-check/core/db.js";
import { getRoster, listTeams, type RosterEntry, type TeamSummary } from "@ready-check/core/teams.js";
import { listJoinRequests, type WaitingRequest } from "@ready-check/core/joins.js";
import { actorFor, guardedRoute, signedIn, siteContext } from "./access.js";

// E2's "something to try" (2026-12-24): a read-only roster on staging, so the
// owner can see characters and teams working before E6's real Pool and
// Roster pages replace it. Outside staging it answers 404, whoever asks:
// startSite turns it on only where ghosts are allowed (ghostsAllowed: staging,
// GHOSTS_ENABLED, and never a release image). That's enough for a read-only
// view through core's checks; don't copy the switch for anything that writes.
// It reads only through core (listTeams, getRoster, and E3's
// listJoinRequests for officers), which never return Discord ids or notes.

export type StagingRosterGuild = {
  id: string;
  name: string;
  teams: (TeamSummary & { roster: RosterEntry[] })[];
  /** E3: pending requests, newest first; only for officers (join.decide), otherwise absent. */
  waiting?: WaitingRequest[];
};

export function stagingRosterRoutes(app: Hono): void {
  guardedRoute(app, "GET", "/api/staging/roster", async (c) => {
    const { directory, allowedServerIds, stagingViews } = siteContext(c);
    if (!stagingViews) return c.json({ error: "not_found" }, 404);
    const actor = actorFor(signedIn(c));
    const guilds: StagingRosterGuild[] = [];
    const rows = await prisma.guild.findMany({
      where: { serverId: { in: [...allowedServerIds] } },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    for (const guild of rows) {
      if (!(await checkAccess(directory, actor, "roster.view", { guildId: guild.id }))) continue;
      const teams = await listTeams(directory, actor, guild.id);
      const withRosters = [];
      for (const team of teams) withRosters.push({ ...team, roster: await getRoster(directory, actor, team.id) });
      const waiting = (await checkAccess(directory, actor, "join.decide", { guildId: guild.id }))
        ? await listJoinRequests(directory, actor, guild.id)
        : undefined;
      guilds.push({ id: guild.id, name: guild.name, teams: withRosters, waiting });
    }
    return c.json({ guilds });
  });
}
