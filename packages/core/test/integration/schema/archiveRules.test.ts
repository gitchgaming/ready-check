// The Archive's rules (20270115000200_archive_history): guild_member_archived
// and team_member_continues.
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makePerson, makeTeamMember, resetForever } from "../../../../../test/forever.js";
import { CHECK, expectRefused } from "./rules.js";

beforeEach(resetForever);

describe("Rule guild_member_archived", () => {
  it("needs a time on an archived row, a time with who, and never marks someone approved", async () => {
    const guild = await makeGuild();
    const officer = await makePerson();
    const m = await makeGuildMember(guild, await makePerson(), { status: "LEFT" });
    await expectRefused(prisma.guildMember.update({ where: { id: m.id }, data: { status: "ARCHIVED" } }), CHECK);
    await expectRefused(prisma.guildMember.update({ where: { id: m.id }, data: { archivedById: officer.id } }), CHECK);
    await prisma.guildMember.update({ where: { id: m.id }, data: { status: "ARCHIVED", archivedAt: new Date(), archivedById: officer.id } });
    for (const status of ["PENDING", "WITHDRAWN", "DECLINED", "LEFT"] as const) await prisma.guildMember.update({ where: { id: m.id }, data: { status } });
    await expectRefused(prisma.guildMember.update({ where: { id: m.id }, data: { status: "APPROVED" } }), CHECK);
    expect((await prisma.guildMember.update({ where: { id: m.id }, data: { status: "APPROVED", archivedAt: null, archivedById: null } })).status).toBe("APPROVED");
  });
});

describe("Rule team_member_continues", () => {
  it("carries on only from an ended place of the same person on the same team", async () => {
    const guild = await makeGuild();
    const [team, other] = [await makeForeverTeam(guild, { name: "One" }), await makeForeverTeam(guild, { name: "Two" })];
    const [thrall, jaina] = [await makePerson(), await makePerson()];
    const old = await makeTeamMember(team, thrall, thrall, { addedAt: new Date("2027-01-01"), endedAt: new Date("2027-01-02") });
    const open = await makeTeamMember(other, thrall);
    const elsewhere = await makeTeamMember(other, jaina, jaina, { endedAt: new Date("2027-01-02") });
    await expectRefused(makeTeamMember(team, jaina, jaina, { continuesId: old.id }), CHECK);
    await expectRefused(makeTeamMember(team, thrall, thrall, { continuesId: elsewhere.id }), CHECK);
    await expectRefused(makeTeamMember(team, thrall, thrall, { continuesId: open.id }), CHECK);
    await expectRefused(makeTeamMember(team, thrall, thrall, { continuesId: old.id, addedAt: new Date("2027-01-01T12:00:00Z") }), CHECK);
    expect((await makeTeamMember(team, thrall, thrall, { continuesId: old.id, addedAt: new Date("2027-01-03") })).continuesId).toBe(old.id);
  });
});
