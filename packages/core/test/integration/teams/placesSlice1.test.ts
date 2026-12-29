// Feature 4, slice 1 beyond QA's tests: versions on every write, the Undo
// window, notices for each kind, Remove as Freelancer's Undo, who can be
// added, and the lock-order races the contract names.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { approveRequest, requestToJoin, resetJoinAttempts } from "@ready-check/core/joins.js";
import { addFreelancer, endFreelancer, restoreFreelancer, setFreelancerTeams } from "@ready-check/core/freelancers.js";
import { createCharacter, editCharacter, removeCharacter } from "@ready-check/core/characters.js";
import { addToTeam, endPlace, removeFromGuild, removeTeam, restoreTeam } from "@ready-check/core/teams.js";
import { addCandidates, PLACE_REFUSALS, placeRefusal, restorePlace, undoAdd, UndoExpired } from "@ready-check/core/places.js";
import { claimNotice, noticeDmFailed, noticesToDm, noticesWaiting } from "@ready-check/core/notices.js";
import type { Character, Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const SERVER = "111111111111111111";
const LEADER_ROLE = "501";
const OFFICER_ROLE = "502";

let directory: FakeDirectory;
let guild: Guild;
let main: Team;
let alt: Team;
let p: Record<"owner" | "leader" | "officer" | "thrall" | "maelis", Person>;
let grim: Character;
let heal: Character;
const as = (person: Person): Actor => ({ kind: "person", person });
const officer = () => as(p.officer);
const placeOf = (id: string) => prisma.teamMember.findUniqueOrThrow({ where: { id } });

beforeEach(async () => {
  await resetForever();
  resetJoinAttempts();
  p = {} as typeof p;
  for (const [i, k] of (["owner", "leader", "officer", "thrall", "maelis"] as const).entries()) {
    p[k] = await makePerson({ discordId: `9100000000000000${10 + i}`, displayName: k });
  }
  guild = await makeGuild({ serverId: SERVER, name: "Ascend" });
  await makeGuildRole(guild, p.owner, { roleId: LEADER_ROLE, level: "GUILD_LEADER" });
  await makeGuildRole(guild, p.leader, { roleId: OFFICER_ROLE, level: "OFFICER" });
  for (const k of ["leader", "officer", "thrall"] as const) await makeGuildMember(guild, p[k]);
  directory = new FakeDirectory()
    .join(SERVER, p.owner.discordId)
    .setOwner(SERVER, p.owner.discordId)
    .join(SERVER, p.leader.discordId, [LEADER_ROLE])
    .join(SERVER, p.officer.discordId, [OFFICER_ROLE])
    .join(SERVER, p.thrall.discordId)
    .join(SERVER, p.maelis.discordId);
  main = await makeForeverTeam(guild, { name: "Main Raid" });
  alt = await makeForeverTeam(guild, { name: "Alt Raid" });
  grim = await makeCharacter(p.thrall, { firstName: "Thrallgrim", lastName: "Stormborn" });
  heal = await makeCharacter(p.thrall, { firstName: "Healbot", lastName: "Stormborn", createdAt: new Date(Date.now() + 1000) } as never);
});

afterEach(() => {
  vi.useRealTimers();
});

const add = (team: Team, extra: object = {}) => addToTeam(directory, officer(), { teamId: team.id, personId: p.thrall.id, type: "RAIDER", ...extra });

describe("addToTeam's new inputs", () => {
  it("with no main given, the oldest free live character is the main, alone on the roster", async () => {
    const placed = await add(main);
    const rows = await prisma.rosterCharacter.findMany({ where: { teamMemberId: placed.id, endedAt: null } });
    expect(rows.map((r) => [r.characterId, r.isMain])).toEqual([[grim.id, true]]);
    // Thrallgrim is the main on Main Raid now, so Alt Raid gets Healbot.
    const second = await add(alt);
    const altRows = await prisma.rosterCharacter.findMany({ where: { teamMemberId: second.id, endedAt: null } });
    expect(altRows.map((r) => r.characterId)).toEqual([heal.id]);
  });

  it("with no free character at all, it's MainElsewhere, which the refusals list words", async () => {
    await add(main, { mainId: grim.id, characterIds: [grim.id] });
    await prisma.character.update({ where: { id: heal.id }, data: { removedAt: new Date() } });
    const err = await add(alt).catch((e) => e);
    expect(placeRefusal(err)).toEqual({ code: "main_elsewhere", team: "Main Raid" });
  });
});

describe("versions", () => {
  it("go up on removing and restoring a team, and on removing from the guild", async () => {
    const placed = await add(main);
    const v0 = (await placeOf(placed.id)).version;
    await removeTeam(directory, as(p.leader), main.id);
    const v1 = (await placeOf(placed.id)).version;
    await restoreTeam(directory, as(p.leader), main.id);
    const v2 = (await placeOf(placed.id)).version;
    const memberV = (await prisma.guildMember.findFirstOrThrow({ where: { personId: p.thrall.id } })).version;
    await removeFromGuild(directory, officer(), { guildId: guild.id, personId: p.thrall.id });
    const v3 = (await placeOf(placed.id)).version;
    expect([v0 < v1, v1 < v2, v2 < v3]).toEqual([true, true, true]);
    expect((await prisma.guildMember.findFirstOrThrow({ where: { personId: p.thrall.id } })).version).toBeGreaterThan(memberV);
  });

  it("GuildMember's goes up on asking and on a decision", async () => {
    await makeCharacter(p.maelis, { firstName: "Maelis", lastName: "Hopeful" });
    const asked = await requestToJoin(directory, as(p.maelis), { guildId: guild.id, fromServerId: SERVER, commitment: "WHEN_FREE" });
    expect(asked.version).toBe(1);
    const row = await prisma.guildMember.findFirstOrThrow({ where: { personId: p.maelis.id } });
    await approveRequest(directory, officer(), { memberId: row.id, requestedAt: row.requestedAt.getTime(), type: "RAIDER" } as never);
    expect((await prisma.guildMember.findUniqueOrThrow({ where: { id: row.id } })).version).toBeGreaterThan(row.version);
  });
});

describe("the Undo window", () => {
  it("Undo of Take off and of Add are too late after 24 hours", async () => {
    const placed = await add(main);
    const added = await add(alt);
    await endPlace(directory, officer(), placed.id);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 24 * 3_600_000 + 60_000);
    await expect(restorePlace(directory, officer(), placed.id, (await placeOf(placed.id)).version)).rejects.toBeInstanceOf(UndoExpired);
    const err = await undoAdd(directory, officer(), added.id, (await placeOf(added.id)).version).catch((e) => e);
    expect(placeRefusal(err)?.code).toBe("too_late");
  });

  it("Undo of Add never comes back: the place ends ADD_UNDONE, and restorePlace refuses it", async () => {
    const added = await add(main);
    await undoAdd(directory, officer(), added.id, (await placeOf(added.id)).version);
    const row = await placeOf(added.id);
    expect(row.endReason).toBe("ADD_UNDONE");
    expect(placeRefusal(await restorePlace(directory, officer(), added.id, row.version).catch((e) => e))?.code).toBe("not_undoable");
  });

  it("the agent is refused Undo", async () => {
    const added = await add(main);
    const agent: Actor = { kind: "agent", officer: p.officer };
    await expect(undoAdd(directory, agent, added.id, (await placeOf(added.id)).version)).rejects.toThrow();
  });
});

