import { featureOn } from "@ready-check/core/features.js";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { AccessDenied, checkAccess, guildStanding, type Target } from "@ready-check/core/accessControl.js";
import { prisma } from "@ready-check/core/db.js";
import { GuildNameTaken, InvalidGuildInput, createGuild, recordSetupStep, setRaiderSignIn, updateGuildBasics, updateGuildSettings } from "@ready-check/core/guilds.js";
import {
  MappingConflict,
  RoleNotMappable,
  mapGuildRole,
  mappingRefusal,
  personIdsHolding,
  unmapGuildRole,
} from "@ready-check/core/guildRoles.js";
import { NightsWontMove } from "@ready-check/core/raidNights.js";
import { accessAfterUnmap, endSessionsIfRefused, errorName, peopleWithSessions } from "@ready-check/core/siteAccess.js";
import { announce } from "@ready-check/core/changes.js";
import type { Guild, GuildRoleLevel } from "@ready-check/core/generated/prisma/client.js";
import { actorFor, guardedRoute, signedIn, siteContext, siteReason } from "./access.js";
import type { SiteChannel, SiteDirectory } from "./directory.js";

/** Only an https image on Discord's CDN, which the Content Security Policy allows; anything else is null (the card shows the letter). */
export function discordImage(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "cdn.discordapp.com" ? u.href : null;
  } catch {
    return null;
  }
}

// D5: the guild setup page's API. Every route is guarded (guardedRoute:
// 401, then 403, then the route's own 400s), a hostile id never reaches the
// database as anything but the nil UUID or a checked snowflake, a bad value
// is never echoed, and a role's holders are named only by the holders
// route, never with a ghost.

/** Ends the sessions of people a change may have refused (core's endSessionsIfRefused; tests pass a fake). */
export type EndSessions = (
  personIds: Iterable<string>,
  options: { directory: SiteDirectory; allowedServerIds: readonly string[] },
) => Promise<unknown>;

/** The most holders the holders route names; the rest are counted. */
export const HOLDERS_SHOWN = 50;

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const snowflake = z.string().regex(/^\d{17,20}$/);
const uuid = z.uuid();

/** The path's guild id, or the nil UUID (no guild has it) when it isn't a UUID: access then refuses it. */
function guildIdParam(c: Context): string {
  const parsed = uuid.safeParse(c.req.param("guildId"));
  return parsed.success ? parsed.data : NIL_UUID;
}

const guildTarget = (c: Context): Target => ({ guildId: guildIdParam(c) });

/** The path's role id, or undefined when it isn't a snowflake (the route answers 400). */
function roleIdParam(c: Context): string | undefined {
  const parsed = snowflake.safeParse(c.req.param("roleId"));
  return parsed.success ? parsed.data : undefined;
}

const invalid = (c: Context, field: string) => c.json({ error: "invalid", field }, 400);
const notFound = (c: Context) => c.json({ error: "not_found" }, 404);

