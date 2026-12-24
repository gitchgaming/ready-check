import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { withAudit } from "@ready-check/core/audit.js";
import { announce, listenerCount, onChange, type ChangeEvent } from "@ready-check/core/changes.js";
import {
  SESSION_IDLE_MS,
  SESSION_MAX_MS,
  createSession,
  deleteSession,
  deleteSessionsFor,
  sessionAlive,
} from "@ready-check/core/sessions.js";
import type { Guild, Person } from "@ready-check/core/generated/prisma/client.js";
import { makeGuild, makePerson, resetForever } from "../../../../../test/forever.js";

// D6: core announces every change, in process, after it commits. Listeners
// run later (setImmediate), so a caller never waits on them, and a listener
// that throws or rejects only logs, by error name. Events carry ids and fixed
// action names only.

let person: Person;
let guild: Guild;
let seen: ChangeEvent[];
let stop: (() => void)[];

const flush = async () => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
};
function listen(listener: (e: ChangeEvent) => unknown = (e) => seen.push(e)) {
  const off = onChange(listener);
  stop.push(off);
  return off;
}

beforeEach(async () => {
  await resetForever();
  person = await makePerson({ discordId: "900000000000000001", displayName: "Lars Leader" });
  guild = await makeGuild({ serverId: "111111111111111111", name: "Guild One" });
  seen = [];
  stop = [];
});

afterEach(() => {
  for (const off of stop) off();
  vi.restoreAllMocks();
});

const mapRole = (roleId = "500000000000000501") =>
  withAudit(
    { kind: "person", person },
    (row: { id: string }) => ({ action: "guild.mapRole", guildId: guild.id, targetIds: [row.id], change: { roleId, before: null, after: "OFFICER" } }),
    (tx) => tx.guildRole.create({ data: { guildId: guild.id, roleId, level: "OFFICER", mappedById: person.id } }),
  );

describe("announce and onChange", () => {
  it("delivers to every listener, later, never inside the caller", async () => {
    const other: ChangeEvent[] = [];
    listen();
    listen((e) => other.push(e));
    announce({ kind: "server", serverId: "111111111111111111" });
    expect(seen).toEqual([]); // not synchronous
    await flush();
    expect(seen).toEqual([{ kind: "server", serverId: "111111111111111111" }]);
    expect(other).toEqual(seen);
  });

  it("stops delivering after unsubscribe, and counts listeners", async () => {
    const before = listenerCount();
    const off = listen();
    expect(listenerCount()).toBe(before + 1);
    off();
    expect(listenerCount()).toBe(before);
    off(); // twice is harmless
    expect(listenerCount()).toBe(before);
    announce({ kind: "server", serverId: "111111111111111111" });
    await flush();
    expect(seen).toEqual([]);
  });

  it("a listener that throws or rejects only logs, by error name, and the others still hear", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    class SecretError extends Error {
      override name = "SecretError";
    }
    listen(() => {
      throw new SecretError("Lars Leader 900000000000000001");
    });
    listen(async () => {
      throw new SecretError("token abc123");
    });
    listen();
    expect(() => announce({ kind: "server", serverId: "111111111111111111" })).not.toThrow();
    await flush();
    expect(seen).toHaveLength(1);
    const logged = JSON.stringify(errors.mock.calls.map((c) => c.map(String)));
    expect(logged).toContain("SecretError");
    expect(logged).not.toContain("Lars");
    expect(logged).not.toContain("900000000000000001");
    expect(logged).not.toContain("abc123");
  });

  it("doesn't make the caller wait on a slow listener", async () => {
    let release: () => void = () => {};
    listen(() => new Promise<void>((r) => (release = r)));
    const started = Date.now();
    announce({ kind: "server", serverId: "111111111111111111" });
    expect(Date.now() - started).toBeLessThan(50);
    await flush();
    release();
  });
});

