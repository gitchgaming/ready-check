// The Archive: removing an approved member archives them (names kept, places
// remembered), and an officer reinstates them with the places they choose.
// /mnt/project-files/rework/archive-reinstate-proposal.md
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { addToTeam, removeFromGuild, removeTeam } from "@ready-check/core/teams.js";
import { archivedMember, listArchived, reinstateMember, reinstateRefusal } from "@ready-check/core/archive.js";
import { requestToJoin } from "@ready-check/core/joins.js";
import { claimNamesInGuild } from "@ready-check/core/characters.js";
import { schedulePostState } from "@ready-check/core/schedulePost.js";
import { addWeeklyNight, addWeeklyRaid } from "@ready-check/core/raidNights.js";
import type { Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

const SERVER = "111111111111111111";
const LEADER_ROLE = "501";
const OFFICER_ROLE = "502";
let directory: FakeDirectory;
let guild: Guild;
let main: Team;
let alt: Team;
let p: Record<"owner" | "officer" | "thrall" | "jaina", Person>;
const as = (person: Person): Actor => ({ kind: "person", person });
const code = async (run: Promise<unknown>) => {
  try {
    await run;
    return "passed";
  } catch (err) {
    return reinstateRefusal(err)?.code ?? String(err);
  }
};
const memberRow = () => prisma.guildMember.findUniqueOrThrow({ where: { guildId_personId: { guildId: guild.id, personId: p.thrall.id } } });

beforeEach(async () => {
  await resetForever();
  p = {} as typeof p;
  for (const [i, k] of (["owner", "officer", "thrall", "jaina"] as const).entries()) p[k] = await makePerson({ discordId: `9300000000000000${10 + i}`, displayName: k });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago" });
  await makeGuildRole(guild, p.owner, { roleId: LEADER_ROLE, level: "GUILD_LEADER" });
  await makeGuildRole(guild, p.owner, { roleId: OFFICER_ROLE, level: "OFFICER" });
  for (const k of ["officer", "thrall", "jaina"] as const) await makeGuildMember(guild, p[k], { decidedType: "RAIDER", decidedAt: new Date() });
  directory = new FakeDirectory()
    .join(SERVER, p.owner.discordId)
    .setOwner(SERVER, p.owner.discordId)
    .join(SERVER, p.officer.discordId, [OFFICER_ROLE])
    .join(SERVER, p.thrall.discordId)
    .join(SERVER, p.jaina.discordId);
  main = await makeForeverTeam(guild, { name: "Main Raid" });
  alt = await makeForeverTeam(guild, { name: "Alt Raid" });
  await makeCharacter(p.thrall, { firstName: "Thrallgrim", lastName: "Stormborn" });
  await makeCharacter(p.thrall, { firstName: "Healbot", lastName: "Stormborn" });
  await prisma.$transaction((tx) => claimNamesInGuild(tx, p.thrall.id, guild.id));
  await addToTeam(directory, as(p.officer), { teamId: main.id, personId: p.thrall.id, type: "RAIDER" });
  await addToTeam(directory, as(p.officer), { teamId: alt.id, personId: p.thrall.id, type: "TRIAL" });
});
afterEach(() => vi.useRealTimers());

const archive = () => removeFromGuild(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id, reason: "Took a break" });

describe("removing an approved member archives them", () => {
  it("ends their places but keeps their names, and lists them in the Archive with where they were", async () => {
    await archive();
    const row = await memberRow();
    expect(row.status).toBe("ARCHIVED");
    expect(await prisma.teamMember.count({ where: { personId: p.thrall.id, endedAt: null } })).toBe(0);
    expect(await prisma.characterNameClaim.count({ where: { guildId: guild.id, character: { personId: p.thrall.id } } })).toBe(2);
    const [listed] = await listArchived(directory, as(p.officer), guild.id);
    expect(listed).toMatchObject({
      memberId: row.id,
      archivedBy: { displayName: "officer" },
      reason: "Took a break",
      places: [
        { team: { name: "Alt Raid" }, type: "TRIAL", teamRemoved: false, characters: [{ firstName: "Healbot", isMain: true }] },
        { team: { name: "Main Raid" }, type: "RAIDER", teamRemoved: false },
      ],
    });
    expect(listed!.block).toBeUndefined();
  });

  it("keeps a waiting request's old way: it ends, names freed, and they ask again", async () => {
    await makeCharacter(p.jaina, { firstName: "Jainara", lastName: "Proudmore" });
    await prisma.guildMember.update({ where: { guildId_personId: { guildId: guild.id, personId: p.jaina.id } }, data: { status: "PENDING", decidedType: null } });
    await removeFromGuild(directory, as(p.officer), { guildId: guild.id, personId: p.jaina.id });
    expect((await prisma.guildMember.findUniqueOrThrow({ where: { guildId_personId: { guildId: guild.id, personId: p.jaina.id } } })).status).toBe("LEFT");
    expect(await listArchived(directory, as(p.officer), guild.id)).toEqual([]);
  });

  it("keeps their name from anyone else while archived", async () => {
    await archive();
    await makeCharacter(p.jaina, { firstName: "Jainara", lastName: "Proudmore" });
    const taken = await prisma.characterNameClaim.findFirst({ where: { guildId: guild.id, nameKey: "thrallgrim stormborn" } });
    expect(taken).not.toBeNull();
  });
});

