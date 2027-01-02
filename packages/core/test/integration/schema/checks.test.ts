import { beforeEach, describe, expect, it } from "vitest";
import { CHECK, expectRefused, makeGuild, makePerson, makeTeam, prisma, resetC1 } from "./rules.js";

// The hand-written CHECK constraints (the "Rule" comments in schema.prisma).

beforeEach(resetC1);

const DAY = 24 * 3600 * 1000;

describe("Rule session_lifetime", () => {
  it("allows a session that ends 90 days after sign-in, and refuses one past it", async () => {
    const { id: personId } = await makePerson();
    const createdAt = new Date("2026-12-01T00:00:00Z");
    await prisma.session.create({
      data: { personId, tokenHash: "a", createdAt, expiresAt: new Date(createdAt.getTime() + 90 * DAY) },
    });
    await expectRefused(
      prisma.session.create({
        data: { personId, tokenHash: "b", createdAt, expiresAt: new Date(createdAt.getTime() + 90 * DAY + 1000) },
      }),
      CHECK,
    );
  });
});

describe("Rule guild_weekly_reset", () => {
  it("allows a real weekday and time, and refuses others", async () => {
    const guild = await makeGuild();
    expect(guild).toMatchObject({ resetWeekday: 2, resetHour: 15, resetMinute: 0, resetTimezone: "UTC" });
    for (const bad of [{ resetWeekday: 0 }, { resetWeekday: 8 }, { resetHour: 24 }, { resetMinute: 60 }]) {
      await expectRefused(prisma.guild.update({ where: { id: guild.id }, data: bad }), CHECK);
    }
    await prisma.guild.update({ where: { id: guild.id }, data: { resetWeekday: 7, resetHour: 23, resetMinute: 59 } });
  });
});

describe("Rule guild_setup_step", () => {
  it("allows the wizard's steps before Done, or none, and refuses anything else", async () => {
    const guild = await makeGuild();
    for (const step of ["guild", "roles", "team", "joins", "posts", "nights", "raids", null]) await prisma.guild.update({ where: { id: guild.id }, data: { setupStep: step } });
    for (const bad of ["done", "Roles", ""]) await expectRefused(prisma.guild.update({ where: { id: guild.id }, data: { setupStep: bad } }), CHECK);
  });
});

describe("Rule team_member_name", () => {
  it("allows a name of 32 characters, and refuses 33", async () => {
    const team = await makeTeam((await makeGuild()).id);
    const { id: personId } = await makePerson();
    const data = { teamId: team.id, personId, addedById: personId, type: "RAIDER" as const };
    const row = await prisma.teamMember.create({ data: { ...data, nameOnTeam: "x".repeat(32) } });
    await expectRefused(
      prisma.teamMember.update({ where: { id: row.id }, data: { nameOnTeam: "x".repeat(33) } }),
      CHECK,
    );
  });
});

describe("Rule audit_actor", () => {
  it("names a person for PERSON and AGENT entries, and none for SYSTEM ones", async () => {
    const { id } = await makePerson();
    await prisma.auditLog.create({ data: { actor: "PERSON", actorPersonId: id, action: "test" } });
    await prisma.auditLog.create({ data: { actor: "AGENT", actorPersonId: id, action: "test" } });
    await prisma.auditLog.create({ data: { actor: "SYSTEM", action: "test" } });
    await expectRefused(prisma.auditLog.create({ data: { actor: "PERSON", action: "test" } }), CHECK);
    await expectRefused(prisma.auditLog.create({ data: { actor: "AGENT", action: "test" } }), CHECK);
    await expectRefused(
      prisma.auditLog.create({ data: { actor: "SYSTEM", actorPersonId: id, action: "test" } }),
      CHECK,
    );
  });
});