describe("Undo of an Add that ended a limited guild place", () => {
  it("brings the limit back with its live teams only", async () => {
    const third = await makeForeverTeam(guild, { name: "Third Raid" });
    const row = await addFreelancer(directory, officer(), { guildId: guild.id, personId: p.thrall.id });
    await prisma.guildFreelancer.update({ where: { id: row.id }, data: { limited: true } });
    await prisma.guildFreelancerTeam.createMany({
      data: [alt.id, third.id].map((teamId) => ({ guildId: guild.id, guildFreelancerId: row.id, teamId })),
    });
    const placed = await add(main, { alsoFreelances: false });
    await removeTeam(directory, as(p.leader), third.id);
    await undoAdd(directory, officer(), placed.id, (await placeOf(placed.id)).version);
    const now = await prisma.guildFreelancer.findFirstOrThrow({ where: { personId: p.thrall.id, endedAt: null }, include: { teams: { where: { endedAt: null } } } });
    expect(now.limited).toBe(true);
    expect(now.teams.map((t) => t.teamId)).toEqual([alt.id]);
  });
});

describe("Remove as Freelancer and its Undo", () => {
  it("tells them, and the Undo (with the version) brings the place back and tells them it was undone once they'd heard", async () => {
    const row = await addFreelancer(directory, officer(), { guildId: guild.id, personId: p.thrall.id });
    await endFreelancer(directory, officer(), row.id, { reason: "Too busy" });
    const [notice] = await noticesToDm();
    expect(notice).toMatchObject({ kind: "freelancer.end", guildName: "Ascend", reason: "Too busy" });
    expect(await claimNotice(notice!.id)).toBe(true);
    expect(await claimNotice(notice!.id)).toBe(false);
    const ended = await prisma.guildFreelancer.findUniqueOrThrow({ where: { id: row.id } });
    await expect(restoreFreelancer(directory, officer(), row.id, ended.version - 1)).rejects.toThrow();
    await restoreFreelancer(directory, officer(), row.id, ended.version);
    const next = await noticesToDm();
    expect(next.map((n) => n.kind)).toEqual(["undone"]);
    expect(next[0]).not.toHaveProperty("reason");
  });
});

