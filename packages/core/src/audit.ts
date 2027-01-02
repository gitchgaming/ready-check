import { prisma } from "./db.js";
import type { Prisma } from "./generated/prisma/client.js";
import type { Actor } from "./accessControl.js";
import { announce } from "./changes.js";
import { viewingAs } from "./viewAsScope.js";

// Every change writes its audit row in the same transaction (C3), so a change
// and its record land together or not at all. AuditLog holds no names and no
// free text; the words go in AuditText. The app's database user can only add
// and read both tables (appRole.ts).

export type Tx = Prisma.TransactionClient;

export interface AuditEntry {
  /** A short fixed name, such as guild.mapRole, that views turn into a sentence. */
  action: string;
  guildId?: string;
  teamId?: string;
  /** The people it's about. */
  subjectIds?: string[];
  /** Every record it touched. */
  targetIds?: string[];
  /** Before and after values of fields that aren't personal. */
  change?: Prisma.InputJsonValue;
  reasonCode?: string;
  /** Change fields raiders must not see. */
  hiddenFields?: string[];
  texts?: { kind: string; text: string; hidden?: boolean }[];
  /**
   * People to tell about this change (feature 4): one PersonNotice each,
   * pointing at this row, made in the same transaction. A ghost gets none.
   * kind defaults to the action.
   */
  notify?: { personId: string; kind?: string }[];
}

function actorColumns(actor: Actor) {
  if (actor.kind === "person") {
    // View as: a change made as a test person names the real person behind it (Security).
    const viewing = viewingAs();
    const actedFor = viewing && viewing.ghostPersonId === actor.person.id ? viewing.realPersonId : null;
    return { actor: "PERSON" as const, actorPersonId: actor.person.id, actedForPersonId: actedFor };
  }
  if (actor.kind === "agent") return { actor: "AGENT" as const, actorPersonId: actor.officer.id };
  return { actor: "SYSTEM" as const, actorPersonId: null };
}

/**
 * Writes one audit row inside a transaction that withAudit already runs,
 * for a change made as part of another (E3: the character a join request
 * makes). Only withAudit's own entry is announced.
 */
export async function writeAudit(tx: Tx, actor: Actor, e: AuditEntry): Promise<string> {
  const row = await tx.auditLog.create({
    data: {
      ...actorColumns(actor),
      action: e.action,
      guildId: e.guildId,
      teamId: e.teamId,
      subjectIds: e.subjectIds ?? [],
      targetIds: e.targetIds ?? [],
      change: e.change,
      reasonCode: e.reasonCode,
      hiddenFields: e.hiddenFields ?? [],
      texts: e.texts?.length
        ? { create: e.texts.map((t) => ({ kind: t.kind, text: t.text, hidden: t.hidden ?? false })) }
        : undefined,
    },
    select: { id: true },
  });
  if (e.notify?.length && e.guildId) {
    const real = await tx.person.findMany({ where: { id: { in: e.notify.map((n) => n.personId) }, isTest: false }, select: { id: true } });
    const ok = new Set(real.map((r) => r.id));
    const data = e.notify.filter((n) => ok.has(n.personId)).map((n) => ({ personId: n.personId, guildId: e.guildId!, kind: n.kind ?? e.action, auditLogId: row.id }));
    if (data.length) await tx.personNotice.createMany({ data });
  }
  return row.id;
}

/**
 * Runs `change` and writes its audit row in one transaction. `entry` may be a
 * function of the change's result, for ids the change creates. Once it has
 * committed, the change is announced (changes.ts) for live updates.
 */
export async function withAudit<T>(
  actor: Actor,
  entry: AuditEntry | ((result: T) => AuditEntry),
  change: (tx: Tx) => Promise<T>,
): Promise<T> {
  let written: AuditEntry | undefined;
  const result = await prisma.$transaction(async (tx) => {
    const result = await change(tx);
    const e = typeof entry === "function" ? entry(result) : entry;
    written = e;
    await writeAudit(tx, actor, e);
    return result;
  });
  // Only once it has committed, so a page that refetches sees it (D6).
  if (written) announce({ kind: "record", action: written.action, guildId: written.guildId, targetIds: written.targetIds ?? [] });
  return result;
}

/** Thrown at the end of a check-only run (an Undo's "would it work?"), so the transaction rolls back after every check passed. */
export class DryRun extends Error {
  constructor() {
    super("Dry run.");
    this.name = "DryRun";
  }
}

/** Runs an audited change as a check only: every check runs under its locks, then it all rolls back. True when it would work. */
export async function wouldWork(run: () => Promise<unknown>): Promise<true> {
  try {
    await run();
  } catch (err) {
    if (err instanceof DryRun) return true;
    throw err;
  }
  throw new Error("A dry run must end with DryRun.");
}