/** The request's JSON object, or undefined when it isn't one. */
async function jsonObject(c: Context): Promise<Record<string, unknown> | undefined> {
  try {
    const body: unknown = await c.req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

const guildJson = (guild: Guild) => ({ id: guild.id, name: guild.name, timezone: guild.timezone, serverId: guild.serverId });

/** A core refusal or validation error as the API's answer; anything else is a 500. */
function answerError(c: Context, err: unknown) {
  if (err instanceof AccessDenied) return c.json({ error: "not_allowed", reason: siteReason(err.rule) }, 403);
  if (err instanceof InvalidGuildInput) return invalid(c, err.field);
  if (err instanceof GuildNameTaken) return c.json({ error: "name_taken" }, 409);
  if (err instanceof RoleNotMappable) return c.json({ error: "not_mappable", reason: err.reason }, 422);
  if (err instanceof MappingConflict) return c.json({ error: "conflict" }, 409);
  // A new timezone that would move a coming night onto another, out of its lockout week, or into the past.
  if (err instanceof NightsWontMove) return c.json({ error: "nights_wont_move", why: err.why, team: err.teamName, date: err.date }, 409);
  throw err;
}

/** The guild the route names; guardedRoute has already checked it exists and is in a listed server. */
const routeGuild = (c: Context) => prisma.guild.findUniqueOrThrow({ where: { id: guildIdParam(c) }, include: { roles: true } });

export function setupRoutes(app: Hono, endSessions: EndSessions = endSessionsIfRefused): void {
  /** Rechecks these people's access without the response waiting; a failure only logs, by error name. */
  const recheck = (c: Context, personIds: string[]) => {
    if (personIds.length === 0) return;
    const { directory, allowedServerIds } = siteContext(c);
    void Promise.resolve()
      .then(() => endSessions(personIds, { directory, allowedServerIds }))
      .catch((err: unknown) => console.error(`Ending site sessions after a role change failed: ${errorName(err)}`));
  };

  // The servers the person can set up or look at: listed and warm ones they
  // own, or where they're an officer or guild leader of a guild.
  guardedRoute(app, "GET", "/api/setup", async (c) => {
    const found = signedIn(c);
    const { directory, allowedServerIds } = siteContext(c);
    const actor = actorFor(found);
    const servers = [];
    for (const serverId of new Set(allowedServerIds)) {
      if (!directory.ready(serverId) || !directory.isMember(serverId, found.discordId)) continue;
      const youOwn = directory.ownerId(serverId) === found.discordId;
      const rows = await prisma.guild.findMany({ where: { serverId }, orderBy: { name: "asc" } });
      const guilds = [];
      for (const guild of rows) {
        const { standing } = await guildStanding(directory, actor, guild.id);
        const yourStanding = youOwn ? "OWNER" : standing === "GUILD_LEADER" || standing === "OFFICER" ? standing : undefined;
        if (yourStanding) guilds.push({ id: guild.id, name: guild.name, yourStanding });
      }
      if (youOwn || guilds.length > 0) {
        servers.push({ id: serverId, name: directory.serverName(serverId) ?? null, icon: discordImage(directory.serverIcon?.(serverId)), youOwn, guilds });
      }
    }
    servers.sort((a, b) => Number(b.youOwn) - Number(a.youOwn));
    return c.json({ servers });
  });

  // One guild's setup: what the viewer can change, the mappings with how
  // many hold each (counts, never names), and the server's roles.
  guardedRoute(
    app,
    "GET",
    "/api/guilds/:guildId/setup",
    async (c) => {
      const found = signedIn(c);
      const { directory } = siteContext(c);
      const actor = actorFor(found);
      const guild = await routeGuild(c);
      const serverId = guild.serverId;
      const target = { guildId: guild.id };
      const can = {
        mapLeaderRoles: await checkAccess(directory, actor, "guild.mapLeaderRole", target),
        mapOfficerRoles: await checkAccess(directory, actor, "guild.mapOfficerRole", target),
        editSettings: await checkAccess(directory, actor, "guild.settings", target),
        manageTeams: await checkAccess(directory, actor, "team.manage", target),
        // Discord posts: officers choose where the bot posts.
        editPosts: await checkAccess(directory, actor, "join.post", target),
        // Raiders on the website (owner, 2026-12-30).
        raiderSignIn: await checkAccess(directory, actor, "guild.raiderSignIn", target),
      };
      const channels = directory.listChannels(serverId);
      const current = guild.alertsChannelId ? channels.find((ch) => ch.id === guild.alertsChannelId) : undefined;
      const roles = directory.listRoles(serverId);
      const position = new Map(roles.map((r) => [r.id, r.position]));
      const mappings = (level: GuildRoleLevel) =>
        guild.roles
          .filter((r) => r.level === level)
          .sort((a, b) => (position.get(b.roleId) ?? -1) - (position.get(a.roleId) ?? -1))
          .map((r) => ({
            roleId: r.roleId,
            name: directory.roleName(serverId, r.roleId) ?? null,
            holders: holdersOf(directory, serverId, r.roleId).length,
          }));
      const mappedAs = new Map(guild.roles.map((r) => [r.roleId, r.level]));
      const held = new Set(directory.roles(serverId, found.discordId));
      return c.json({
        guild: { ...guildJson(guild), serverName: directory.serverName(serverId) ?? null, setupStep: guild.setupStep },
        can,
        mappings: { leader: mappings("GUILD_LEADER"), officer: mappings("OFFICER") },
        // E4: where join requests are posted, and auto-approve. Channel
        // names only for those who may change them.
        settings: {
          autoApprove: guild.autoApprove,
          raidersSignIn: guild.raidersSignIn,
          channel: guild.alertsChannelId
            ? current
              ? { ...channelJson(current), hiddenFrom: hiddenFrom(directory, serverId, current.id, guild.roles) }
              : { id: guild.alertsChannelId, name: null, missing: ["view", "send", "history"], everyoneCanView: false, hiddenFrom: [] }
            : null,
        },
        // Discord posts: the Ask to join post and each live team's schedule post.
        posts: {
          join: { channel: chosenChannel(channels, guild.joinChannelId), message: guild.joinMessage, posted: guild.joinMessageId !== null, postedAt: guild.joinPostedAt?.toISOString() ?? null },
          teams: (
            await prisma.team.findMany({
              where: { guildId: guild.id, removedAt: null },
              orderBy: featureOn("multipleTeams") ? { nameKey: "asc" } : [{ createdAt: "asc" }, { id: "asc" }],
              select: { id: true, name: true, channelId: true, messageId: true, postedAt: true },
              // With several teams off, only the guild's first team shows.
              ...(featureOn("multipleTeams") ? {} : { take: 1 }),
            })
          ).map((t) => ({ id: t.id, name: t.name, channel: chosenChannel(channels, t.channelId), posted: t.messageId !== null, postedAt: t.postedAt?.toISOString() ?? null })),
        },
        ...(can.editSettings || can.editPosts ? { channels: channels.map((c) => ({ ...channelJson(c), officerOnly: officerOnly(directory, serverId, c, guild.roles) })) } : {}),
        roles: roles.map((role) => {
          const reason = mappingRefusal(directory, serverId, role.id);
          return {
            id: role.id,
            name: role.name,
            position: role.position,
            color: role.color ?? null,
            mappable: !reason,
            ...(reason ? { reason } : {}),
            ...(mappedAs.has(role.id) ? { mappedAs: mappedAs.get(role.id) } : {}),
            youHold: held.has(role.id),
            // How many would gain access by mapping it (UX: a mis-tap on Raider shows first).
            holders: holdersOf(directory, serverId, role.id).length,
          };
        }),
      });
    },
    { target: guildTarget },
  );

  // Who holds one of the guild's mapped roles, by name: at most 50, and how many more.
  guardedRoute(
    app,
    "GET",
    "/api/guilds/:guildId/roles/:roleId/holders",
    async (c) => {
      const roleId = roleIdParam(c);
      if (!roleId) return invalid(c, "roleId");
      const { directory } = siteContext(c);
      const guild = await routeGuild(c);
      if (!guild.roles.some((r) => r.roleId === roleId)) return notFound(c);
      const all = holdersOf(directory, guild.serverId, roleId).sort((a, b) => a.displayName.localeCompare(b.displayName));
      return c.json({
        holders: all.slice(0, HOLDERS_SHOWN).map((h) => ({ displayName: h.displayName })),
        more: Math.max(0, all.length - HOLDERS_SHOWN),
      });
    },
    { target: guildTarget },
  );

  // What unmapping would do, as counts: how many lose the site, whether
  // that's you, whether it's the last leader role. Changes nothing.
  guardedRoute(
    app,
    "GET",
    "/api/guilds/:guildId/roles/:roleId/unmap-preview",
    async (c) => {
      const roleId = roleIdParam(c);
      if (!roleId) return invalid(c, "roleId");
      const found = signedIn(c);
      const { directory, allowedServerIds } = siteContext(c);
      const guild = await routeGuild(c);
      if (!guild.roles.some((r) => r.roleId === roleId)) return notFound(c);
      const preview = await accessAfterUnmap(directory, guild.id, roleId, { allowedServerIds, actorPersonId: found.person.id });
      return c.json({
        losesAccess: preview.losesAccess.length,
        includesYou: preview.includesActor,
        leavesNoLeaderRole: preview.leavesNoLeaderRole,
      });
    },
    { target: guildTarget },
  );

  // A new guild in a listed server, for its owner. The server comes from
  // the body; anything that isn't a listed server id is refused (403).
  guardedRoute(
    app,
    "POST",
    "/api/guilds",
    async (c) => {
      const found = signedIn(c);
      const { directory, allowedServerIds } = siteContext(c);
      const body = (await jsonObject(c)) ?? {};
      try {
        const guild = await createGuild(
          directory,
          actorFor(found),
          { serverId: String(body.serverId), name: body.name, timezone: body.timezone },
          { allowedServerIds },
        );
        return c.json({ guild: guildJson(guild) }, 201);
      } catch (err) {
        return answerError(c, err);
      }
    },
    {
      target: async (c) => {
        const serverId = snowflake.safeParse((await jsonObject(c))?.serverId);
        // No server named reads as no-server: refused like any other.
        return serverId.success ? { serverId: serverId.data } : { serverId: NIL_UUID };
      },
    },
  );

  // The guild's name or timezone, or both.
  guardedRoute(
    app,
    "PATCH",
    "/api/guilds/:guildId",
    async (c) => {
      const found = signedIn(c);
      const { directory } = siteContext(c);
      const body = await jsonObject(c);
      if (!body) return invalid(c, "body");
      try {
        const guild = await updateGuildBasics(directory, actorFor(found), {
          guildId: guildIdParam(c),
          name: body.name,
          timezone: body.timezone,
        });
        return c.json({ guild: guildJson(guild) });
      } catch (err) {
        return answerError(c, err);
      }
    },
    { target: guildTarget },
  );

  // E4: the officer channel (in the guild's own server, where the bot can
  // View, Send and Read Message History) and auto-approve. Core checks who
  // may and audits; the channel is checked here, since only the site's
  // directory knows channels.
  guardedRoute(
    app,
    "PUT",
    "/api/guilds/:guildId/settings",
    async (c) => {
      const found = signedIn(c);
      const { directory } = siteContext(c);
      const body = await jsonObject(c);
      if (!body) return invalid(c, "body");
      const guild = await routeGuild(c);
      const input: { alertsChannelId?: unknown; autoApprove?: unknown } = {};
      if ("alertsChannelId" in body) {
        const raw = body.alertsChannelId;
        if (raw !== null) {
          const id = snowflake.safeParse(raw);
          if (!id.success) return invalid(c, "alertsChannelId");
          const channel = directory.listChannels(guild.serverId).find((ch) => ch.id === id.data);
          if (!channel) return invalid(c, "alertsChannelId");
          const missing = missingPermissions(channel);
          if (missing.length) return c.json({ error: "bot_cannot_post", missing }, 422);
        }
        input.alertsChannelId = raw;
      }
      if ("autoApprove" in body) input.autoApprove = body.autoApprove;
      try {
        const saved = await updateGuildSettings(directory, actorFor(found), guild.id, input);
        return c.json({ settings: { alertsChannelId: saved.alertsChannelId, autoApprove: saved.autoApprove } });
      } catch (err) {
        return answerError(c, err);
      }
    },
    { target: guildTarget },
  );

  // Raiders on the website (owner, 2026-12-30): whether this guild's raiders
  // may sign in. Turning it off ends the sessions it refuses and tells open
  // pages to recheck now (Security, raider sign-in).
  guardedRoute(
    app,
    "PUT",
    "/api/guilds/:guildId/raider-sign-in",
    async (c) => {
      const found = signedIn(c);
      const { directory } = siteContext(c);
      const body = await jsonObject(c);
      if (!body || typeof body.on !== "boolean") return invalid(c, "on");
      const guild = await routeGuild(c);
      try {
        const { guild: saved, changed } = await setRaiderSignIn(directory, actorFor(found), guild.id, body.on);
        if (changed && !saved.raidersSignIn) {
          recheck(c, await peopleWithSessions());
          announce({ kind: "server", serverId: saved.serverId });
        }
        return c.json({ raidersSignIn: saved.raidersSignIn });
      } catch (err) {
        return answerError(c, err);
      }
    },
    { target: guildTarget },
  );

  // The wizard's place (owner, 2026-12-30): opening a step records it, so
  // setup carries on there from anywhere; it only moves forward.
  guardedRoute(
    app,
    "PUT",
    "/api/guilds/:guildId/setup-step",
    async (c) => {
      const found = signedIn(c);
      const { directory } = siteContext(c);
      const body = await jsonObject(c);
      if (!body) return invalid(c, "body");
      const guild = await routeGuild(c);
      try {
        return c.json({ setupStep: await recordSetupStep(directory, actorFor(found), guild.id, body.step) });
      } catch (err) {
        return answerError(c, err);
      }
    },
    { target: guildTarget },
  );

  for (const [segment, level] of [
    ["leader-roles", "GUILD_LEADER"],
    ["officer-roles", "OFFICER"],
  ] as const) {
    const path = `/api/guilds/:guildId/${segment}/:roleId`;

    // Maps a role at this level, or moves it here. Mapping it again changes
    // nothing. A move rechecks its holders' access afterwards.
    guardedRoute(
      app,
      "PUT",
      path,
      async (c) => {
        const roleId = roleIdParam(c);
        if (!roleId) return invalid(c, "roleId");
        const found = signedIn(c);
        const { directory } = siteContext(c);
        const guildId = guildIdParam(c);
        try {
          const before = await prisma.guildRole.findUnique({ where: { guildId_roleId: { guildId, roleId } } });
          const row = await mapGuildRole(directory, actorFor(found), { guildId, roleId, level });
          if (before && before.level !== row.level) {
            const guild = await prisma.guild.findUniqueOrThrow({ where: { id: guildId } });
            recheck(c, await personIdsHolding(directory, guild.serverId, roleId));
          }
          return c.json({ mapping: { roleId: row.roleId, level: row.level } });
        } catch (err) {
          return answerError(c, err);
        }
      },
      { target: guildTarget },
    );

    // Unmaps a role at this level (a role mapped at the other level stays),
    // then rechecks its holders' access without the response waiting.
    guardedRoute(
      app,
      "DELETE",
      path,
      async (c) => {
        const roleId = roleIdParam(c);
        if (!roleId) return invalid(c, "roleId");
        const found = signedIn(c);
        const { directory } = siteContext(c);
        try {
          const holders = await unmapGuildRole(directory, actorFor(found), { guildId: guildIdParam(c), roleId, level });
          recheck(c, holders);
          return c.body(null, 204);
        } catch (err) {
          return answerError(c, err);
        }
      },
      { target: guildTarget },
    );
  }
}

/** A chosen channel as the page shows it; one that's gone, or the bot can't see, reads as missing everything. */
function chosenChannel(channels: SiteChannel[], id: string | null) {
  if (!id) return null;
  const found = channels.find((ch) => ch.id === id);
  return found ? channelJson(found) : { id, name: null, missing: ["view", "send", "history"] as const, everyoneCanView: false, embedLinks: false };
}

/** What the bot is missing in a channel to post join requests and edit them later. */
export function missingPermissions(channel: SiteChannel): ("view" | "send" | "history")[] {
  return (["view", "send", "history"] as const).filter((p) => !channel.botCan[p]);
}

export const channelJson = (channel: SiteChannel) => ({
  id: channel.id,
  name: channel.name,
  missing: missingPermissions(channel),
  everyoneCanView: channel.everyoneCanView,
  // Lineup posts are embeds: without Embed Links the schedule post still works but they can't go up, so Settings warns.
  embedLinks: channel.botCan.embed,
  category: channel.category ?? null,
});

/**
 * The mapped roles, guild leaders' first and then officers', each highest
 * first, whose holders can't view the officer channel (owner feedback, 2026-12-28),
 * worked out from Discord's current permissions at every load. A mapped
 * role the server no longer has is left out; step 3 already says so.
 */
function hiddenFrom(directory: SiteDirectory, serverId: string, channelId: string, mapped: readonly { roleId: string; level: GuildRoleLevel }[]) {
  const roles = new Map(directory.listRoles(serverId).map((r) => [r.id, r]));
  const rank = (level: GuildRoleLevel) => (level === "GUILD_LEADER" ? 0 : 1);
  return mapped
    .filter((m) => roles.has(m.roleId) && !directory.roleCanView(serverId, channelId, m.roleId))
    .sort((a, b) => rank(a.level) - rank(b.level) || roles.get(b.roleId)!.position - roles.get(a.roleId)!.position)
    .map((m) => ({ roleId: m.roleId, name: roles.get(m.roleId)!.name }));
}

/**
 * Whether a channel is for officers, from Discord's permissions, never its
 * name (owner, 2026-12-30): @everyone can't view it and a mapped role can.
 * Join requests lists these first.
 */
function officerOnly(directory: SiteDirectory, serverId: string, channel: SiteChannel, mapped: readonly { roleId: string }[]): boolean {
  return !channel.everyoneCanView && mapped.some((m) => directory.roleCanView(serverId, channel.id, m.roleId));
}

/** A role's holders by name, never a ghost, even if the directory lists one. */
function holdersOf(directory: SiteDirectory, serverId: string, roleId: string) {
  return directory.holders(serverId, roleId).filter((h) => !h.discordId.startsWith("ghost:"));
}