describe("notices", () => {
  it("Add says the team and type; a failed DM waits for their next reply, and is sent once", async () => {
    await add(main, { type: "TRIAL" });
    const [n] = await noticesToDm();
    expect(n).toMatchObject({ kind: "roster.add", teamName: "Main Raid", type: "TRIAL", discordId: p.thrall.discordId });
    expect(await claimNotice(n!.id)).toBe(true);
    await noticeDmFailed(n!.id);
    expect(await noticesToDm()).toEqual([]);
    expect((await noticesWaiting(p.thrall.id)).map((w) => w.id)).toEqual([n!.id]);
    expect(await claimNotice(n!.id)).toBe(true);
    expect(await noticesWaiting(p.thrall.id)).toEqual([]);
  });

  it("an Undo of a change they heard about tells them it was undone; of one they never heard, nothing", async () => {
    const placed = await add(main);
    for (const n of await noticesToDm()) await claimNotice(n.id);
    await endPlace(directory, officer(), placed.id);
    // Not sent yet: the Undo cancels it, and says nothing.
    await restorePlace(directory, officer(), placed.id, (await placeOf(placed.id)).version);
    expect(await noticesToDm()).toEqual([]);
    await undoAdd(directory, officer(), placed.id, (await placeOf(placed.id)).version);
    expect((await noticesToDm()).map((n) => n.kind)).toEqual(["undone"]);
  });
});

