// Feature 4, slices 2 and 3 (site first): Change between Raider and Trial
// with its Undo, and Remove from the guild with its preview, its version
// and fingerprint checks, its notice, and coming nights' counts dropping
// straight away.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { addFreelancer } from "@ready-check/core/freelancers.js";
import { addToTeam, changeType, removalPreview, removeFromGuild } from "@ready-check/core/teams.js";
import { placeRefusal, undoChangeType, undoCheck } from "@ready-check/core/places.js";
import { addWeeklyNight, addWeeklyRaid } from "@ready-check/core/raidNights.js";
import { nightRoster } from "@ready-check/core/nightRoster.js";
import { outcomeDelivered, recordRequestPost } from "@ready-check/core/joins.js";
import type { Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";
import { schedulePostState } from "@ready-check/core/schedulePost.js";

const SERVER = "111111111111111111";
const LEADER_ROLE = "501";
const OFFICER_ROLE = "502";
let directory: FakeDirectory;
let guild: Guild;
let main: Team;
let alt: Team;
let p: Record<"owner" | "leader" | "officer" | "officer2" | "thrall", Person>;
const as = (person: Person): Actor => ({ kind: "person", person });
const code = async (run: Promise<unknown>) => {
  try {
    await run;
    return "passed";
  } catch (err) {
    return placeRefusal(err)?.code ?? String(err);
  }
};

beforeEach(async () => {
  await resetForever();
  p = {} as typeof p;
  for (const [i, k] of (["owner", "leader", "officer", "officer2", "thrall"] as const).entries()) p[k] = await makePerson({ discordId: `9200000000000000${10 + i}`, displayName: k });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend", timezone: "America/Chicago" });
  await makeGuildRole(guild, p.owner, { roleId: LEADER_ROLE, level: "GUILD_LEADER" });
  await makeGuildRole(guild, p.leader, { roleId: OFFICER_ROLE, level: "OFFICER" });
  for (const k of ["leader", "officer", "officer2", "thrall"] as const) await makeGuildMember(guild, p[k]);
  directory = new FakeDirectory()
    .join(SERVER, p.owner.discordId)
    .setOwner(SERVER, p.owner.discordId)
    .join(SERVER, p.leader.discordId, [LEADER_ROLE])
    .join(SERVER, p.officer.discordId, [OFFICER_ROLE])
    .join(SERVER, p.officer2.discordId, [OFFICER_ROLE])
    .join(SERVER, p.thrall.discordId);
  main = await makeForeverTeam(guild, { name: "Main Raid" });
  alt = await makeForeverTeam(guild, { name: "Alt Raid" });
  await makeCharacter(p.thrall, { firstName: "Thrallgrim", lastName: "Stormborn" });
  await makeCharacter(p.thrall, { firstName: "Healbot", lastName: "Stormborn" });
});
afterEach(() => vi.useRealTimers());

const place = (team: Team, type: "RAIDER" | "TRIAL" = "RAIDER") => addToTeam(directory, as(p.officer), { teamId: team.id, personId: p.thrall.id, type });

describe("Change type and its Undo", () => {
  it("changes a Raider to a Trial with the version the menu showed, tells them, and Undo puts it back", async () => {
    const before = await place(main);
    const changed = await changeType(directory, as(p.officer), before.id, "TRIAL", { version: before.version });
    expect(changed.type).toBe("TRIAL");
    expect(changed.reviewBy).not.toBeNull();
    expect(changed.version).toBe(before.version + 1);
    expect(await prisma.personNotice.count({ where: { personId: p.thrall.id, kind: "roster.type" } })).toBe(1);
    expect(await undoCheck(directory, as(p.officer), { kind: "type", teamMemberId: changed.id, version: changed.version })).toBe(true);
    const undone = await undoChangeType(directory, as(p.officer), changed.id, changed.version);
    expect([undone.type, undone.reviewBy]).toEqual(["RAIDER", null]);
    expect(await code(undoChangeType(directory, as(p.officer), changed.id, changed.version))).toBe("stale");
  });

  it("puts a Trial's old review date back", async () => {
    const reviewBy = new Date(Date.now() + 10 * 86_400_000);
    const trial = await place(main, "TRIAL");
    await prisma.teamMember.update({ where: { id: trial.id }, data: { reviewBy } });
    const raider = await changeType(directory, as(p.officer), trial.id, "RAIDER");
    const back = await undoChangeType(directory, as(p.officer), trial.id, raider.version);
    expect(back.reviewBy?.getTime()).toBe(reviewBy.getTime());
  });

  it("refuses a stale version, an Undo after 24 hours, and a raider", async () => {
    const before = await place(main);
    expect(await code(changeType(directory, as(p.officer), before.id, "TRIAL", { version: before.version + 5 }))).toBe("stale");
    const changed = await changeType(directory, as(p.officer), before.id, "TRIAL");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.now() + 25 * 3_600_000));
    expect(await code(undoChangeType(directory, as(p.officer), changed.id, changed.version))).toBe("too_late");
    vi.useRealTimers();
    expect(await code(changeType(directory, as(p.thrall), before.id, "TRIAL"))).toMatch(/AccessDenied|denied/i);
  });
});