describe("withAudit", () => {
  it("announces after the transaction commits, with the entry's guild, action and targets", async () => {
    let committed: boolean | undefined;
    listen(async (e) => {
      seen.push(e);
      committed = (await prisma.guildRole.count({ where: { guildId: guild.id } })) === 1;
    });
    const row = await mapRole();
    await vi.waitFor(() => expect(committed).toBe(true));
    expect(seen).toEqual([{ kind: "record", guildId: guild.id, action: "guild.mapRole", targetIds: [row.id] }]);
  });

  it("returns as soon as it commits, even if a listener never finishes", async () => {
    listen(() => new Promise<void>(() => {}));
    await expect(mapRole()).resolves.toMatchObject({ guildId: guild.id });
  });

  it("announces nothing when the change rolls back", async () => {
    listen();
    await expect(
      withAudit({ kind: "person", person }, { action: "guild.mapRole", guildId: guild.id }, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    await mapRole("500000000000000501");
    await flush();
    seen.length = 0;
    // A unique violation inside the transaction rolls it back too.
    await expect(mapRole("500000000000000501")).rejects.toThrow();
    await flush();
    expect(seen).toEqual([]);
  });

  it("carries ids and the action only, never the change's values or free text", async () => {
    listen();
    await withAudit(
      { kind: "person", person },
      { action: "guild.editBasics", guildId: guild.id, targetIds: [guild.id], change: { timezone: "UTC" }, texts: [{ kind: "guildName", text: "Secret Name" }] },
      (tx) => tx.guild.update({ where: { id: guild.id }, data: { name: "Secret Name" } }),
    );
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    const said = JSON.stringify(seen);
    expect(said).not.toContain("Secret Name");
    expect(said).not.toContain("UTC");
    expect(said).not.toContain("Lars");
    expect(Object.keys(seen[0]!).sort()).toEqual(["action", "guildId", "kind", "targetIds"]);
  });
});

describe("ending sessions", () => {
  it("deleteSessionsFor announces sessionsEnded with the person's id", async () => {
    await createSession(person.id);
    listen();
    await deleteSessionsFor(person.id);
    await vi.waitFor(() => expect(seen).toEqual([{ kind: "sessionsEnded", personId: person.id }]));
  });

  it("deleteSession (sign-out) announces sessionEnded with that session's id only", async () => {
    const { token, sessionId } = await createSession(person.id);
    listen();
    await deleteSession(token);
    await vi.waitFor(() => expect(seen).toEqual([{ kind: "sessionEnded", sessionId }]));
  });

  it("sign-out with a token that matches nothing announces nothing", async () => {
    listen();
    await deleteSession("A".repeat(43));
    await flush();
    expect(seen).toEqual([]);
  });
});

describe("sessionAlive", () => {
  const t0 = new Date("2026-12-01T12:00:00Z");
  const at = (ms: number) => new Date(t0.getTime() + ms);

  it("is true for a live session and never extends it", async () => {
    const { sessionId } = await createSession(person.id, t0);
    const before = await prisma.session.findUniqueOrThrow({ where: { id: sessionId } });
    expect(await sessionAlive(sessionId, at(2 * 24 * 60 * 60 * 1000))).toBe(true);
    const after = await prisma.session.findUniqueOrThrow({ where: { id: sessionId } });
    expect(after.lastUsedAt).toEqual(before.lastUsedAt);
    expect(after.expiresAt).toEqual(before.expiresAt);
  });

  it("is false past 30 days idle", async () => {
    const { sessionId } = await createSession(person.id, t0);
    expect(await sessionAlive(sessionId, at(SESSION_IDLE_MS - 1000))).toBe(true);
    expect(await sessionAlive(sessionId, at(SESSION_IDLE_MS + 1000))).toBe(false);
  });

  it("is false past 90 days from sign-in, however recently it was used", async () => {
    const { sessionId } = await createSession(person.id, t0);
    await prisma.session.update({ where: { id: sessionId }, data: { lastUsedAt: at(SESSION_MAX_MS - 1000), expiresAt: at(SESSION_MAX_MS) } });
    expect(await sessionAlive(sessionId, at(SESSION_MAX_MS - 500))).toBe(true);
    expect(await sessionAlive(sessionId, at(SESSION_MAX_MS + 1000))).toBe(false);
  });

  it("is false for a deleted session and for an id that isn't one", async () => {
    const { token, sessionId } = await createSession(person.id, t0);
    await deleteSession(token);
    expect(await sessionAlive(sessionId, at(1000))).toBe(false);
    expect(await sessionAlive("00000000-0000-4000-8000-000000000999", at(1000))).toBe(false);
  });
});
