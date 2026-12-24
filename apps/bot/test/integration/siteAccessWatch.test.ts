import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Person } from "@ready-check/core/generated/prisma/client.js";
import { prisma } from "@ready-check/core/db.js";
import { createSession, deleteSessionsFor } from "@ready-check/core/sessions.js";
import { watchSiteAccess } from "../../src/lib/siteAccessWatch.js";
import { makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";
import { FakeDirectory } from "../../../../packages/core/test/integration/access/directory.js";

// D4: when someone leaves a listed server, is banned, or loses a mapped role,
// their site sessions end within 2 seconds, unless they still qualify some
// other way. A cold cache, an unlisted server, an unknown person or a ghost
// never ends anything.

const S1 = "111111111111111111";
const S2 = "222222222222222222";
const OFFICER = "601";
const SECOND_OFFICER = "602";
const OTHER_OFFICER = "603";
const WITHIN_MS = 2000;
const QUIET_MS = 2200;

let officer: Person;
let directory: FakeDirectory;
let client: EventEmitter;
let endSessions: ReturnType<typeof vi.fn<(personId: string) => Promise<number>>>;
let stop: (() => void) | void;

beforeEach(async () => {
  await resetForever();
  officer = await makePerson({ discordId: "910000000000000001", displayName: "Olivia Officer" });
  const guild = await makeGuild({ serverId: S1, name: "Guild One" });
  const other = await makeGuild({ serverId: S2, name: "Guild Two" });
  await makeGuildRole(guild, officer, { roleId: OFFICER, level: "OFFICER" });
  await makeGuildRole(guild, officer, { roleId: SECOND_OFFICER, level: "OFFICER" });
  await makeGuildRole(other, officer, { roleId: OTHER_OFFICER, level: "OFFICER" });
  await makeGuildMember(guild, officer);
  await createSession(officer.id);
  directory = new FakeDirectory();
  directory.join(S1, officer.discordId, [OFFICER]);
  directory.server(S2);
  client = new EventEmitter();
  endSessions = vi.fn(async (personId: string) => deleteSessionsFor(personId));
});

afterEach(() => {
  if (typeof stop === "function") stop();
  stop = undefined;
  vi.restoreAllMocks();
});

function watch(allowedServerIds: readonly string[] = [S1]) {
  stop = watchSiteAccess(client as never, { directory, allowedServerIds, endSessions });
}

const member = (discordId: string, serverId: string, roles: string[]) => ({
  id: discordId,
  user: { id: discordId, bot: false },
  guild: { id: serverId },
  roles: { cache: new Map(roles.map((r) => [r, { id: r }])) },
});

async function expectEndedWithin(personId: string) {
  await vi.waitFor(() => expect(endSessions).toHaveBeenCalledWith(personId), { timeout: WITHIN_MS, interval: 20 });
  await vi.waitFor(async () => expect(await prisma.session.count({ where: { personId } })).toBe(0), {
    timeout: 500,
    interval: 20,
  });
}
async function expectNothingEnded() {
  await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
  expect(endSessions).not.toHaveBeenCalled();
  expect(await prisma.session.count({ where: { personId: officer.id } })).toBe(1);
}

describe("losing access", () => {
  it("leaving the server ends their sessions within 2 seconds", async () => {
    watch();
    directory.leave(S1, officer.discordId);
    client.emit("guildMemberRemove", member(officer.discordId, S1, [OFFICER]));
    await expectEndedWithin(officer.id);
  });

  it("a ban ends their sessions within 2 seconds", async () => {
    watch();
    directory.leave(S1, officer.discordId);
    client.emit("guildBanAdd", { guild: { id: S1 }, user: { id: officer.discordId } });
    await expectEndedWithin(officer.id);
  });

  // Decided: a ban ends sessions outright, since Discord can send it before
  // the member leaves the cache.
  it("a ban ends sessions even before the cache drops the member", async () => {
    watch();
    client.emit("guildBanAdd", { guild: { id: S1 }, user: { id: officer.discordId } });
    await expectEndedWithin(officer.id);
  });

  it("losing the mapped role ends their sessions within 2 seconds", async () => {
    watch();
    directory.removeRole(S1, officer.discordId, OFFICER);
    client.emit("guildMemberUpdate", member(officer.discordId, S1, [OFFICER]), member(officer.discordId, S1, []));
    await expectEndedWithin(officer.id);
  });
});

describe("keeping access", () => {
  it("losing one officer role while holding another ends nothing", async () => {
    directory.join(S1, officer.discordId, [OFFICER, SECOND_OFFICER]);
    watch();
    directory.removeRole(S1, officer.discordId, OFFICER);
    client.emit(
      "guildMemberUpdate",
      member(officer.discordId, S1, [OFFICER, SECOND_OFFICER]),
      member(officer.discordId, S1, [SECOND_OFFICER]),
    );
    await expectNothingEnded();
  });

  it("leaving one listed server while an officer in another listed one ends nothing", async () => {
    directory.join(S2, officer.discordId, [OTHER_OFFICER]);
    watch([S1, S2]);
    directory.leave(S1, officer.discordId);
    client.emit("guildMemberRemove", member(officer.discordId, S1, [OFFICER]));
    await expectNothingEnded();
  });

  it("an update that doesn't change roles ends nothing", async () => {
    watch();
    client.emit("guildMemberUpdate", member(officer.discordId, S1, [OFFICER]), member(officer.discordId, S1, [OFFICER]));
    await expectNothingEnded();
  });
});

describe("never ends anything", () => {
  it("for a server that isn't listed", async () => {
    watch([S2]);
    directory.leave(S1, officer.discordId);
    client.emit("guildMemberRemove", member(officer.discordId, S1, [OFFICER]));
    await expectNothingEnded();
  });

  it("while the cache isn't ready", async () => {
    watch();
    directory.leave(S1, officer.discordId);
    directory.setReady(S1, false);
    client.emit("guildMemberRemove", member(officer.discordId, S1, [OFFICER]));
    await expectNothingEnded();
  });

  it("while another listed server, where they may still qualify, is cold", async () => {
    // They lose S1's role; S2, where they're an officer, hasn't warmed up,
    // so site.enter can't say yet. A restart mustn't sign them out.
    directory.join(S2, officer.discordId, [OTHER_OFFICER]).setReady(S2, false);
    watch([S1, S2]);
    directory.removeRole(S1, officer.discordId, OFFICER);
    client.emit("guildMemberUpdate", member(officer.discordId, S1, [OFFICER]), member(officer.discordId, S1, []));
    await expectNothingEnded();
  });

  it("for someone with no Person, without throwing", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    watch();
    client.emit("guildMemberRemove", member("910000000000000099", S1, []));
    await expectNothingEnded();
    expect(error).not.toHaveBeenCalled();
  });

  it("for a ghost test raider", async () => {
    const ghost = await makePerson({ discordId: "ghost:0b7f6c1e-3a52-4d5e-9a61-0f2d9c4b8e11", isTest: true });
    watch();
    client.emit("guildMemberRemove", member(ghost.discordId, S1, []));
    await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
    expect(endSessions).not.toHaveBeenCalled();
  });
});