describe("Remove from the guild", () => {
  it("previews what it ends, and refuses in the same words as removing", async () => {
    await place(main);
    await place(alt, "TRIAL");
    const preview = await removalPreview(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    expect(preview).toMatchObject({ ok: true, teams: ["Alt Raid", "Main Raid"], freelancer: false, pending: false });
    expect(await removalPreview(directory, as(p.officer), { guildId: guild.id, personId: p.officer.id })).toEqual({ ok: false, refusal: "self" });
    expect(await removalPreview(directory, as(p.officer), { guildId: guild.id, personId: p.officer2.id })).toEqual({ ok: false, refusal: "holds-role" });
    await makeGuildMember(guild, p.owner);
    expect(await removalPreview(directory, as(p.officer), { guildId: guild.id, personId: p.owner.id })).toEqual({ ok: false, refusal: "owner" });
    expect(await code(removeFromGuild(directory, as(p.officer), { guildId: guild.id, personId: p.officer2.id }))).toBe("remove_holds_role");
  });

  it("does nothing when what it ends changed since the preview, then works with the new one", async () => {
    await place(main);
    const first = await removalPreview(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    if (!first.ok) throw new Error("expected ok");
    await addFreelancer(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    expect(await code(removeFromGuild(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id, version: first.version, fingerprint: first.fingerprint }))).toBe("removal_changed");
    expect(await prisma.teamMember.count({ where: { personId: p.thrall.id, endedAt: null } })).toBe(1);
    const second = await removalPreview(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    if (!second.ok) throw new Error("expected ok");
    expect(second.freelancer).toBe(true);
    expect(await code(removeFromGuild(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id, version: second.version + 1, fingerprint: second.fingerprint }))).toBe("stale");
    await removeFromGuild(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id, version: second.version, fingerprint: second.fingerprint, reason: "Moved on" });
    expect(await prisma.teamMember.count({ where: { personId: p.thrall.id, endedAt: null } })).toBe(0);
    expect(await prisma.guildFreelancer.count({ where: { personId: p.thrall.id, endedAt: null } })).toBe(0);
    expect(await prisma.personNotice.count({ where: { personId: p.thrall.id, kind: "member.remove" } })).toBe(1);
  });

  it("drops them out of coming nights' counts and rosters straight away", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-04T15:00:00Z"));
    await place(main);
    const weekly = await addWeeklyNight(directory, as(p.officer), { teamId: main.id, weekday: 1, hour: 19, minute: 0 });
    await addWeeklyRaid(directory, as(p.officer), { teamNightId: weekly.id, instance: "ONY", size: 40 });
    const state = (await schedulePostState(main.id))!;
    expect(state.raiders).toBe(1);
    await removeFromGuild(directory, as(p.officer), { guildId: guild.id, personId: p.thrall.id });
    expect((await schedulePostState(main.id))!.raiders).toBe(0);
    expect((await nightRoster(directory, as(p.officer), { raidNightId: state.next!.id })).in).toEqual([]);
  });
});

describe("every GuildMember write bumps its version", () => {
  it("bumps on the post's bookkeeping and a delivered outcome", async () => {
    const row = await prisma.guildMember.update({ where: { guildId_personId: { guildId: guild.id, personId: p.thrall.id } }, data: { requestedAt: new Date(), decidedAt: new Date(), outcomeUnseen: true } });
    await recordRequestPost(row.id, row.requestedAt!, "1", "2");
    await outcomeDelivered(row.id, row.decidedAt!);
    expect((await prisma.guildMember.findUniqueOrThrow({ where: { id: row.id } })).version).toBe(row.version + 2);
  });
});
