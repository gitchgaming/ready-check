import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import {
  SESSION_IDLE_MS,
  SESSION_MAX_MS,
  SESSION_TOUCH_MS,
  SessionRefused,
  createSession,
  deleteSession,
  deleteSessionsFor,
  findSession,
} from "@ready-check/core/sessions.js";
import { makePerson, resetForever } from "../../../../../test/forever.js";

// D2: a session is a random token in a cookie, stored only as its SHA-256.
// It lasts 30 days from its last use (checked at most hourly) and never
// more than 90 days from sign-in.

const DAY = 24 * 3600 * 1000;
const T0 = new Date("2027-01-04T18:00:00Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

beforeEach(resetForever);

it("uses 30 idle days, 90 days at most, and touches at most hourly", () => {
  expect(SESSION_IDLE_MS).toBe(30 * DAY);
  expect(SESSION_MAX_MS).toBe(90 * DAY);
  expect(SESSION_TOUCH_MS).toBe(3600 * 1000);
});

describe("createSession", () => {
  it("returns a 32-byte base64url token and stores only its hash", async () => {
    const person = await makePerson();
    const { token, sessionId, expiresAt } = await createSession(person.id, T0);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const row = await prisma.session.findUniqueOrThrow({ where: { id: sessionId } });
    expect(row.tokenHash).toBe(sha256(token));
    expect(row.personId).toBe(person.id);
    expect(JSON.stringify(row)).not.toContain(token);
    expect(expiresAt).toEqual(at(30 * DAY));
    expect(row.expiresAt).toEqual(at(30 * DAY));
  });

  it("makes a new token every time", async () => {
    const person = await makePerson();
    const a = await createSession(person.id, T0);
    const b = await createSession(person.id, T0);
    expect(a.token).not.toBe(b.token);
    expect(await prisma.session.count({ where: { personId: person.id } })).toBe(2);
  });

  it("refuses a forgotten person", async () => {
    const person = await makePerson({ forgottenAt: T0 });
    await expect(createSession(person.id, T0)).rejects.toBeInstanceOf(SessionRefused);
    expect(await prisma.session.count()).toBe(0);
  });

  it("refuses a ghost test raider", async () => {
    const ghost = await makePerson({ discordId: "ghost:0b7f6c1e-3a52-4d5e-9a61-0f2d9c4b8e11", isTest: true });
    await expect(createSession(ghost.id, T0)).rejects.toBeInstanceOf(SessionRefused);
    expect(await prisma.session.count()).toBe(0);
  });
});

describe("findSession", () => {
  it("finds the person behind a token", async () => {
    const person = await makePerson({ displayName: "Velenwyn" });
    const { token, sessionId } = await createSession(person.id, T0);
    expect(await findSession(token, at(1000))).toEqual({
      sessionId,
      person: { id: person.id, displayName: "Velenwyn" },
      discordId: person.discordId,
      viewAs: null,
    });
  });

  it.each([
    ["unknown", "A".repeat(43)],
    ["empty", ""],
    ["too short", "abc"],
    ["too long", "A".repeat(44)],
    ["not base64url", "+".repeat(43)],
    ["padded", "A".repeat(42) + "="],
  ])("is null for a token that's %s", async (_what, token) => {
    const person = await makePerson();
    await createSession(person.id, T0);
    expect(await findSession(token, T0)).toBeNull();
  });

  it("is null for the hash itself, so a leaked database row can't sign in", async () => {
    const person = await makePerson();
    const { sessionId } = await createSession(person.id, T0);
    const row = await prisma.session.findUniqueOrThrow({ where: { id: sessionId } });
    expect(await findSession(row.tokenHash, T0)).toBeNull();
  });

  it("is null at expiry, and deletes the row", async () => {
    const person = await makePerson();
    const { token, sessionId } = await createSession(person.id, T0);
    expect(await findSession(token, at(30 * DAY))).toBeNull();
    expect(await prisma.session.findUnique({ where: { id: sessionId } })).toBeNull();
  });

  it("is null 90 days after sign-in, even when last used a moment before", async () => {
    const person = await makePerson();
    const { token, sessionId } = await createSession(person.id, T0);
    // The furthest the database allows (rule session_lifetime).
    await prisma.session.update({ where: { id: sessionId }, data: { expiresAt: at(90 * DAY), lastUsedAt: at(90 * DAY - 1000) } });
    expect(await findSession(token, at(90 * DAY - 1))).not.toBeNull();
    expect(await findSession(token, at(90 * DAY))).toBeNull();
  });

  it("is null once the person is forgotten", async () => {
    const person = await makePerson();
    const { token } = await createSession(person.id, T0);
    await prisma.person.update({ where: { id: person.id }, data: { forgottenAt: at(1000) } });
    expect(await findSession(token, at(2000))).toBeNull();
  });

  it("writes nothing when used again within the hour", async () => {
    const person = await makePerson();
    const { token, sessionId } = await createSession(person.id, T0);
    const before = await prisma.session.findUniqueOrThrow({ where: { id: sessionId } });
    expect(await findSession(token, at(SESSION_TOUCH_MS - 1))).not.toBeNull();
    expect(await prisma.session.findUniqueOrThrow({ where: { id: sessionId } })).toEqual(before);
  });

  it("slides the expiry to 30 days from use after an hour", async () => {
    const person = await makePerson();
    const { token, sessionId } = await createSession(person.id, T0);
    const use = at(SESSION_TOUCH_MS);
    expect(await findSession(token, use)).not.toBeNull();
    const row = await prisma.session.findUniqueOrThrow({ where: { id: sessionId } });
    expect(row.lastUsedAt).toEqual(use);
    expect(row.expiresAt).toEqual(new Date(use.getTime() + 30 * DAY));
  });

  it("keeps someone signed in while they come back within 30 days, up to 90 days", async () => {
    const person = await makePerson();
    const { token, sessionId } = await createSession(person.id, T0);
    for (const day of [20, 40, 60, 80]) expect(await findSession(token, at(day * DAY)), `day ${day}`).not.toBeNull();
    const row = await prisma.session.findUniqueOrThrow({ where: { id: sessionId } });
    expect(row.expiresAt).toEqual(at(90 * DAY));
    expect(await findSession(token, at(90 * DAY - 1))).not.toBeNull();
    expect(await findSession(token, at(90 * DAY))).toBeNull();
  });

  it("ends a session unused for 30 days, even after earlier use", async () => {
    const person = await makePerson();
    const { token } = await createSession(person.id, T0);
    expect(await findSession(token, at(10 * DAY))).not.toBeNull();
    expect(await findSession(token, at(40 * DAY - 1))).not.toBeNull();
    expect(await findSession(token, at(80 * DAY))).toBeNull();
  });
});

describe("deleting sessions", () => {
  it("deleteSession ends one session, and ignores an unknown token", async () => {
    const person = await makePerson();
    const a = await createSession(person.id, T0);
    const b = await createSession(person.id, T0);
    await deleteSession(a.token);
    await expect(deleteSession("A".repeat(43))).resolves.toBeUndefined();
    await expect(deleteSession("")).resolves.toBeUndefined();
    expect(await findSession(a.token, T0)).toBeNull();
    expect(await findSession(b.token, T0)).not.toBeNull();
  });

  it("deleteSessionsFor ends every session of one person and says how many", async () => {
    const person = await makePerson();
    const other = await makePerson({ discordId: "200000000000000002" });
    await createSession(person.id, T0);
    await createSession(person.id, T0);
    const kept = await createSession(other.id, T0);
    expect(await deleteSessionsFor(person.id)).toBe(2);
    expect(await deleteSessionsFor(person.id)).toBe(0);
    expect(await findSession(kept.token, T0)).not.toBeNull();
  });
});