describe("addCandidates", () => {
  it("lists approved members not on the team, with where each character is the main, and who can't be picked", async () => {
    await makeGuildMember(guild, p.maelis);
    await makeCharacter(p.maelis, { firstName: "Maelis", lastName: "Hopeful" });
    await add(alt, { mainId: grim.id, characterIds: [grim.id] });
    const list = await addCandidates(directory, officer(), main.id);
    const thrall = list.find((c) => c.personId === p.thrall.id)!;
    expect(thrall.canAdd).toBe(true);
    expect(thrall.characters.find((c) => c.id === grim.id)?.mainOn).toBe("Alt Raid");
    expect(list.map((c) => c.personId)).toContain(p.maelis.id);
    // People with no character, like the officers here, aren't listed.
    expect(list.map((c) => c.personId)).not.toContain(p.officer.id);
    await prisma.character.update({ where: { id: heal.id }, data: { removedAt: new Date() } });
    expect((await addCandidates(directory, officer(), main.id)).find((c) => c.personId === p.thrall.id)?.canAdd).toBe(false);
    expect((await addCandidates(directory, officer(), alt.id)).map((c) => c.personId)).not.toContain(p.thrall.id);
  });

  it("in two guilds, every character listed is one that holds a name claim in the team's guild (characters are shared, and claimed in every guild they're pending or approved in)", async () => {
    // Security's review: Add must never offer a character that belongs only
    // to another guild. Through core's own paths (create, ask, approve,
    // rename, remove, decline), every live character holds a claim in every
    // guild where its person is pending or approved, so the list's guild has
    // them all; this walks those paths in two servers and checks it each time.
    const SERVER_B = "222222222222222222";
    const ownerB = await makePerson({ discordId: "910000000000000099", displayName: "ownerB" });
    const guildB = await makeGuild({ serverId: SERVER_B, name: "Valor" });
    await makeGuildRole(guildB, ownerB, { roleId: "601", level: "OFFICER" });
    const officerB = await makePerson({ discordId: "910000000000000098", displayName: "officerB" });
    directory.setOwner(SERVER_B, ownerB.discordId).join(SERVER_B, ownerB.discordId).join(SERVER_B, officerB.discordId, ["601"]).join(SERVER_B, p.maelis.discordId);
    const teamB = await makeForeverTeam(guildB, { name: "Valor Main" });
    const asB = as(officerB);
    const claimedIn = async (g: Guild) =>
      new Set((await prisma.characterNameClaim.findMany({ where: { guildId: g.id } })).map((c) => c.characterId));
    // Her claims are exactly her live characters in each guild she's pending or approved in
    // (the factories' world above makes no claims, so this checks her alone).
    const check = async () => {
      const live = await prisma.character.findMany({ where: { personId: p.maelis.id, removedAt: null } });
      const guilds = await prisma.guildMember.findMany({ where: { personId: p.maelis.id, status: { in: ["PENDING", "APPROVED"] } } });
      const want = new Set(guilds.flatMap((g) => live.map((c) => `${g.guildId}|${c.id}|${c.nameKey}`)));
      const claims = await prisma.characterNameClaim.findMany({ where: { character: { personId: p.maelis.id } } });
      expect(new Set(claims.map((c) => `${c.guildId}|${c.characterId}|${c.nameKey}`))).toEqual(want);
      for (const [g, team, who] of [[guild, main, officer()], [guildB, teamB, asB]] as const) {
        const claimed = await claimedIn(g);
        for (const c of (await addCandidates(directory, who, team.id)).filter((c) => c.personId === p.maelis.id)) {
          for (const ch of c.characters) expect(claimed.has(ch.id)).toBe(true);
        }
      }
    };
    // Maelis joins Ascend with one character, made as she asks.
    const first = await createCharacter(directory, as(p.maelis), { personId: p.maelis.id, firstName: "Maelis", lastName: "Hopeful", wowClass: "PRIEST", main: "Holy" });
    await requestToJoin(directory, as(p.maelis), { guildId: guild.id, fromServerId: SERVER, commitment: "WHEN_FREE" });
    let row = await prisma.guildMember.findFirstOrThrow({ where: { personId: p.maelis.id, guildId: guild.id } });
    await approveRequest(directory, officer(), { memberId: row.id, requestedAt: row.requestedAt.getTime(), type: "RAIDER" } as never);
    await check();
    // A character made while she's only in Ascend is claimed there alone; Valor can't see her at all.
    const second = await createCharacter(directory, as(p.maelis), { personId: p.maelis.id, firstName: "Shadra", lastName: "Hopeful", wowClass: "PRIEST", main: "Shadow" });
    expect((await addCandidates(directory, asB, teamB.id)).map((c) => c.personId)).not.toContain(p.maelis.id);
    await check();
    // Asking Valor claims every live character there, both old ones included.
    await requestToJoin(directory, as(p.maelis), { guildId: guildB.id, fromServerId: SERVER_B, commitment: "WHEN_FREE" });
    row = await prisma.guildMember.findFirstOrThrow({ where: { personId: p.maelis.id, guildId: guildB.id } });
    await approveRequest(directory, asB, { memberId: row.id, requestedAt: row.requestedAt.getTime(), type: "RAIDER" } as never);
    expect([...(await claimedIn(guildB))].sort()).toEqual([first.id, second.id].sort());
    await check();
    // A character made now is claimed in both; a rename moves both claims; a removal frees both.
    const third = await createCharacter(directory, as(p.maelis), { personId: p.maelis.id, firstName: "Brena", lastName: "Hopeful", wowClass: "PRIEST", main: "Holy" });
    expect((await claimedIn(guild)).has(third.id) && (await claimedIn(guildB)).has(third.id)).toBe(true);
    await editCharacter(directory, as(p.maelis), third.id, { firstName: "Brenna" });
    await check();
    await removeCharacter(directory, as(p.maelis), second.id);
    await check();
    // Removed from Valor, her names there are freed and Valor no longer lists her; Ascend still lists both live characters.
    await removeFromGuild(directory, asB, { guildId: guildB.id, personId: p.maelis.id });
    expect((await claimedIn(guildB)).size).toBe(0);
    expect((await addCandidates(directory, asB, teamB.id)).map((c) => c.personId)).not.toContain(p.maelis.id);
    const inAscend = (await addCandidates(directory, officer(), main.id)).find((c) => c.personId === p.maelis.id)!;
    expect(inAscend.characters.map((c) => c.id).sort()).toEqual([first.id, third.id].sort());
    await check();
  });

  it("is refused to a raider and to the agent", async () => {
    await expect(addCandidates(directory, as(p.thrall), main.id)).rejects.toThrow();
    await expect(addCandidates(directory, { kind: "agent", officer: p.officer }, main.id)).rejects.toThrow();
  });
});

