import { raidNames } from "./raidInstances.js";
import { prisma } from "./db.js";
import type { Tx } from "./audit.js";

// Feature 4: telling a person about a change an officer made. Each change
// writes a PersonNotice row with its audit row (AuditEntry.notify), holding
// no text; the bot sends it as a DM right away, or else on the person's next
// private reply, and draws the words when it sends. A ghost never gets one.
// The contract is /mnt/project-files/rework/e6-5-manage-people-contract.md.

/** The kinds a notice can be: the change's action, or an Undo of it. */
export const NOTICE_KINDS = ["roster.add", "roster.end", "freelancer.end", "roster.type", "member.remove", "undone", "raid.night.move"] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

/** The announcements whose changes may have written a notice. */
export const NOTICE_ACTIONS = ["roster.add", "roster.end", "freelancer.end", "roster.type", "member.remove", "roster.restore", "roster.undoAdd", "roster.typeUndo", "freelancer.restore", "raid.night.move"] as const;

/**
 * Inside an Undo's transaction: cancels the change's notices not yet sent,
 * and says whether the person should hear "That change was undone." (only
 * when they heard about the change, or may still from a failed DM's
 * fallback, which is cancelled too).
 */
export async function undoNoticesInTx(tx: Tx, auditLogId: string): Promise<boolean> {
  const rows = await tx.personNotice.findMany({ where: { auditLogId }, select: { id: true, sentAt: true, cancelledAt: true } });
  const unsent = rows.filter((r) => !r.sentAt && !r.cancelledAt).map((r) => r.id);
  if (unsent.length) await tx.personNotice.updateMany({ where: { id: { in: unsent }, sentAt: null }, data: { cancelledAt: new Date() } });
  return rows.some((r) => r.sentAt);
}

export interface NoticeToSend {
  id: string;
  kind: NoticeKind;
  discordId: string;
  guildName: string;
  teamName?: string;
  type?: "RAIDER" | "TRIAL";
  reason?: string;
  /** An off-night raid's night that moved: where it was and where it is now. */
  from?: Date;
  to?: Date;
  /** That night (for Cancel sign-up), when it ends, and its raids' names. */
  nightId?: string;
  endsAt?: Date;
  raids?: string;
}

async function draw(rows: { id: string; kind: string; auditLogId: string; person: { discordId: string; isTest: boolean; forgottenAt: Date | null }; guild: { name: string } }[]): Promise<NoticeToSend[]> {
  const logs = await prisma.auditLog.findMany({
    where: { id: { in: rows.map((r) => r.auditLogId) } },
    select: { id: true, teamId: true, targetIds: true, change: true, texts: { where: { kind: "reason" }, select: { text: true } } },
  });
  const byId = new Map(logs.map((l) => [l.id, l]));
  const teamIds = [...new Set(logs.map((l) => l.teamId).filter((t): t is string => !!t))];
  const teams = new Map((await prisma.team.findMany({ where: { id: { in: teamIds } }, select: { id: true, name: true } })).map((t) => [t.id, t.name]));
  const movedIds = logs.filter((l) => rows.some((r) => r.auditLogId === l.id && r.kind === "raid.night.move")).map((l) => l.targetIds[0]).filter((t): t is string => !!t);
  const moved = new Map(
    (
      await prisma.raidNight.findMany({
        where: { id: { in: movedIds } },
        select: {
          id: true,
          startsAt: true,
          lengthMinutes: true,
          raids: { where: { removedAt: null, cancelledAt: null }, orderBy: [{ size: "desc" }, { instance: "asc" }, { weekly: { createdAt: "asc" } }, { createdAt: "asc" }, { id: "asc" }] },
        },
      })
    ).map((n) => [n.id, n]),
  );
  const out: NoticeToSend[] = [];
  for (const r of rows) {
    if (r.person.isTest || r.person.forgottenAt) continue;
    const log = byId.get(r.auditLogId);
    if (!log || !(NOTICE_KINDS as readonly string[]).includes(r.kind)) continue;
    const change = (log.change ?? {}) as { type?: string; before?: { startsAt?: string }; after?: { startsAt?: string } };
    out.push({
      id: r.id,
      kind: r.kind as NoticeKind,
      discordId: r.person.discordId,
      guildName: r.guild.name,
      ...(log.teamId && teams.has(log.teamId) ? { teamName: teams.get(log.teamId)! } : {}),
      ...(change.type === "RAIDER" || change.type === "TRIAL" ? { type: change.type } : {}),
      ...(r.kind === "raid.night.move" && change.before?.startsAt && change.after?.startsAt
        ? { from: new Date(change.before.startsAt), to: new Date(change.after.startsAt) }
        : {}),
      ...(r.kind === "raid.night.move" && log.targetIds[0] && moved.has(log.targetIds[0])
        ? (() => {
            const n = moved.get(log.targetIds[0]!)!;
            return { nightId: n.id, endsAt: new Date(n.startsAt.getTime() + n.lengthMinutes * 60_000), raids: raidNames(n.raids).map((x) => x.name).join(" · ") };
          })()
        : {}),
      ...(r.kind !== "undone" && log.texts[0] ? { reason: log.texts[0].text } : {}),
    });
  }
  return out;
}

const include = { person: { select: { discordId: true, isTest: true, forgottenAt: true } }, guild: { select: { name: true } } } as const;

/** Notices whose DM hasn't been tried, oldest first: what the bot sends after a change. */
export async function noticesToDm(): Promise<NoticeToSend[]> {
  const rows = await prisma.personNotice.findMany({
    where: { sentAt: null, cancelledAt: null, dmFailedAt: null, person: { isTest: false, forgottenAt: null } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 100,
    include,
  });
  return draw(rows);
}

/** A person's notices whose DM failed, oldest first, for their next private reply (one not yet tried goes by DM, so it never shows twice). */
export async function noticesWaiting(personId: string): Promise<NoticeToSend[]> {
  const rows = await prisma.personNotice.findMany({
    where: { personId, sentAt: null, cancelledAt: null, dmFailedAt: { not: null }, person: { isTest: false, forgottenAt: null } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 10,
    include,
  });
  return draw(rows);
}

/** Takes a notice to send: true only for the one caller that got it first, so it's never sent twice. */
export async function claimNotice(id: string): Promise<boolean> {
  const { count } = await prisma.personNotice.updateMany({ where: { id, sentAt: null, cancelledAt: null }, data: { sentAt: new Date() } });
  return count === 1;
}

/** The DM failed: the notice waits for their next private reply. */
export async function noticeDmFailed(id: string): Promise<void> {
  await prisma.personNotice.updateMany({ where: { id }, data: { sentAt: null, dmFailedAt: new Date() } });
}
