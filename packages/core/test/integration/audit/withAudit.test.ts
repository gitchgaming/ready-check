import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { withAudit } from "@ready-check/core/audit.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { makeGuild, makeForeverTeam, makePerson, resetForever } from "../../../../../test/forever.js";

// C3 task 7: a change and its audit row land together or not at all.

beforeEach(resetForever);

const everything = async () => ({
  logs: await prisma.auditLog.findMany({ include: { texts: true } }),
  texts: await prisma.auditText.count(),
  people: await prisma.person.count(),
});

describe("withAudit", () => {
  it("writes the change and one audit row with everything it was given", async () => {
    const guild = await makeGuild();
    const team = await makeForeverTeam(guild);
    const officer = await makePerson({ discordId: "officer-1" });
    const subject = await makePerson({ discordId: "subject-1" });
    const actor: Actor = { kind: "person", person: officer };

    const result = await withAudit(
      actor,
      {
        action: "test.rename",
        guildId: guild.id,
        teamId: team.id,
        subjectIds: [subject.id],
        targetIds: [subject.id],
        change: { before: { displayName: "A" }, after: { displayName: "B" } },
        reasonCode: "test.reason",
        hiddenFields: ["after.displayName"],
        texts: [
          { kind: "reason", text: "Asked in Discord." },
          { kind: "note", text: "Officers only.", hidden: true },
        ],
      },
      (tx) => tx.person.update({ where: { id: subject.id }, data: { displayName: "B" } }),
    );

    expect(result.displayName).toBe("B");
    const [log, ...others] = await prisma.auditLog.findMany({ include: { texts: { orderBy: { kind: "asc" } } } });
    expect(others).toEqual([]);
    expect(log).toMatchObject({
      action: "test.rename",
      guildId: guild.id,
      teamId: team.id,
      actor: "PERSON",
      actorPersonId: officer.id,
      subjectIds: [subject.id],
      targetIds: [subject.id],
      change: { before: { displayName: "A" }, after: { displayName: "B" } },
      reasonCode: "test.reason",
      hiddenFields: ["after.displayName"],
    });
    expect(log.texts.map(({ kind, text, hidden }) => ({ kind, text, hidden }))).toEqual([
      { kind: "note", text: "Officers only.", hidden: true },
      { kind: "reason", text: "Asked in Discord.", hidden: false },
    ]);
  });

  it("keeps free text out of the audit row itself", async () => {
    const person = await makePerson();
    await withAudit(
      { kind: "person", person },
      { action: "test.note", texts: [{ kind: "reason", text: "A sentence with Thrallgrim's name in it." }] },
      async () => undefined,
    );
    const [log] = await prisma.auditLog.findMany();
    expect(JSON.stringify(log)).not.toContain("Thrallgrim");
  });

  it("records an agent acting for an officer, and the system", async () => {
    const officer = await makePerson();
    await withAudit({ kind: "agent", officer }, { action: "test.agent" }, async () => undefined);
    await withAudit({ kind: "system", job: "raid.sync" }, { action: "test.system" }, async () => undefined);
    const logs = await prisma.auditLog.findMany({ orderBy: { action: "asc" } });
    expect(logs.map(({ action, actor, actorPersonId }) => ({ action, actor, actorPersonId }))).toEqual([
      { action: "test.agent", actor: "AGENT", actorPersonId: officer.id },
      { action: "test.system", actor: "SYSTEM", actorPersonId: null },
    ]);
  });

  it("leaves no audit row when the change fails, and undoes the part that ran", async () => {
    const before = await everything();
    const failure = new Error("the change failed");
    await expect(
      withAudit(
        { kind: "system", job: "raid.sync" },
        { action: "test.fails", texts: [{ kind: "reason", text: "Never written." }] },
        async (tx) => {
          await tx.person.create({ data: { discordId: "half-done", displayName: "Half" } });
          throw failure;
        },
      ),
    ).rejects.toBe(failure);
    expect(await everything()).toEqual(before);
  });

  it("leaves no change when the audit row can't be written", async () => {
    const before = await everything();
    await expect(
      withAudit(
        { kind: "system", job: "raid.sync" },
        // Not a UUID, so the database refuses the audit row itself.
        { action: "test.badAudit", subjectIds: ["not-a-uuid"] },
        (tx) => tx.person.create({ data: { discordId: "orphan", displayName: "Orphan" } }),
      ),
    ).rejects.toThrow();
    expect(await everything()).toEqual(before);
  });

  it("leaves no change and no audit row when one of its texts can't be written", async () => {
    const before = await everything();
    await expect(
      withAudit(
        { kind: "system", job: "raid.sync" },
        // Postgres refuses a NUL character in text.
        { action: "test.badText", texts: [{ kind: "reason", text: "fine" }, { kind: "reason", text: "bad\u0000text" }] },
        (tx) => tx.person.create({ data: { discordId: "orphan-2", displayName: "Orphan" } }),
      ),
    ).rejects.toThrow();
    expect(await everything()).toEqual(before);
  });

  it("undoes a change's earlier writes when a later one fails", async () => {
    const before = await everything();
    await expect(
      withAudit({ kind: "system", job: "raid.sync" }, { action: "test.two" }, async (tx) => {
        await tx.person.create({ data: { discordId: "first", displayName: "First" } });
        await tx.person.create({ data: { discordId: "first", displayName: "Duplicate" } });
      }),
    ).rejects.toThrow();
    expect(await everything()).toEqual(before);
  });
});