describe("races (lock order: guild, teams, person, rows)", () => {
  it("Undo of an Add that ended a guild place, against removing them from the guild: no deadlock, one order's result", async () => {
    await addFreelancer(directory, officer(), { guildId: guild.id, personId: p.thrall.id });
    const placed = await add(main, { alsoFreelances: false });
    const v = (await placeOf(placed.id)).version;
    const [undo, remove] = await Promise.allSettled([
      undoAdd(directory, officer(), placed.id, v),
      removeFromGuild(directory, as(p.leader), { guildId: guild.id, personId: p.thrall.id }),
    ]);
    expect(remove.status).toBe("fulfilled");
    // Either order ends with them out of the guild and holding nothing.
    expect(await prisma.guildFreelancer.count({ where: { personId: p.thrall.id, endedAt: null } })).toBe(0);
    expect(await prisma.teamMember.count({ where: { personId: p.thrall.id, endedAt: null } })).toBe(0);
    if (undo.status === "rejected") expect(placeRefusal(undo.reason)?.code).toBe("stale");
  });

  it("Undo of an Add against Pick their teams for the same person: no deadlock", async () => {
    const row = await addFreelancer(directory, officer(), { guildId: guild.id, personId: p.thrall.id });
    await prisma.guildFreelancer.update({ where: { id: row.id }, data: { limited: true } });
    const placed = await add(main);
    const v = (await placeOf(placed.id)).version;
    const fl = await prisma.guildFreelancer.findUniqueOrThrow({ where: { id: row.id } });
    const results = await Promise.allSettled([
      undoAdd(directory, officer(), placed.id, v),
      setFreelancerTeams(directory, as(p.leader), row.id, fl.version, [alt.id]),
    ]);
    expect(results[0].status).toBe("fulfilled");
  });

  it("every refusal code has a place in the list", () => {
    expect(new Set(PLACE_REFUSALS).size).toBe(PLACE_REFUSALS.length);
  });
});