describe("errors", () => {
  it("only log, without the person's name, and the next event still works", async () => {
    const other = await makePerson({ discordId: "910000000000000002", displayName: "Lars Leader" });
    await createSession(other.id);
    directory.join(S1, other.discordId, [OFFICER]);
    const logged: unknown[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      logged.push(...args);
    });
    endSessions.mockRejectedValueOnce(new Error("database is down"));
    watch();
    directory.leave(S1, officer.discordId).leave(S1, other.discordId);
    client.emit("guildMemberRemove", member(officer.discordId, S1, [OFFICER]));
    await vi.waitFor(() => expect(endSessions).toHaveBeenCalledTimes(1), { timeout: WITHIN_MS, interval: 20 });
    client.emit("guildMemberRemove", member(other.discordId, S1, [OFFICER]));
    await expectEndedWithin(other.id);
    await vi.waitFor(() => expect(logged.length).toBeGreaterThan(0), { timeout: 500, interval: 20 });
    const text = logged.map((x) => (x instanceof Error ? x.message : String(x))).join("\n");
    expect(text).not.toContain("Olivia Officer");
    expect(text).not.toContain("Lars Leader");
  });
});

it("stops listening when stopped", async () => {
  watch();
  if (typeof stop === "function") stop();
  stop = undefined;
  directory.leave(S1, officer.discordId);
  client.emit("guildMemberRemove", member(officer.discordId, S1, [OFFICER]));
  await expectNothingEnded();
});

describe("changes that aren't one member's", () => {
  it("a deleted mapped role rechecks everyone with a session", async () => {
    watch();
    directory.removeRole(S1, officer.discordId, OFFICER);
    client.emit("roleDelete", { id: OFFICER, guild: { id: S1 } });
    await expectEndedWithin(officer.id);
  });

  it("a deleted role that leaves them qualified ends nothing", async () => {
    watch();
    client.emit("roleDelete", { id: "699", guild: { id: S1 } });
    await expectNothingEnded();
  });

  it("a new server owner rechecks the old one", async () => {
    const owner = await makePerson({ discordId: "910000000000000003", displayName: "Owen Owner" });
    await createSession(owner.id);
    directory.join(S1, owner.discordId).setOwner(S1, owner.discordId);
    watch();
    directory.setOwner(S1, officer.discordId);
    client.emit("guildUpdate", { id: S1, ownerId: owner.discordId }, { id: S1, ownerId: officer.discordId });
    await expectEndedWithin(owner.id);
    expect(endSessions).not.toHaveBeenCalledWith(officer.id);
  });

  it("the bot leaving a listed server rechecks everyone with a session", async () => {
    watch();
    // The bot's directory treats a server it isn't in as warm and empty.
    directory.leave(S1, officer.discordId);
    client.emit("guildDelete", { id: S1 });
    await expectEndedWithin(officer.id);
  });

  it("events from an unlisted server are ignored", async () => {
    watch([S2]);
    directory.leave(S1, officer.discordId);
    client.emit("roleDelete", { id: OFFICER, guild: { id: S1 } });
    client.emit("guildDelete", { id: S1 });
    client.emit("guildBanAdd", { guild: { id: S1 }, user: { id: officer.discordId } });
    await expectNothingEnded();
  });
});

describe("rechecking everyone", () => {
  it("carries on past one person whose sessions can't be ended, logging only ids", async () => {
    const other = await makePerson({ discordId: "910000000000000004", displayName: "Lars Leader" });
    await createSession(other.id);
    directory.join(S1, other.discordId, [OFFICER]);
    const logged: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    endSessions.mockImplementation(async (personId: string) => {
      if (personId === officer.id) throw Object.assign(new Error(`row for ${officer.discordId}`), { code: "P2025" });
      return deleteSessionsFor(personId);
    });
    watch();
    directory.leave(S1, officer.discordId).leave(S1, other.discordId);
    client.emit("roleDelete", { id: OFFICER, guild: { id: S1 } });
    await expectEndedWithin(other.id);
    await vi.waitFor(() => expect(logged.join("\n")).toContain(officer.id), { timeout: 500, interval: 20 });
    const text = logged.join("\n");
    expect(text).not.toContain(officer.discordId);
    expect(text).not.toContain("Olivia Officer");
  });
});
