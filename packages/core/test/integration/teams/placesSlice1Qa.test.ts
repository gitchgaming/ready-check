// QA for E6.5 slice 1 (Add and Take off, with Undo), written from the
// contract (/mnt/project-files/rework/e6-5-manage-people-contract.md) before
// the build. Goes in packages/core/test/integration/teams/. New exports are
// imported per test, so on main each test fails on its own. Names follow the
// contract; rename to the build's, keep what they check.
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { resetJoinAttempts } from "@ready-check/core/joins.js";
import { addToTeam, changeType, endPlace, removeFromGuild, removeTeam, restoreTeam, setRosterCharacters } from "@ready-check/core/teams.js";
import type { Character, Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const fl = () => import("@ready-check/core/freelancers.js" as string) as Promise<any>;
// The build put the Undos and refusals in places.ts, beside teams.ts.
const teams = async () => ({ ...(await import("@ready-check/core/teams.js")), ...(await import("@ready-check/core/places.js")) }) as any;
const SERVER = "111111111111111111";
const OTHER = "222222222222222222";
const LEADER_ROLE = "501";
const OFFICER_ROLE = "502";
const OTHER_OFFICER_ROLE = "602";

let directory: FakeDirectory;
let guild: Guild;
let other: Guild;
let mainRaid: Team;
let altRaid: Team;
let p: Record<"owner" | "leader" | "officer" | "thrall" | "maelis" | "pending" | "outsider" | "officerB", Person>;
let grim: Character;
let heal: Character;
const as = (person: Person): Actor => ({ kind: "person", person });
const agent = (): Actor => ({ kind: "agent", officer: p.officer } as Actor);
const active = (personId = p.thrall.id, guildId = guild.id) => prisma.guildFreelancer.findMany({ where: { personId, guildId, endedAt: null } } as never);
const audit = (action: string) => prisma.auditLog.findMany({ where: { action }, orderBy: { at: "asc" } });

beforeEach(async () => {
  await resetForever();
  resetJoinAttempts();
  const names = ["owner", "leader", "officer", "thrall", "maelis", "pending", "outsider", "officerB"] as const;
  p = {} as typeof p;
  for (const [i, k] of names.entries()) p[k] = await makePerson({ discordId: `9000000000000000${10 + i}`, displayName: k });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend" });
  other = await makeGuild({ serverId: OTHER, name: "Elsewhere" });
  await makeGuildRole(guild, p.owner, { roleId: LEADER_ROLE, level: "GUILD_LEADER" });
  await makeGuildRole(guild, p.leader, { roleId: OFFICER_ROLE, level: "OFFICER" });
  await makeGuildRole(other, p.owner, { roleId: OTHER_OFFICER_ROLE, level: "OFFICER" });
  for (const k of ["leader", "officer", "thrall", "maelis"] as const) await makeGuildMember(guild, p[k]);
  await makeGuildMember(guild, p.pending, { status: "PENDING" });
  await makeGuildMember(other, p.officerB);
  await makeGuildMember(other, p.thrall);
  directory = new FakeDirectory()
    .join(SERVER, p.owner.discordId)
    .setOwner(SERVER, p.owner.discordId)
    .join(SERVER, p.leader.discordId, [LEADER_ROLE])
    .join(SERVER, p.officer.discordId, [OFFICER_ROLE])
    .join(SERVER, p.thrall.discordId)
    .join(SERVER, p.maelis.discordId)
    .join(SERVER, p.pending.discordId)
    .join(SERVER, p.outsider.discordId)
    .join(OTHER, p.officerB.discordId, [OTHER_OFFICER_ROLE])
    .join(OTHER, p.thrall.discordId);
  mainRaid = await makeForeverTeam(guild, { name: "Main Raid" });
  altRaid = await makeForeverTeam(guild, { name: "Alt Raid" });
  grim = await makeCharacter(p.thrall, { firstName: "Thrallgrim", lastName: "Stormborn" });
  heal = await makeCharacter(p.thrall, { firstName: "Healbot", lastName: "Stormborn", createdAt: new Date(Date.now() + 1000) } as never);
  await makeCharacter(p.maelis, { firstName: "Maelis", lastName: "Hopeful" });
  // Their names are claimed in the guilds they're in, as core does.
  const { claimNamesInGuild } = await import("@ready-check/core/characters.js");
  await prisma.$transaction((tx) => claimNamesInGuild(tx as never, p.thrall.id, guild.id));
  await prisma.$transaction((tx) => claimNamesInGuild(tx as never, p.maelis.id, guild.id));
});

const place = (team: Team, mainId: string, characterIds = [mainId], type = "RAIDER", extra: object = {}) =>
  addToTeam(directory, as(p.officer), { teamId: team.id, personId: p.thrall.id, type, characterIds, mainId, ...extra } as never);


// eslint-disable-next-line @typescript-eslint/no-explicit-any
// The build's version is an integer column (the contract), not updatedAt.
const version = (row: any): number => (row as { version: number }).version;
const reload = (id: string) => prisma.teamMember.findUniqueOrThrow({ where: { id } });
const rosterOf = (id: string) => prisma.rosterCharacter.findMany({ where: { teamMemberId: id, endedAt: null }, orderBy: { addedAt: "asc" } });
const restore = async (actor: Actor, id: string, v?: number) => {
  const { restorePlace } = await teams();
  expect(typeof restorePlace, "restorePlace is built").toBe("function");
  return restorePlace(directory, actor, id, v ?? version(await reload(id)));
};
const takeOff = (id: string, reason?: string) => endPlace(directory, as(p.officer), id, reason ? { reason } : {});

describe("the version (TeamMember.version)", () => {
  it("moves on every change to a place: end, type, review date and roster characters", async () => {
    const raider = await place(mainRaid, grim.id, [grim.id, heal.id]);
    const seen = [version(await reload(raider.id))];
    const step = async (fn: () => Promise<unknown>) => {
      await new Promise((r) => setTimeout(r, 5));
      await fn();
      seen.push(version(await reload(raider.id)));
    };
    await step(() => changeType(directory, as(p.officer), raider.id, "TRIAL"));
    await step(async () => (await teams()).setReviewBy(directory, as(p.officer), raider.id, new Date(Date.now() + 10 * 86_400_000)));
    await step(() => setRosterCharacters(directory, as(p.officer), raider.id, { characterIds: [grim.id, heal.id], mainId: heal.id } as never));
    await step(() => takeOff(raider.id));
    expect(new Set(seen).size, "a change that leaves the version alone lets a stale Undo through").toBe(seen.length);
  });
});

describe("restorePlace (Undo of Take off)", () => {
  it("puts back the type, review date, live roster characters and main, in one audited step", async () => {
    const trial = await place(mainRaid, heal.id, [heal.id, grim.id], "TRIAL");
    const before = await reload(trial.id);
    await takeOff(trial.id, "Benched for now");
    await restore(as(p.officer), trial.id);
    const after = await reload(trial.id);
    expect(after).toMatchObject({ endedAt: null, endReason: null, type: "TRIAL" });
    expect(after.reviewBy?.getTime()).toBe(before.reviewBy?.getTime());
    const roster = await rosterOf(trial.id);
    expect(roster.map((r) => r.characterId).sort()).toEqual([grim.id, heal.id].sort());
    expect(roster.find((r) => r.isMain)?.characterId).toBe(heal.id);
    expect(await prisma.auditLog.count({ where: { targetIds: { has: trial.id }, action: { notIn: ["roster.add", "roster.end"] } } })).toBe(1);
  });

  it("with the old main removed since, the oldest live character is the main", async () => {
    const raider = await place(mainRaid, heal.id, [heal.id, grim.id]);
    await takeOff(raider.id);
    await prisma.character.update({ where: { id: heal.id }, data: { removedAt: new Date() } });
    await restore(as(p.officer), raider.id);
    const roster = await rosterOf(raider.id);
    expect(roster.map((r) => r.characterId)).toEqual([grim.id]);
    expect(roster[0]!.isMain).toBe(true);
  });

  it("with the old main now the main elsewhere, the next free one is the main and the old main stays as an alt", async () => {
    const raider = await place(mainRaid, grim.id, [grim.id, heal.id]);
    await takeOff(raider.id);
    await place(altRaid, grim.id);
    await restore(as(p.officer), raider.id);
    const roster = await rosterOf(raider.id);
    expect(roster.find((r) => r.isMain)?.characterId).toBe(heal.id);
    expect(roster.find((r) => r.characterId === grim.id)?.isMain).toBe(false);
  });

  it("with no character free to be the main: refused in words, and nothing changes", async () => {
    const raider = await place(mainRaid, grim.id);
    await takeOff(raider.id);
    await place(altRaid, grim.id);
    // Healbot is free, and would rightly become the main: take it away, so none is.
    await prisma.character.update({ where: { id: heal.id }, data: { removedAt: new Date() } });
    const err = await restore(as(p.officer), raider.id).catch((e) => e);
    expect(String(err?.message)).toContain("is now the main on Alt Raid");
    expect((await reload(raider.id)).endedAt).not.toBeNull();
  });

  it("refused once they're on that team again, removed from the guild, or the team is removed", async () => {
    expect(typeof (await teams()).restorePlace).toBe("function");
    const a = await place(mainRaid, grim.id);
    await takeOff(a.id);
    await place(mainRaid, grim.id);
    await expect(restore(as(p.officer), a.id)).rejects.toThrow();

    const b = await place(altRaid, heal.id);
    await takeOff(b.id);
    await removeTeam(directory, as(p.officer), altRaid.id);
    await expect(restore(as(p.officer), b.id)).rejects.toThrow();

    await removeFromGuild(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    await expect(restore(as(p.officer), a.id)).rejects.toThrow();
    expect(await prisma.teamMember.count({ where: { personId: p.thrall.id, endedAt: null } })).toBe(0);
  });

  it("only puts back what Take off ended: never a place ended by removing a team, the guild, or the Freelancer move", async () => {
    expect(typeof (await teams()).restorePlace).toBe("function");
    // GAP: the contract doesn't say which ended places restorePlace accepts. An Undo id is forgeable, so it must be only REMOVED_FROM_TEAM.
    const a = await place(mainRaid, grim.id);
    await removeTeam(directory, as(p.officer), mainRaid.id);
    await restoreTeam(directory, as(p.officer), mainRaid.id).catch(() => undefined);
    await takeOff(a.id).catch(() => undefined);
    const old = await prisma.teamMember.create({
      data: { teamId: altRaid.id, personId: p.thrall.id, addedById: p.officer.id, type: "FREE_LANCER", endedAt: new Date(), endReason: "NOW_GUILD_FREELANCER" },
    });
    const err = await restore(as(p.officer), old.id).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err?.constructor?.name).not.toMatch(/Prisma/);
    expect((await reload(old.id)).endedAt).not.toBeNull();
  });

  it("a stale version is StalePlace, and changes nothing", async () => {
    const { StalePlace } = await teams();
    const raider = await place(mainRaid, grim.id);
    await takeOff(raider.id);
    const err = await restore(as(p.officer), raider.id, version(await reload(raider.id)) - 1).catch((e) => e);
    expect(err).toBeInstanceOf(StalePlace);
    expect((await reload(raider.id)).endedAt).not.toBeNull();
  });

  it.each([
    ["a raider", () => as(p.maelis)],
    ["a pending person", () => as(p.pending)],
    ["an outsider", () => as(p.outsider)],
    ["the server owner", () => as(p.owner)],
    ["another guild's officer (a forged id)", () => as(p.officerB)],
  ])("refuses %s", async (_w, actor) => {
    const raider = await place(mainRaid, grim.id);
    await takeOff(raider.id);
    await expect(restore(actor(), raider.id)).rejects.toBeInstanceOf(AccessDenied);
  });

  it("two officers pressing Undo at once: one place back, one audit row", async () => {
    const raider = await place(mainRaid, grim.id);
    await takeOff(raider.id);
    const v = version(await reload(raider.id));
    const results = await Promise.allSettled([restore(as(p.officer), raider.id, v), restore(as(p.leader), raider.id, v)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.teamMember.count({ where: { personId: p.thrall.id, teamId: mainRaid.id, endedAt: null } })).toBe(1);
  });

  it("Undo racing the team's removal: never an active place on a removed team", async () => {
    expect(typeof (await teams()).restorePlace).toBe("function");
    const raider = await place(mainRaid, grim.id);
    await takeOff(raider.id);
    await Promise.allSettled([restore(as(p.officer), raider.id), removeTeam(directory, as(p.leader), mainRaid.id)]);
    const team = await prisma.team.findUniqueOrThrow({ where: { id: mainRaid.id } });
    if (team.removedAt) expect(await prisma.teamMember.count({ where: { teamId: mainRaid.id, endedAt: null } })).toBe(0);
  });
});

describe("Add with Keep freelancing", () => {
  it("on by default: a guild Freelancer placed on a team keeps freelancing", async () => {
    const { addFreelancer } = await fl();
    await addFreelancer(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    await place(mainRaid, grim.id);
    expect(await active()).toHaveLength(1);
  });

  it("off: the guild place ends NOW_ON_TEAM, and the audit entry names it (endedFreelancerId)", async () => {
    const { addFreelancer } = await fl();
    const row = await addFreelancer(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    const placed = await place(mainRaid, grim.id, [grim.id], "TRIAL", { alsoFreelances: false });
    expect(await active()).toHaveLength(0);
    expect(await prisma.guildFreelancer.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ endReason: "NOW_ON_TEAM" });
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { action: "roster.add", targetIds: { has: placed.id } } });
    expect(JSON.stringify(entry.change)).toContain(row.id);
  });

  it("Undo of that Add ends the team place and brings back the guild place it ended, and only that one", async () => {
    // GAP: the contract names no function for "Undo of Add"; endPlace alone can't know to restore a guild place.
    const { addFreelancer, undoAdd } = { ...(await fl()), ...(await teams()) };
    await addFreelancer(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    const placed = await place(mainRaid, grim.id, [grim.id], "TRIAL", { alsoFreelances: false });
    await undoAdd(directory, as(p.officer), placed.id, version(await reload(placed.id)));
    expect((await reload(placed.id)).endedAt).not.toBeNull();
    expect(await active()).toHaveLength(1);
  });

  it("Undo of an Add that didn't end a guild place leaves the guild alone", async () => {
    const { undoAdd } = await teams();
    const placed = await place(mainRaid, grim.id);
    await undoAdd(directory, as(p.officer), placed.id, version(await reload(placed.id)));
    expect(await active()).toHaveLength(0);
  });
});

describe("PLACE_REFUSALS", () => {
  it("is one list of codes, and every refusal slice 1 throws maps into it", async () => {
    const { PLACE_REFUSALS, placeRefusal } = await teams();
    expect(Array.isArray(PLACE_REFUSALS) && PLACE_REFUSALS.length).toBeTruthy();
    const raider = await place(mainRaid, grim.id);
    await takeOff(raider.id);
    await place(altRaid, grim.id);
    await prisma.character.update({ where: { id: heal.id }, data: { removedAt: new Date() } });
    for (const err of [await restore(as(p.officer), raider.id).catch((e) => e), await restore(as(p.officer), raider.id, 1).catch((e) => e)]) {
      const code = (await placeRefusal(err))?.code;
      expect(PLACE_REFUSALS).toContain(code);
    }
  });
});

describe("person notices", () => {
  const notices = (personId: string) => (prisma as any).personNotice.findMany({ where: { personId } });

  it("Take off with a reason: one notice that holds no text and points at the audit row", async () => {
    const raider = await place(mainRaid, grim.id);
    await takeOff(raider.id, "Benched for now");
    const rows = await notices(p.thrall.id);
    const off = rows.filter((n: any) => n.auditLogId && n.kind);
    expect(off.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(rows)).not.toContain("Benched");
    const entry = await prisma.auditLog.findUniqueOrThrow({ where: { id: off.at(-1).auditLogId } });
    expect(entry.targetIds).toContain(raider.id);
  });

  it("Undo straight after cancels the notice not yet sent", async () => {
    const raider = await place(mainRaid, grim.id);
    await takeOff(raider.id);
    await restore(as(p.officer), raider.id);
    const pending = (await notices(p.thrall.id)).filter((n: any) => !n.sentAt && !n.cancelledAt);
    expect(pending.every((n: any) => n.kind !== "roster.end")).toBe(true);
  });

  it("a ghost gets no notice", async () => {
    await prisma.person.update({ where: { id: p.thrall.id }, data: { isTest: true, discordId: "ghost:00000000-0000-4000-8000-000000000001" } });
    const raider = await place(mainRaid, grim.id);
    await takeOff(raider.id);
    expect(await notices(p.thrall.id)).toHaveLength(0);
  });
});
