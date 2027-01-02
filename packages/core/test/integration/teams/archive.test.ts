// The Archive: removing an approved member archives them (names kept, places
// remembered), and an officer reinstates them with the places they choose.
// /mnt/project-files/rework/archive-reinstate-proposal.md
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { addToTeam, removeFromGuild, removeTeam } from "@ready-check/core/teams.js";
import { archivedMember, listArchived, reinstateMember, reinstateRefusal } from "@ready-check/core/archive.js";
import { approveRequest, declineRequest, requestToJoin, withdrawRequest } from "@ready-check/core/joins.js";
import { setAttendance } from "@ready-check/core/callOuts.js";
import { attendanceCard } from "@ready-check/core/nightMarks.js";
import { countedPlaces } from "@ready-check/core/nightRoster.js";
import { claimNamesInGuild, createCharacter, editCharacter } from "@ready-check/core/characters.js";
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

  it("keeps only the names they had: a character made since claims nothing here, and isn't shown", async () => {
    await archive();
    // Their only characters' names stay theirs; a new one is free for anyone in the guild.
    await createCharacter(directory, as(p.thrall), { personId: p.thrall.id, firstName: "Newname", lastName: "Stormborn", wowClass: "WARRIOR", main: "Arms" });
    expect(await prisma.characterNameClaim.count({ where: { guildId: guild.id, character: { personId: p.thrall.id } } })).toBe(2);
    expect(await prisma.characterNameClaim.count({ where: { guildId: guild.id, nameKey: "newname stormborn" } })).toBe(0);
    // With no roster main to name them by, the page takes their oldest character with a name kept here, never the new one.
    await prisma.rosterCharacter.deleteMany({ where: { personId: p.thrall.id } });
    await prisma.character.updateMany({ where: { personId: p.thrall.id, firstName: "Newname" }, data: { createdAt: new Date("2020-01-01") } });
    const [listed] = await listArchived(directory, as(p.officer), guild.id);
    expect(listed!.characterName).toBe("Thrallgrim Stormborn");
  });

  it("a rename while archived leaves the kept name here, frees the new one, and the Archive shows the kept name", async () => {
    await archive();
    const healbot = await prisma.character.findFirstOrThrow({ where: { personId: p.thrall.id, firstName: "Healbot" } });
    await editCharacter(directory, as(p.thrall), healbot.id, { firstName: "Jaina", lastName: "Proudmoore" });
    expect(await prisma.characterNameClaim.findFirst({ where: { guildId: guild.id, characterId: healbot.id } })).toMatchObject({ nameKey: "healbot stormborn" });
    expect(await prisma.characterNameClaim.count({ where: { guildId: guild.id, nameKey: "jaina proudmoore" } })).toBe(0);
    const [listed] = await listArchived(directory, as(p.officer), guild.id);
    expect(listed!.places.find((x) => x.team.name === "Alt Raid")!.characters).toEqual([expect.objectContaining({ firstName: "Healbot", lastName: "Stormborn" })]);
    // Reinstate claims the name it has now.
    await reinstateMember(directory, as(p.officer), { memberId: listed!.memberId, version: listed!.version, places: [] });
    expect(await prisma.characterNameClaim.findFirst({ where: { guildId: guild.id, characterId: healbot.id } })).toMatchObject({ nameKey: "jaina proudmoore" });
  });

  it("a character made, then a request from the Archive withdrawn, keeps only the names from before", async () => {
    await archive();
    const fresh = await createCharacter(directory, as(p.thrall), { personId: p.thrall.id, firstName: "Newname", lastName: "Stormborn", wowClass: "WARRIOR", main: "Arms" });
    await requestToJoin(directory, as(p.thrall), { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID" });
    expect(await prisma.characterNameClaim.count({ where: { guildId: guild.id, characterId: fresh.id } })).toBe(1);
    await withdrawRequest(directory, as(p.thrall), guild.id);
    expect(await prisma.characterNameClaim.count({ where: { guildId: guild.id, characterId: fresh.id } })).toBe(0);
    expect(await prisma.characterNameClaim.count({ where: { guildId: guild.id, character: { personId: p.thrall.id } } })).toBe(2);
  });

  it("a rename while archived, then a request from the Archive declined, gives back the kept name (QA)", async () => {
    await archive();
    const healbot = await prisma.character.findFirstOrThrow({ where: { personId: p.thrall.id, firstName: "Healbot" } });
    await editCharacter(directory, as(p.thrall), healbot.id, { firstName: "Mendbot", lastName: "Stormborn" });
    await requestToJoin(directory, as(p.thrall), { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID" });
    // While it waits, the name they have now is theirs here.
    expect(await prisma.characterNameClaim.findFirst({ where: { guildId: guild.id, characterId: healbot.id } })).toMatchObject({ nameKey: "mendbot stormborn", keptNameKey: "healbot stormborn" });
    const row = await memberRow();
    await declineRequest(directory, as(p.officer), { memberId: row.id, requestedAt: row.requestedAt, askAgain: "week" });
    expect(await prisma.characterNameClaim.findFirst({ where: { guildId: guild.id, characterId: healbot.id } })).toMatchObject({ nameKey: "healbot stormborn", keptNameKey: null });
    expect(await prisma.characterNameClaim.count({ where: { guildId: guild.id, nameKey: "mendbot stormborn" } })).toBe(0);
    const [listed] = await listArchived(directory, as(p.officer), guild.id);
    expect(listed!.places.find((x) => x.team.name === "Alt Raid")!.characters).toEqual([expect.objectContaining({ firstName: "Healbot", lastName: "Stormborn" })]);
  });

  it("a rename, then a request from the Archive withdrawn after someone took the kept name, keeps neither name", async () => {
    await archive();
    const healbot = await prisma.character.findFirstOrThrow({ where: { personId: p.thrall.id, firstName: "Healbot" } });
    await editCharacter(directory, as(p.thrall), healbot.id, { firstName: "Mendbot", lastName: "Stormborn" });
    await requestToJoin(directory, as(p.thrall), { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID" });
    const jainas = await makeCharacter(p.jaina, { firstName: "Healbot", lastName: "Stormborn" });
    await prisma.$transaction((tx) => claimNamesInGuild(tx, p.jaina.id, guild.id));
    await withdrawRequest(directory, as(p.thrall), guild.id);
    expect(await prisma.characterNameClaim.count({ where: { guildId: guild.id, characterId: healbot.id } })).toBe(0);
    expect(await prisma.characterNameClaim.findFirst({ where: { guildId: guild.id, nameKey: "healbot stormborn" } })).toMatchObject({ characterId: jainas.id });
  });

  it("asking again after the kept name was lost claims nothing they keep once it ends (Security)", async () => {
    await archive();
    const healbot = await prisma.character.findFirstOrThrow({ where: { personId: p.thrall.id, firstName: "Healbot" } });
    await editCharacter(directory, as(p.thrall), healbot.id, { firstName: "Mendbot", lastName: "Stormborn" });
    await requestToJoin(directory, as(p.thrall), { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID" });
    await makeCharacter(p.jaina, { firstName: "Healbot", lastName: "Stormborn" });
    await prisma.$transaction((tx) => claimNamesInGuild(tx, p.jaina.id, guild.id));
    await withdrawRequest(directory, as(p.thrall), guild.id);
    await requestToJoin(directory, as(p.thrall), { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID" });
    expect(await prisma.characterNameClaim.findFirst({ where: { guildId: guild.id, characterId: healbot.id } })).toMatchObject({ nameKey: "mendbot stormborn", keptNameKey: "" });
    await withdrawRequest(directory, as(p.thrall), guild.id);
    expect(await prisma.characterNameClaim.count({ where: { guildId: guild.id, characterId: healbot.id } })).toBe(0);
    expect(await prisma.characterNameClaim.count({ where: { guildId: guild.id, character: { personId: p.thrall.id } } })).toBe(1);
  });

  it("two of their characters that swapped names while the request waited both get theirs back (engineering)", async () => {
    await archive();
    await requestToJoin(directory, as(p.thrall), { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID" });
    const thrallgrim = await prisma.character.findFirstOrThrow({ where: { personId: p.thrall.id, firstName: "Thrallgrim" } });
    const healbot = await prisma.character.findFirstOrThrow({ where: { personId: p.thrall.id, firstName: "Healbot" } });
    await editCharacter(directory, as(p.thrall), thrallgrim.id, { firstName: "Swapping", lastName: "Stormborn" });
    await editCharacter(directory, as(p.thrall), healbot.id, { firstName: "Thrallgrim", lastName: "Stormborn" });
    await editCharacter(directory, as(p.thrall), thrallgrim.id, { firstName: "Healbot", lastName: "Stormborn" });
    await withdrawRequest(directory, as(p.thrall), guild.id);
    expect(await prisma.characterNameClaim.findFirst({ where: { guildId: guild.id, characterId: thrallgrim.id } })).toMatchObject({ nameKey: "thrallgrim stormborn", keptNameKey: null });
    expect(await prisma.characterNameClaim.findFirst({ where: { guildId: guild.id, characterId: healbot.id } })).toMatchObject({ nameKey: "healbot stormborn", keptNameKey: null });
  });

  it("two of their characters that swapped names while archived can still ask to join (QA)", async () => {
    await archive();
    const thrallgrim = await prisma.character.findFirstOrThrow({ where: { personId: p.thrall.id, firstName: "Thrallgrim" } });
    const healbot = await prisma.character.findFirstOrThrow({ where: { personId: p.thrall.id, firstName: "Healbot" } });
    await editCharacter(directory, as(p.thrall), thrallgrim.id, { firstName: "Swapping", lastName: "Stormborn" });
    await editCharacter(directory, as(p.thrall), healbot.id, { firstName: "Thrallgrim", lastName: "Stormborn" });
    await editCharacter(directory, as(p.thrall), thrallgrim.id, { firstName: "Healbot", lastName: "Stormborn" });
    await requestToJoin(directory, as(p.thrall), { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID" });
    expect(await prisma.characterNameClaim.findFirst({ where: { guildId: guild.id, characterId: healbot.id } })).toMatchObject({ nameKey: "thrallgrim stormborn", keptNameKey: "healbot stormborn" });
    await withdrawRequest(directory, as(p.thrall), guild.id);
    expect(await prisma.characterNameClaim.findFirst({ where: { guildId: guild.id, characterId: thrallgrim.id } })).toMatchObject({ nameKey: "thrallgrim stormborn", keptNameKey: null });
    expect(await prisma.characterNameClaim.findFirst({ where: { guildId: guild.id, characterId: healbot.id } })).toMatchObject({ nameKey: "healbot stormborn", keptNameKey: null });
  });

  it("approved from the Archive, a rename's kept name is forgotten", async () => {
    await archive();
    const healbot = await prisma.character.findFirstOrThrow({ where: { personId: p.thrall.id, firstName: "Healbot" } });
    await editCharacter(directory, as(p.thrall), healbot.id, { firstName: "Mendbot", lastName: "Stormborn" });
    await requestToJoin(directory, as(p.thrall), { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID" });
    const row = await memberRow();
    await approveRequest(directory, as(p.officer), { memberId: row.id, requestedAt: row.requestedAt, type: "FREE_LANCER" });
    expect(await prisma.characterNameClaim.findFirst({ where: { guildId: guild.id, characterId: healbot.id } })).toMatchObject({ nameKey: "mendbot stormborn", keptNameKey: null });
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
    // A new place carrying on from the old one, which stays ended where the archive ended it.
    expect(active[0]).toMatchObject({ teamId: main.id, type: "TRIAL", continuesId: mainPlace.teamMemberId });
    expect((await prisma.teamMember.findUniqueOrThrow({ where: { id: mainPlace.teamMemberId } })).endedAt).toEqual(a.archivedAt);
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

  it("counts the nights they were away neither as there nor missed, and keeps the nights before", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-04T15:00:00Z"));
    const weekly = await addWeeklyNight(directory, as(p.officer), { teamId: main.id, weekday: 1, hour: 19, minute: 0 });
    await addWeeklyRaid(directory, as(p.officer), { teamNightId: weekly.id, instance: "ONY", size: 40 });
    const nights = await prisma.raidNight.findMany({ where: { teamId: main.id }, orderBy: { startsAt: "asc" } });
    // Mondays 7 PM in Chicago: Jan 4, 11, 18 and 25.
    const [first, away1, away2, back] = nights;
    await setAttendance(directory, as(p.thrall), { raidNightId: away2!.id, out: true });
    vi.setSystemTime(new Date("2027-01-05T03:00:00Z"));
    await archive();
    vi.setSystemTime(new Date("2027-01-20T12:00:00Z"));
    const a = (await listArchived(directory, as(p.officer), guild.id))[0]!;
    const old = a.places.find((x) => x.team.id === main.id)!.teamMemberId;
    await reinstateMember(directory, as(p.officer), { memberId: a.memberId, version: a.version, places: [{ teamMemberId: old, type: "RAIDER" }] });
    vi.setSystemTime(new Date("2027-01-26T03:00:00Z"));
    const now = await prisma.teamMember.findFirstOrThrow({ where: { teamId: main.id, personId: p.thrall.id, endedAt: null } });
    expect(now.id).not.toBe(old);
    const card = (await attendanceCard(now.id))!;
    // The night before the removal and the one after Reinstate; not the two away.
    expect(card.nights.map((n) => n.id)).toEqual([first!.id, back!.id]);
    expect(card.nights.map((n) => n.state)).toEqual(["THERE", "THERE"]);
    expect(card.since).toMatchObject({ nights: 2, showedUp: 100 });
    // Nobody counted them on the nights away; the nights before still do.
    for (const n of [away1!, away2!]) expect((await countedPlaces(main.id, guild.id, n.startsAt)).some((x) => x.personId === p.thrall.id)).toBe(false);
    expect((await countedPlaces(main.id, guild.id, first!.startsAt)).some((x) => x.personId === p.thrall.id)).toBe(true);
    expect((await countedPlaces(main.id, guild.id, back!.startsAt)).some((x) => x.personId === p.thrall.id)).toBe(true);
    // The old place's own card stops where the archive ended it.
    expect((await attendanceCard(old))!.nights.map((n) => n.id)).toEqual([first!.id]);
  });

  it("keeps a call-out from before the removal on the card after Reinstate", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-04T15:00:00Z"));
    const weekly = await addWeeklyNight(directory, as(p.officer), { teamId: main.id, weekday: 1, hour: 19, minute: 0 });
    await addWeeklyRaid(directory, as(p.officer), { teamNightId: weekly.id, instance: "ONY", size: 40 });
    const [first] = await prisma.raidNight.findMany({ where: { teamId: main.id }, orderBy: { startsAt: "asc" } });
    await setAttendance(directory, as(p.thrall), { raidNightId: first!.id, out: true });
    vi.setSystemTime(new Date("2027-01-05T03:00:00Z"));
    await archive();
    const a = (await listArchived(directory, as(p.officer), guild.id))[0]!;
    await reinstateMember(directory, as(p.officer), { memberId: a.memberId, version: a.version, places: a.places.map((x) => ({ teamMemberId: x.teamMemberId, type: x.type })) });
    const now = await prisma.teamMember.findFirstOrThrow({ where: { teamId: main.id, personId: p.thrall.id, endedAt: null } });
    expect((await attendanceCard(now.id))!.nights).toEqual([expect.objectContaining({ id: first!.id, state: "CALLED_OUT" })]);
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

  it("lets an archived person ask to join again instead; while it waits they're not in the Archive", async () => {
    await archive();
    await requestToJoin(directory, as(p.thrall), { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID" });
    expect((await memberRow()).status).toBe("PENDING");
    expect(await listArchived(directory, as(p.officer), guild.id)).toEqual([]);
  });

  describe("a request from the Archive that ends without an approval leaves them in it, names kept", () => {
    const ask = async () => {
      await archive();
      await requestToJoin(directory, as(p.thrall), { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID" });
      return memberRow();
    };
    const stillArchived = async (status: string) => {
      const row = await memberRow();
      expect(row.status).toBe(status);
      expect(row.archivedAt).not.toBeNull();
      expect(await prisma.characterNameClaim.count({ where: { guildId: guild.id, character: { personId: p.thrall.id } } })).toBe(2);
      const [listed] = await listArchived(directory, as(p.officer), guild.id);
      expect(listed).toMatchObject({ memberId: row.id, archivedBy: { displayName: "officer" }, reason: "Took a break" });
      expect(listed!.places.map((x) => x.team.name)).toEqual(["Alt Raid", "Main Raid"]);
      // And Reinstate still works from there.
      await reinstateMember(directory, as(p.officer), { memberId: listed!.memberId, version: listed!.version, places: listed!.places.map((x) => ({ teamMemberId: x.teamMemberId, type: x.type })) });
      const back = await memberRow();
      expect(back).toMatchObject({ status: "APPROVED", archivedAt: null, archivedById: null, mayAskAgainAt: null });
      expect(await prisma.teamMember.count({ where: { personId: p.thrall.id, endedAt: null } })).toBe(2);
    };

    it("withdrawn", async () => {
      await ask();
      await withdrawRequest(directory, as(p.thrall), guild.id);
      await stillArchived("WITHDRAWN");
    });

    it("declined", async () => {
      const row = await ask();
      await prisma.guildMember.update({ where: { id: row.id }, data: { requestChannelId: "222222222222222222", requestMessageId: "333333333333333333" } });
      await declineRequest(directory, as(p.officer), { memberId: row.id, requestedAt: row.requestedAt, askAgain: "week" });
      await stillArchived("DECLINED");
      // The decline they may not have heard isn't told as an approval, and its post is left as it was.
      expect(await memberRow()).toMatchObject({ outcomeUnseen: false, requestChannelId: null, requestMessageId: null });
    });

    it("removed while it waited", async () => {
      await ask();
      await removeFromGuild(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
      await stillArchived("LEFT");
    });

    it("approved, they're out of the Archive for good", async () => {
      const row = await ask();
      await approveRequest(directory, as(p.officer), { memberId: row.id, requestedAt: row.requestedAt, type: "FREE_LANCER" });
      expect(await memberRow()).toMatchObject({ status: "APPROVED", archivedAt: null });
      expect(await listArchived(directory, as(p.officer), guild.id)).toEqual([]);
    });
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
