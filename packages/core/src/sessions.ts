import { createHash, randomBytes } from "node:crypto";
import { prisma } from "./db.js";
import { announce } from "./changes.js";
import type { Person } from "./generated/prisma/client.js";

// Site sessions (phase 0c, D2). The browser holds a random token in a
// __Host- cookie; the database holds only its SHA-256, so a leaked database
// can't sign anyone in. A session lasts 30 days from its last use and 90 days
// at most from sign-in.

const DAY_MS = 24 * 60 * 60 * 1000;
export const SESSION_IDLE_MS = 30 * DAY_MS;
export const SESSION_MAX_MS = 90 * DAY_MS;
/** A session's last use is written at most this often, so reads stay cheap. */
export const SESSION_TOUCH_MS = 60 * 60 * 1000;

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const DISCORD_ID_PATTERN = /^\d{17,20}$/;

/** A forgotten person or a ghost test raider can't have a session. */
export class SessionRefused extends Error {
  constructor(reason: "forgotten" | "test_person") {
    super(`No session for this person (${reason}).`);
    this.name = "SessionRefused";
  }
}

/** Sign-in gave an id that isn't a Discord user id (a snowflake). */
export class InvalidDiscordId extends Error {
  constructor() {
    super("Not a Discord user id.");
    this.name = "InvalidDiscordId";
  }
}

export type SignedInPerson = { id: string; displayName: string };

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function expiryFrom(lastUsedAt: Date, createdAt: Date): Date {
  return new Date(Math.min(lastUsedAt.getTime() + SESSION_IDLE_MS, createdAt.getTime() + SESSION_MAX_MS));
}

/** A new session for the person: returns the token for the cookie, which is never stored. */
export async function createSession(
  personId: string,
  now: Date = new Date(),
): Promise<{ token: string; sessionId: string; expiresAt: Date }> {
  const person = await prisma.person.findUniqueOrThrow({ where: { id: personId } });
  if (person.forgottenAt) throw new SessionRefused("forgotten");
  if (person.isTest) throw new SessionRefused("test_person");
  const token = randomBytes(32).toString("base64url");
  const expiresAt = expiryFrom(now, now);
  const session = await prisma.session.create({
    data: { tokenHash: hashToken(token), personId, createdAt: now, lastUsedAt: now, expiresAt },
  });
  return { token, sessionId: session.id, expiresAt };
}

/**
 * The live session for a token, or null. An expired session is deleted when
 * found. A use more than SESSION_TOUCH_MS after the last one slides the
 * expiry on (never past 90 days from sign-in).
 */
export async function findSession(
  token: string,
  now: Date = new Date(),
): Promise<{ sessionId: string; person: SignedInPerson; discordId: string; viewAs: { personId: string; guildId: string } | null } | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const session = await prisma.session.findUnique({ where: { tokenHash: hashToken(token) }, include: { person: true } });
  if (!session) return null;
  const hardEnd = session.createdAt.getTime() + SESSION_MAX_MS;
  if (now >= session.expiresAt || now.getTime() >= hardEnd || session.person.forgottenAt || session.person.isTest) {
    await prisma.session.deleteMany({ where: { id: session.id } });
    return null;
  }
  if (now.getTime() - session.lastUsedAt.getTime() >= SESSION_TOUCH_MS) {
    await prisma.session.update({
      where: { id: session.id },
      data: { lastUsedAt: now, expiresAt: expiryFrom(now, session.createdAt) },
    });
  }
  return {
    sessionId: session.id,
    person: { id: session.person.id, displayName: session.person.displayName },
    discordId: session.person.discordId,
    // View as's stored choice, checked by the site on every request (viewAs.ts), never trusted from here alone.
    viewAs: session.viewAsPersonId && session.viewAsGuildId ? { personId: session.viewAsPersonId, guildId: session.viewAsGuildId } : null,
  };
}

/** Ends the session for a token, if there is one (sign-out). */
export async function deleteSession(token: string): Promise<void> {
  if (!TOKEN_PATTERN.test(token)) return;
  const session = await prisma.session.findUnique({ where: { tokenHash: hashToken(token) }, select: { id: true } });
  if (!session) return;
  await prisma.session.deleteMany({ where: { id: session.id } });
  announce({ kind: "sessionEnded", sessionId: session.id });
}

/** Which of these sessions are still live, by the same rules as sessionAlive, in one query (the heartbeat). */
export async function liveSessions(sessionIds: readonly string[], now: Date = new Date()): Promise<Set<string>> {
  if (sessionIds.length === 0) return new Set();
  const rows = await prisma.session.findMany({
    where: {
      id: { in: [...new Set(sessionIds)] },
      expiresAt: { gt: now },
      createdAt: { gt: new Date(now.getTime() - SESSION_MAX_MS) },
      person: { forgottenAt: null, isTest: false },
    },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}

/**
 * Whether a session is still live, without counting as a use (the stream's
 * heartbeat, D6): a page left open mustn't keep its session alive on its
 * own. Both limits count, 30 days from last use and 90 from sign-in.
 */
export async function sessionAlive(sessionId: string, now: Date = new Date()): Promise<boolean> {
  const session = await prisma.session.findUnique({ where: { id: sessionId }, include: { person: true } });
  // A person deleted under a live stream (the browser tests' reset) reads as ended.
  if (!session?.person) return false;
  if (now >= session.expiresAt || now.getTime() >= session.createdAt.getTime() + SESSION_MAX_MS) return false;
  return !session.person.forgottenAt && !session.person.isTest;
}

/** Deletes every session past its expiry or its 90 days (a daily job, so abandoned ones don't pile up); returns how many. */
export async function pruneExpiredSessions(now: Date = new Date()): Promise<number> {
  const { count } = await prisma.session.deleteMany({
    where: { OR: [{ expiresAt: { lte: now } }, { createdAt: { lte: new Date(now.getTime() - SESSION_MAX_MS) } }] },
  });
  return count;
}

/** Ends every session a person has (losing access, D4); returns how many. */
export async function deleteSessionsFor(personId: string): Promise<number> {
  const { count } = await prisma.session.deleteMany({ where: { personId } });
  if (count > 0) announce({ kind: "sessionsEnded", personId });
  return count;
}

/**
 * The Person for a Discord user, made the first time they sign in or run a
 * command that saves something (C1). Only the id and display name are
 * stored; the name follows their Discord name on each sign-in or command,
 * except for a forgotten person, whose row is never written again.
 */
export async function personForDiscordUser(user: {
  id: string;
  username: string;
  globalName?: string | null;
}): Promise<Person> {
  if (!DISCORD_ID_PATTERN.test(user.id)) throw new InvalidDiscordId();
  const displayName = user.globalName || user.username;
  // A forgotten person's row is left exactly as it is (createSession then refuses it).
  const existing = await prisma.person.findUnique({ where: { discordId: user.id } });
  if (existing?.forgottenAt) return existing;
  return prisma.person.upsert({
    where: { discordId: user.id },
    create: { discordId: user.id, displayName },
    update: { displayName },
  });
}
