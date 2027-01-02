import type { Context, Hono } from "hono";
import { streamSSE, type SSEStreamingApi } from "hono/streaming";
import { AccessDenied, authorize, checkAccess, type Actor } from "@ready-check/core/accessControl.js";
import { onChange, type ChangeEvent } from "@ready-check/core/changes.js";
import { prisma } from "@ready-check/core/db.js";
import { liveSessions } from "@ready-check/core/sessions.js";
import { resolveViewAs } from "@ready-check/core/viewAs.js";
import { runViewingAs } from "@ready-check/core/viewAsScope.js";
import { ghostsAllowed } from "@ready-check/core/ghostSwitch.js";
import { errorName } from "@ready-check/core/siteAccess.js";
import { actingFor, actorFor, guardedRoute, signedIn, siteReason, siteRefusal, type SiteContext, type SiteReason, type SignedIn } from "./access.js";
import { addressKey, clientAddress, createRateLimiter } from "./rateLimit.js";

// Live updates (D6): GET /api/events is a server-sent event stream that
// tells a page which guilds changed, by id, so it refetches them through the
// API like any other read (and its access checks). It never carries a name.
// One hub per site listens to core's changes, gathers them for a moment,
// and works out once per person which guilds they may see.

export type EventsOptions = {
  /** How often each stream rechecks its session and access, and pings (25 s). */
  heartbeatMs?: number;
  /** How long changes are gathered before they're sent (250 ms). */
  coalesceMs?: number;
  /** At most one change message per stream this often; the first at once, the rest merged and sent at the end (2 s). */
  throttleMs?: number;
  /** Streams one person may hold; one more replaces their oldest (5). */
  maxPerPerson?: number;
  /** Streams across everyone; past it, 503 busy (500). */
  maxTotal?: number;
  /** Opening a stream doesn't count against the API's limit; it has its own (30 per 5 minutes per address). */
  opensPerWindow?: number;
  opensWindowMs?: number;
};

export type ClosedReason = "signed_out" | "not_allowed" | "replaced" | "restarting";

/** What the stream writes, in order: retry and ready first, then change, closed. */
export type ChangeMessage = { guildIds: string[] } | { all: true };

const DEFAULTS = {
  heartbeatMs: 25_000,
  coalesceMs: 250,
  throttleMs: 2_000,
  maxPerPerson: 5,
  maxTotal: 500,
  opensPerWindow: 30,
  opensWindowMs: 5 * 60 * 1000,
};

/** How long a browser waits to reconnect on its own (the client runs its own reconnect too). */
export const RETRY_MS = 5_000;
/** Retry-After for a 503 busy, in seconds. */
export const BUSY_RETRY_AFTER_S = 30;

type Stream = {
  id: number;
  found: SignedIn;
  sse: SSEStreamingApi;
  done: () => void;
  closed: boolean;
  lastSentAt: number;
  pendingAll: boolean;
  pendingGuilds: Set<string>;
  trailing?: ReturnType<typeof setTimeout>;
  /**
   * The last change announced before it opened. Earlier changes came before
   * its ready, whose refetch already shows them, so they aren't sent to it.
   */
  since: number;
};

export type EventHub = {
  /** Open streams. */
  size(): number;
  /** Sends closed (restarting) to every stream and ends it; for shutdown. */
  closeAll(reason?: ClosedReason): Promise<void>;
};

const hubs = new WeakMap<Hono, EventHub>();

/** The app's stream hub (startSite closes it on shutdown); undefined if it has none. */
export function eventHub(app: Hono): EventHub | undefined {
  return hubs.get(app);
}

