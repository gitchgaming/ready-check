// TESTS AND PLAYWRIGHT ONLY (never built): POST /test/discord changes the
// fake world as Discord would, then does what the bot does after that event:
// announces a server change (live updates) and, for a lost role or a member
// who left, ends the sessions the allowlist now refuses. It answers only once
// all of that is done. `reset` puts the world and the database back as they
// started and answers the seeded ids.
import { setFeatures } from "@ready-check/core/features.js";
import type { Hono } from "hono";
import { z } from "zod";
import { announce } from "@ready-check/core/changes.js";
import { endSessionsIfRefused } from "@ready-check/core/siteAccess.js";
import { prisma } from "@ready-check/core/db.js";
import { ROUTE_ACTIONS, guardedRoute } from "../access.js";
import { addTestPeople, declineOldest, emptyAll, lockoutUnderWay, optionalUnderWay, reaskOldest, placeOnAltRaid, removeAltRaid, resetAndSeed } from "./seed.js";
import { ALLOWED_SERVER_IDS, PEOPLE, ROLE, SERVER, extraRaiderIds, type World } from "./world.js";

const serverId = z.enum(Object.values(SERVER) as [string, ...string[]]);
const discordId = z.enum([...Object.values(PEOPLE).map((p) => p.discordId), ...extraRaiderIds] as [string, ...string[]]);
const roleId = z.enum(Object.values(ROLE) as [string, ...string[]]);

export const HookBody = z.discriminatedUnion("op", [
  z.object({ op: z.literal("reset") }).strict(),
  // A fresh world with no guilds, teams or people: a new owner's first visit.
  z.object({ op: z.literal("empty") }).strict(),
  z.object({ op: z.literal("addRole"), serverId, discordId, roleId }).strict(),
  z.object({ op: z.literal("removeRole"), serverId, discordId, roleId }).strict(),
  z.object({ op: z.literal("removeMember"), serverId, discordId }).strict(),
  z.object({ op: z.literal("setReady"), serverId, ready: z.boolean() }).strict(),
  // E6.1: an officer places a seeded member who has no team on Alt Raid, as
  // core's addToTeam would from the bot or the site (a change to watch arrive live).
  z.object({ op: z.literal("placeOnAltRaid") }).strict(),
  z.object({ op: z.literal("declineOldest") }).strict(),
  z.object({ op: z.literal("reaskOldest") }).strict(),
  z.object({ op: z.literal("removeAltRaid") }).strict(),
  // Lockout planning: Main Raid with last night's raids over and another night to come.
  z.object({ op: z.literal("lockoutUnderWay") }).strict(),
  // The same, with an Optional night two days ago that 12 signed up for.
  z.object({ op: z.literal("optionalUnderWay") }).strict(),
  // The plan's switches: all three off over the seeded world (which has alts and two teams); reset turns them back on.
  z.object({ op: z.literal("switchesOff") }).strict(),
  // View as: ghosts on, as on staging, with three of the main guild's test people (reset turns ghosts off).
  z.object({ op: z.literal("ghosts") }).strict(),
]);
export type HookBody = z.infer<typeof HookBody>;

/** Waits for the announce's listeners (they run on the next tick) before answering. */
const nextTick = () => new Promise<void>((resolve) => setImmediate(resolve));

export function discordHookRoutes(app: Hono, world: World): void {
  const table = { ...ROUTE_ACTIONS, "POST /test/discord": "public" as const };
  guardedRoute(
    app,
    "POST",
    "/test/discord",
    async (c) => {
      const parsed = HookBody.safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success) return c.json({ error: "invalid" }, 400);
      const body = parsed.data;
      const directory = world.directory();
      if (body.op === "switchesOff") {
        setFeatures({ multipleGuilds: false, multipleTeams: false, alts: false });
        return c.json({ ok: true });
      }
      if (body.op === "ghosts") {
        Object.assign(process.env, { GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "staging" });
        for (const discordId of await addTestPeople()) world.current.join(SERVER.main, discordId);
        return c.json({ ok: true });
      }
      if (body.op === "reset") {
        delete process.env.GHOSTS_ENABLED;
        delete process.env.RAILWAY_ENVIRONMENT_NAME;
        // The world is seeded with every switch as the environment sets them (all on here).
        setFeatures();
        world.reset();
        const seeded = await resetAndSeed(directory);
        return c.json(seeded);
      }
      if (body.op === "empty") {
        setFeatures();
        world.reset();
        await emptyAll();
        return c.json({ ok: true });
      }
      if (body.op === "placeOnAltRaid" || body.op === "declineOldest" || body.op === "reaskOldest" || body.op === "removeAltRaid" || body.op === "lockoutUnderWay" || body.op === "optionalUnderWay") {
        await { placeOnAltRaid, declineOldest, reaskOldest, removeAltRaid, lockoutUnderWay, optionalUnderWay }[body.op](directory);
        await nextTick();
        return c.json({ ok: true });
      }
      const d = world.current;
      if (body.op === "addRole") d.join(body.serverId, body.discordId, [...d.roles(body.serverId, body.discordId), body.roleId]);
      if (body.op === "removeRole") d.removeRole(body.serverId, body.discordId, body.roleId);
      if (body.op === "removeMember") d.leave(body.serverId, body.discordId);
      if (body.op === "setReady") d.setReady(body.serverId, body.ready);
      announce({ kind: "server", serverId: body.serverId });
      if (body.op === "removeRole" || body.op === "removeMember") {
        const person = await prisma.person.findUnique({ where: { discordId: body.discordId }, select: { id: true } });
        if (person) await endSessionsIfRefused([person.id], { directory, allowedServerIds: ALLOWED_SERVER_IDS });
      }
      await nextTick();
      return c.json({ ok: true });
    },
    { table },
  );
}