describe("reinstating", () => {
  it("brings back the places chosen, as the type chosen, and tells them", async () => {
    await archive();
    const a = await archivedMember(directory, as(p.officer), (await memberRow()).id);
    const mainPlace = a.places.find((x) => x.team.name === "Main Raid")!;
    const altPlace = a.places.find((x) => x.team.name === "Alt Raid")!;
    expect(await reinstateMember(directory, as(p.officer), { memberId: a.memberId, version: a.version, places: [{ teamMemberId: mainPlace.teamMemberId, type: "TRIAL" }] })).toEqual({ places: 1 });
    const row = await memberRow();
    expect(row.status).toBe("APPROVED");
    expect(row.leftAt).toBeNull();
    const active = await prisma.teamMember.findMany({ where: { personId: p.thrall.id, endedAt: null }, include: { characters: { where: { endedAt: null } } } });
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ id: mainPlace.teamMemberId, type: "TRIAL" });
    expect(active[0]!.reviewBy).not.toBeNull();
    expect(active[0]!.characters).toHaveLength(1);
    expect(active[0]!.characters[0]!.isMain).toBe(true);
    expect((await prisma.teamMember.findUniqueOrThrow({ where: { id: altPlace.teamMemberId } })).endedAt).not.toBeNull();
    expect(await prisma.personNotice.count({ where: { personId: p.thrall.id, kind: "member.reinstate" } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "member.reinstate", subjectIds: { has: p.thrall.id } } })).toBe(1);
    expect(await listArchived(directory, as(p.officer), guild.id)).toEqual([]);
  });

  it("with no place chosen, they're back as a Freelancer on no team", async () => {
    await archive();
    const a = (await listArchived(directory, as(p.officer), guild.id))[0]!;
    await reinstateMember(directory, as(p.officer), { memberId: a.memberId, version: a.version, places: [] });
    expect((await memberRow()).status).toBe("APPROVED");
    expect(await prisma.teamMember.count({ where: { personId: p.thrall.id, endedAt: null } })).toBe(0);
  });

  it("they count on coming nights again only once reinstated", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-04T15:00:00Z"));
    const weekly = await addWeeklyNight(directory, as(p.officer), { teamId: main.id, weekday: 1, hour: 19, minute: 0 });
    await addWeeklyRaid(directory, as(p.officer), { teamNightId: weekly.id, instance: "ONY", size: 40 });
    await archive();
    expect((await schedulePostState(main.id))!.raiders).toBe(0);
    const a = (await listArchived(directory, as(p.officer), guild.id))[0]!;
    await reinstateMember(directory, as(p.officer), { memberId: a.memberId, version: a.version, places: a.places.map((x) => ({ teamMemberId: x.teamMemberId, type: x.type })) });
    expect((await schedulePostState(main.id))!.raiders).toBe(1);
  });

  it("refuses a stale version, themselves, someone not archived, and a place that isn't theirs", async () => {
    await archive();
    const a = (await listArchived(directory, as(p.officer), guild.id))[0]!;
    expect(await code(reinstateMember(directory, as(p.officer), { memberId: a.memberId, version: a.version + 1, places: [] }))).toBe("stale");
    expect(await code(reinstateMember(directory, as(p.thrall), { memberId: a.memberId, version: a.version, places: [] }))).not.toBe("passed");
    const jaina = await prisma.guildMember.findUniqueOrThrow({ where: { guildId_personId: { guildId: guild.id, personId: p.jaina.id } } });
    expect(await code(reinstateMember(directory, as(p.officer), { memberId: jaina.id, version: jaina.version, places: [] }))).toBe("not_archived");
    await makeCharacter(p.jaina, { firstName: "Jainara", lastName: "Proudmore" });
    const stranger = await addToTeam(directory, as(p.officer), { teamId: main.id, personId: p.jaina.id, type: "RAIDER" });
    expect(await code(reinstateMember(directory, as(p.officer), { memberId: a.memberId, version: a.version, places: [{ teamMemberId: stranger.id, type: "RAIDER" }] }))).toBe("bad_place");
    expect(await code(reinstateMember(directory, as(p.officer), { memberId: a.memberId, version: a.version, places: [{ teamMemberId: a.places[0]!.teamMemberId, type: "FREE_LANCER" }] }))).toBe("bad_place");
    expect((await memberRow()).status).toBe("ARCHIVED");
  });

  it("shows a removed team's place as gone and refuses it, but brings the rest back", async () => {
    await archive();
    await removeTeam(directory, as(p.officer), alt.id);
    const a = (await listArchived(directory, as(p.officer), guild.id))[0]!;
    const gone = a.places.find((x) => x.team.name === "Alt Raid")!;
    expect(gone.teamRemoved).toBe(true);
    expect(await code(reinstateMember(directory, as(p.officer), { memberId: a.memberId, version: a.version, places: [{ teamMemberId: gone.teamMemberId, type: "TRIAL" }] }))).toBe("team_removed");
    const kept = a.places.find((x) => x.team.name === "Main Raid")!;
    await reinstateMember(directory, as(p.officer), { memberId: a.memberId, version: a.version, places: [{ teamMemberId: kept.teamMemberId, type: "RAIDER" }] });
    expect(await prisma.teamMember.count({ where: { personId: p.thrall.id, endedAt: null } })).toBe(1);
  });

  it("names a character whose name someone took while it was free (removed before the Archive)", async () => {
    await archive();
    // As for someone removed before archiving existed: their claim was freed, and Jaina took the name.
    await prisma.characterNameClaim.deleteMany({ where: { guildId: guild.id, character: { personId: p.thrall.id } } });
    const copy = await makeCharacter(p.jaina, { firstName: "Thrallgrim", lastName: "Stormborn" });
    await prisma.characterNameClaim.create({ data: { guildId: guild.id, characterId: copy.id, nameKey: copy.nameKey } });
    const a = (await listArchived(directory, as(p.officer), guild.id))[0]!;
    expect(a.block).toEqual({ code: "name_taken", detail: "Thrallgrim Stormborn" });
    expect(await code(reinstateMember(directory, as(p.officer), { memberId: a.memberId, version: a.version, places: [] }))).toBe("name_taken");
    expect((await memberRow()).status).toBe("ARCHIVED");
  });

  it("lets an archived person ask to join again instead, which takes them out of the Archive", async () => {
    await archive();
    await requestToJoin(directory, as(p.thrall), { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID" });
    expect((await memberRow()).status).toBe("PENDING");
    expect(await listArchived(directory, as(p.officer), guild.id)).toEqual([]);
  });

  it("refuses someone who left the Discord server, and offers it nowhere", async () => {
    await archive();
    directory.leave(SERVER, p.thrall.discordId);
    const a = (await listArchived(directory, as(p.officer), guild.id))[0]!;
    expect(a.block).toEqual({ code: "not_in_server" });
    expect(await code(reinstateMember(directory, as(p.officer), { memberId: a.memberId, version: a.version, places: [] }))).toBe("not_in_server");
  });

  it("refuses a place with no character free to be its main, rather than skipping it", async () => {
    await archive();
    // Their Alt Raid main is gone since, and their one other character is Main Raid's main.
    await prisma.character.updateMany({ where: { personId: p.thrall.id, firstName: "Healbot" }, data: { removedAt: new Date() } });
    const a = (await listArchived(directory, as(p.officer), guild.id))[0]!;
    const all = a.places.map((x) => ({ teamMemberId: x.teamMemberId, type: x.type }));
    expect(await reinstateMember(directory, as(p.officer), { memberId: a.memberId, version: a.version, places: all }).catch((e) => reinstateRefusal(e))).toEqual({ code: "no_free_main", detail: "Alt Raid" });
    expect((await memberRow()).status).toBe("ARCHIVED");
  });

  it("is refused to a raider and to the agent", async () => {
    await archive();
    const a = (await listArchived(directory, as(p.officer), guild.id))[0]!;
    expect(await code(listArchived(directory, as(p.jaina), guild.id))).not.toBe("passed");
    expect(await code(reinstateMember(directory, { kind: "agent", officer: p.officer } as Actor, { memberId: a.memberId, version: a.version, places: [] }))).not.toBe("passed");
    expect((await memberRow()).status).toBe("ARCHIVED");
  });
});