export function eventRoutes(
  app: Hono,
  options: EventsOptions & { site: SiteContext; logError: (error: unknown, path: string) => void },
): EventHub {
  const config = { ...DEFAULTS, ...stripUndefined(options) };
  const { site, logError } = options;
  const streams = new Map<number, Stream>();
  let nextId = 1;
  let stopListening: (() => void) | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let gathering: { event: ChangeEvent; seq: number }[] = [];
  /** Numbers each change as it arrives, so a stream gets only those after it opened. */
  let seq = 0;
  let gatherTimer: ReturnType<typeof setTimeout> | undefined;
  const opens = createRateLimiter({
    limit: config.opensPerWindow,
    windowMs: config.opensWindowMs,
    now: () => site.now().getTime(),
  });

  const report = (err: unknown) => logError(new Error(`Live updates: ${errorName(err)}`), "/api/events");

  const write = (stream: Stream, message: { event: string; data: string; retry?: number }) => {
    if (stream.closed) return;
    stream.sse.writeSSE(message).catch(() => undefined);
  };

  const remove = (stream: Stream) => {
    if (!streams.has(stream.id)) return;
    streams.delete(stream.id);
    stream.closed = true;
    if (stream.trailing) clearTimeout(stream.trailing);
    stream.done();
    if (streams.size === 0) stopHub();
  };

  const close = async (stream: Stream, reason: ClosedReason) => {
    if (stream.closed) return;
    const sse = stream.sse;
    // Written before it counts as closed, then the stream ends.
    await sse.writeSSE({ event: "closed", data: JSON.stringify({ reason }) }).catch(() => undefined);
    remove(stream);
    await sse.close().catch(() => undefined);
  };

  const startHub = () => {
    if (stopListening) return;
    stopListening = onChange((event) => {
      gathering.push({ event, seq: ++seq });
      gatherTimer ??= setTimeout(() => {
        gatherTimer = undefined;
        const batch = gathering;
        gathering = [];
        deliver(batch).catch(report);
      }, config.coalesceMs);
    });
    heartbeat = setInterval(() => {
      beat().catch(report);
    }, config.heartbeatMs);
  };

  function stopHub() {
    stopListening?.();
    stopListening = undefined;
    if (heartbeat) clearInterval(heartbeat);
    heartbeat = undefined;
    if (gatherTimer) clearTimeout(gatherTimer);
    gatherTimer = undefined;
    gathering = [];
  }

  /** Changes only officers see: saving a lineup's draft, marking a raid final or allowing changes (publishing tells everyone). */
  const OFFICERS_ONLY: ReadonlySet<string> = new Set(["lineup.save", "lineup.final"]);

  /** One batch of changes: sessions that ended close their streams; the rest become change messages. */
  async function deliver(batch: { event: ChangeEvent; seq: number }[]) {
    const endedSessions = new Set<string>();
    const endedPeople = new Set<string>();
    // Each changed guild or server, with the number of its latest change.
    const guildSeq = new Map<string, number>();
    const openGuilds = new Set<string>();
    const serverSeq = new Map<string, number>();
    for (const { event, seq: n } of batch) {
      if (event.kind === "sessionEnded") endedSessions.add(event.sessionId);
      else if (event.kind === "sessionsEnded") endedPeople.add(event.personId);
      else if (event.kind === "record") {
        if (event.guildId) guildSeq.set(event.guildId, n);
        // A guild changed only by officers-only work (a lineup's draft) tells only those who see its setup.
        if (event.guildId && !OFFICERS_ONLY.has(event.action)) openGuilds.add(event.guildId);
      } else if (site.allowedServerIds.includes(event.serverId)) serverSeq.set(event.serverId, n);
    }
    const guildIds = new Set(guildSeq.keys());
    const serverIds = new Set(serverSeq.keys());
    const closing: Promise<void>[] = [];
    for (const stream of streams.values()) {
      if (endedSessions.has(stream.found.sessionId) || endedPeople.has(stream.found.person.id) || (stream.found.real && endedPeople.has(stream.found.real.id))) {
        closing.push(close(stream, "signed_out"));
      }
    }
    await Promise.all(closing);
    if (streams.size === 0 || (guildIds.size === 0 && serverIds.size === 0)) return;
    // (A server event with no guild still matters: its owner's list, and anyone's access.)

    // The guilds that changed, in listed servers only.
    const guilds = await prisma.guild.findMany({
      where: { OR: [{ id: { in: [...guildIds] } }, { serverId: { in: [...serverIds] } }] },
      select: { id: true, serverId: true },
    });
    const changed = guilds
      .filter((g) => site.allowedServerIds.includes(g.serverId))
      .map((g) => ({ id: g.id, seq: Math.max(guildSeq.get(g.id) ?? 0, serverSeq.get(g.serverId) ?? 0) }));
    // A changed server with no guild yet only changes its owner's list of servers: they get all.
    // (A server with guilds sends its guild ids, so a busy server never makes its owner refetch everything.)
    const withGuild = new Set(guilds.map((g) => g.serverId));
    const ownerServerIds = [...serverIds].filter((id) => !withGuild.has(id));

    // Once per person, for all their streams.
    const people = new Map<string, Stream[]>();
    for (const stream of streams.values()) {
      const list = people.get(viewerKey(stream.found)) ?? [];
      list.push(stream);
      people.set(viewerKey(stream.found), list);
    }
    for (const list of people.values()) {
      const found = list[0]!.found;
      const actor = actorFor(found);
      // A Discord change may have taken their access: close now, not at the next heartbeat.
      if (serverIds.size > 0 && (await entry(found)) === "not_allowed") {
        await Promise.all(list.map((stream) => close(stream, "not_allowed")));
        continue;
      }
      // Only the owner's list of servers changes when a server with no guild of theirs does.
      const owned = ownerServerIds.filter((id) => site.directory.ready(id) && site.directory.ownerId(id) === found.discordId);
      const allSeq = Math.max(0, ...owned.map((id) => serverSeq.get(id) ?? 0));
      const visible: { id: string; seq: number }[] = [];
      for (const guild of changed) {
        // View as: only the chosen guild, and only what the test person may see (Security's condition 2).
        if (found.scope && guild.id !== found.scope.guildId) continue;
        const officersOnly = guildIds.has(guild.id) && !openGuilds.has(guild.id) && serverSeq.size === 0;
        if (await runViewingAs(found.scope, () => mayView(actor, guild.id, officersOnly))) visible.push(guild);
      }
      for (const stream of list) {
        if (allSeq > stream.since) {
          queue(stream, { all: true });
          continue;
        }
        const ids = visible.filter((g) => g.seq > stream.since).map((g) => g.id);
        if (ids.length > 0) queue(stream, { guildIds: ids });
      }
    }
  }

  // Officers and the server's owner (guild.viewSetup), and the guild's members
  // where they may see its roster (raiders on the site): ids only, either way.
  const mayView = async (actor: Actor, guildId: string, officersOnly = false) =>
    (await checkAccess(site.directory, actor, "guild.viewSetup", { guildId }, { allowedServerIds: site.allowedServerIds })) ||
    (!officersOnly && await checkAccess(site.directory, actor, "roster.view", { guildId }, { allowedServerIds: site.allowedServerIds }));

  /** Sends now if the stream hasn't had a change message within throttleMs; otherwise merges it into one sent at the window's end. */
  function queue(stream: Stream, message: ChangeMessage) {
    if (stream.closed) return;
    if ("all" in message) stream.pendingAll = true;
    else for (const id of message.guildIds) stream.pendingGuilds.add(id);
    if (stream.trailing) return;
    const wait = stream.lastSentAt + config.throttleMs - Date.now();
    if (wait <= 0) {
      flush(stream);
      return;
    }
    stream.trailing = setTimeout(() => {
      stream.trailing = undefined;
      flush(stream);
    }, wait);
  }

  function flush(stream: Stream) {
    if (stream.closed || (!stream.pendingAll && stream.pendingGuilds.size === 0)) return;
    const data: ChangeMessage = stream.pendingAll ? { all: true } : { guildIds: [...stream.pendingGuilds].sort() };
    stream.pendingAll = false;
    stream.pendingGuilds.clear();
    stream.lastSentAt = Date.now();
    write(stream, { event: "change", data: JSON.stringify(data) });
  }

  /** Every stream: a ping, then its session (without extending it) and site.enter, once per person. */
  async function beat() {
    const now = site.now();
    const standing = new Map<string, Promise<"in" | "not_allowed">>();
    // Every stream's session in one query.
    const alive = await liveSessions([...streams.values()].map((st) => st.found.sessionId), now);
    for (const stream of [...streams.values()]) {
      if (stream.closed) continue;
      try {
        if (!alive.has(stream.found.sessionId)) {
          await close(stream, "signed_out");
          continue;
        }
        if (await viewChanged(stream)) {
          // The page reconnects at once and redraws as whoever it is now.
          await close(stream, "restarting");
          continue;
        }
        const personId = viewerKey(stream.found);
        if (!standing.has(personId)) standing.set(personId, entry(stream.found));
        if ((await standing.get(personId)) === "not_allowed") {
          await close(stream, "not_allowed");
          continue;
        }
        // A connection already gone goes now (onAbort normally catches it first).
        if (stream.sse.aborted) {
          remove(stream);
          continue;
        }
        stream.sse.write(": ping\n\n").catch(() => remove(stream));
      } catch (err) {
        report(err);
      }
    }
  }

  /** Still allowed in, or can't tell yet (a cold cache, which never closes a stream). */
  async function entry(found: SignedIn): Promise<"in" | "not_allowed"> {
    // Seen as a test person: the real person must still pass, then the test person (in their scope).
    if (found.real) {
      const real = await siteRefusalFor(site, { sessionId: found.sessionId, person: found.real, discordId: found.real.discordId });
      if (real && real !== "starting") return "not_allowed";
    }
    const refused = await runViewingAs(found.scope, () => siteRefusalFor(site, found));
    return refused && refused !== "starting" ? "not_allowed" : "in";
  }

  /** Whether a stream still shows who its session is seen as: View as turned on, off or failing a check reopens it (Security's condition 5). */
  async function viewChanged(stream: Stream): Promise<boolean> {
    // Without ghosts (production) nobody can start viewing, so only a stream already viewing needs the read.
    if (!stream.found.scope && !ghostsAllowed()) return false;
    const row = await prisma.session.findUnique({ where: { id: stream.found.sessionId }, select: { viewAsPersonId: true, viewAsGuildId: true } });
    if (!row) return false;
    const stored = row.viewAsPersonId && row.viewAsGuildId ? row.viewAsPersonId : null;
    if (stored !== (stream.found.scope?.ghostPersonId ?? null)) return true;
    if (!stream.found.scope || !stream.found.real) return false;
    const real = stream.found.real;
    const still = await resolveViewAs(site.directory, { id: real.id, discordId: real.discordId }, { sessionId: stream.found.sessionId, viewAsPersonId: row.viewAsPersonId, viewAsGuildId: row.viewAsGuildId }, site.allowedServerIds);
    return !still;
  }

  guardedRoute(app, "GET", "/api/events", async (c) => {
    const real = signedIn(c);
    // site.enter is checked here, not by guardedRoute: a cold cache
    // ("starting") still opens the stream, so the page hears when it warms.
    const realRefused = await siteRefusal(c, real);
    // View as: the stream is the test person's, kept to the chosen guild.
    const found = realRefused === undefined ? await actingFor(c, real) : real;
    const refused = found.scope ? await runViewingAs(found.scope, () => siteRefusal(c, found)) : realRefused;
    if (refused && refused !== "starting") return c.json({ error: "not_allowed", reason: refused }, 403);
    const key = addressKey(clientAddress(c));
    if (!opens.hit(key)) {
      c.header("Retry-After", String(Math.max(1, Math.ceil(opens.retryAfterMs(key) / 1000))));
      return c.json({ error: "rate_limited" }, 429);
    }
    // The oldest of this person's streams makes way (before the busy check, so
    // someone at their own limit is never refused while they have one to give up).
    const theirs = [...streams.values()].filter((s) => ownerOf(s.found) === ownerOf(found));
    const replacing = theirs.slice(0, Math.max(0, theirs.length - config.maxPerPerson + 1));
    // While the cache is cold, anyone with a session passes, so cold opens get at most half the room.
    const room = refused === "starting" ? Math.floor(config.maxTotal / 2) : config.maxTotal;
    if (streams.size - replacing.length >= room) {
      c.header("Retry-After", String(BUSY_RETRY_AFTER_S));
      return c.json({ error: "busy" }, 503);
    }
    for (const old of replacing) void close(old, "replaced");
    return openStream(c, found);
  });

  function openStream(c: Context, found: SignedIn) {
    c.header("X-Accel-Buffering", "no");
    return streamSSE(c, async (sse) => {
      let done!: () => void;
      const ended = new Promise<void>((resolve) => (done = resolve));
      const stream: Stream = {
        id: nextId++,
        found,
        sse,
        done,
        closed: false,
        lastSentAt: 0,
        pendingAll: false,
        pendingGuilds: new Set(),
        since: seq,
      };
      streams.set(stream.id, stream);
      startHub();
      sse.onAbort(() => remove(stream));
      c.req.raw.signal.addEventListener("abort", () => remove(stream), { once: true });
      // ready only once the hub knows the stream, so no change can fall between.
      await sse.writeSSE({ event: "ready", data: "{}", retry: RETRY_MS }).catch(() => undefined);
      await ended;
    });
  }

  const hub: EventHub = {
    size: () => streams.size,
    async closeAll(reason = "restarting") {
      await Promise.all([...streams.values()].map((s) => close(s, reason)));
      stopHub();
    },
  };
  hubs.set(app, hub);
  return hub;
}

/** site.enter for a stream's person, outside a request (the heartbeat). */
async function siteRefusalFor(site: SiteContext, found: SignedIn): Promise<SiteReason | undefined> {
  try {
    await authorize(site.directory, actorFor(found), "site.enter", {}, { allowedServerIds: site.allowedServerIds });
    return undefined;
  } catch (err) {
    if (err instanceof AccessDenied) return siteReason(err.rule);
    throw err;
  }
}

/**
 * Streams that see the same things: the person they run as, the real person
 * behind View as and its guild. Two leaders viewing one test person, or one
 * test person in two guilds, never share checks.
 */
function viewerKey(found: SignedIn): string {
  return `${found.person.id}|${found.real?.id ?? ""}|${found.scope?.guildId ?? ""}`;
}

/** Whose streams count toward the per-person limit: the real person's, viewing or not. */
function ownerOf(found: SignedIn): string {
  return found.real?.id ?? found.person.id;
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
