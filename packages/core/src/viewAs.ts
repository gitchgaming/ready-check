import { prisma } from "./db.js";
import { authorize, guildStanding, type Actor, type MemberDirectory } from "./accessControl.js";
import { withAudit } from "./audit.js";
import { ghostsAllowed, isGhostId } from "./ghostSwitch.js";
import type { ViewAsScope } from "./viewAsScope.js";

// View as (staging only; the "View as (staging)" page of the MVP canvas and
// Security's conditions): a guild leader sees the site as one of the guild's
// test people. The choice lives on their Session row and nowhere else, and it
// counts only while every check in resolveViewAs passes; otherwise the row is
// cleared and they're themselves again.

export type ViewAsRow = { sessionId: string; viewAsPersonId: string | null; viewAsGuildId: string | null };
export type ViewAsPerson = { id: string; discordId: string; displayName: string };
type Person = { id: string; discordId: string };

/** View as refused: ghosts off, or not a test person of this guild. */
export class ViewAsRefused extends Error {
  constructor(readonly code: "ghosts_off" | "not_test_person") {
    super(code === "ghosts_off" ? "View as is only on staging." : "Pick one of this guild's test people.");
    this.name = "ViewAsRefused";
  }
}

/** A test person of this guild the real person may be seen as, or undefined. */
async function eligibleGhost(guildId: string, personId: string): Promise<ViewAsPerson | undefined> {
  const ghost = await prisma.person.findFirst({
    where: { id: personId, isTest: true, forgottenAt: null, guildMembers: { some: { guildId } } },
    select: { id: true, discordId: true, displayName: true },
  });
  return ghost && isGhostId(ghost.discordId) ? ghost : undefined;
}

/**
 * The test person this session is seen as, after every check (Security's
 * condition 1): ghosts allowed; the test person not forgotten and in the
 * chosen guild; the guild in a listed server; the real person still its
 * guild leader. Any check failing clears the row, so they're themselves.
 */
export async function resolveViewAs(
  directory: MemberDirectory,
  real: Person,
  row: ViewAsRow,
  allowedServerIds: readonly string[],
): Promise<{ ghost: ViewAsPerson; scope: ViewAsScope } | undefined> {
  if (!row.viewAsPersonId || !row.viewAsGuildId) return undefined;
  const guildId = row.viewAsGuildId;
  const ok = await (async () => {
    if (!ghostsAllowed()) return undefined;
    const guild = await prisma.guild.findUnique({ where: { id: guildId }, select: { serverId: true } });
    if (!guild || !allowedServerIds.includes(guild.serverId)) return undefined;
    const ghost = await eligibleGhost(guildId, row.viewAsPersonId!);
    if (!ghost) return undefined;
    const { standing } = await guildStanding(directory, { kind: "person", person: real }, guildId);
    return standing === "GUILD_LEADER" ? ghost : undefined;
  })();
  if (!ok) {
    await stopViewAs(row.sessionId, real.id);
    return undefined;
  }
  return { ghost: ok, scope: { guildId, ghostPersonId: ok.id, realPersonId: real.id } };
}

/** Starts seeing the site as a test person (site.viewAs on the real standing), audited. */
export async function startViewAs(
  directory: MemberDirectory,
  actor: Actor & { kind: "person" },
  sessionId: string,
  input: { guildId: string; personId: string },
  allowedServerIds: readonly string[],
): Promise<ViewAsPerson> {
  if (!ghostsAllowed()) throw new ViewAsRefused("ghosts_off");
  await authorize(directory, actor, "site.viewAs", { guildId: input.guildId }, { allowedServerIds });
  const ghost = await eligibleGhost(input.guildId, input.personId);
  if (!ghost) throw new ViewAsRefused("not_test_person");
  await withAudit(actor, { action: "site.viewAs", guildId: input.guildId, subjectIds: [ghost.id], targetIds: [sessionId], change: { viewing: true } }, (tx) =>
    tx.session.updateMany({ where: { id: sessionId, personId: actor.person.id }, data: { viewAsPersonId: ghost.id, viewAsGuildId: input.guildId } }),
  );
  return ghost;
}

/** Back to me: clears this session's choice, only the caller's own (Security's condition 5), at any time. */
export async function stopViewAs(sessionId: string, personId: string): Promise<void> {
  await prisma.session.updateMany({ where: { id: sessionId, personId, viewAsPersonId: { not: null } }, data: { viewAsPersonId: null, viewAsGuildId: null } });
}

export type ViewAsRank = "OFFICER" | "RAIDER" | "TRIAL" | "FREELANCER" | "PENDING" | "VISITOR";
export type ViewAsCandidate = { personId: string; name: string; wowClass: string | null; rank: ViewAsRank; team: string | null };

/** The picker's list: this guild's test people, A to Z, for a guild leader (site.viewAs). */
export async function viewAsCandidates(directory: MemberDirectory, actor: Actor, guildId: string, allowedServerIds: readonly string[]): Promise<ViewAsCandidate[]> {
  if (!ghostsAllowed()) throw new ViewAsRefused("ghosts_off");
  await authorize(directory, actor, "site.viewAs", { guildId }, { allowedServerIds });
  return candidateRows(guildId);
}

/** The bar's line for the test person a session is seen as (after resolveViewAs passed). */
export async function viewAsSummary(scope: ViewAsScope): Promise<(ViewAsCandidate & { guildName: string }) | undefined> {
  const [row] = await candidateRows(scope.guildId, scope.ghostPersonId);
  const guild = await prisma.guild.findUnique({ where: { id: scope.guildId }, select: { name: true } });
  return row && guild ? { ...row, guildName: guild.name } : undefined;
}

async function candidateRows(guildId: string, personId?: string): Promise<ViewAsCandidate[]> {
  const guild = await prisma.guild.findUniqueOrThrow({ where: { id: guildId }, select: { roles: { select: { level: true } } } });
  const officers = guild.roles.some((r) => r.level === "OFFICER");
  const members = await prisma.guildMember.findMany({
    where: { guildId, person: { isTest: true, forgottenAt: null }, ...(personId ? { personId } : {}) },
    select: {
      status: true,
      testOfficer: true,
      person: {
        select: {
          id: true,
          displayName: true,
          characters: { where: { removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 1, select: { firstName: true, lastName: true, class: true } },
          teamMembers: {
            where: { endedAt: null, team: { guildId, removedAt: null } },
            orderBy: [{ team: { createdAt: "asc" } }, { id: "asc" }],
            select: { type: true, team: { select: { name: true } }, characters: { where: { endedAt: null, isMain: true }, select: { character: { select: { firstName: true, lastName: true, class: true } } } } },
          },
          freelancerIn: { where: { guildId, endedAt: null }, select: { id: true } },
        },
      },
    },
  });
  const list = members.map((m): ViewAsCandidate => {
    const place = m.person.teamMembers[0];
    const main = place?.characters[0]?.character ?? m.person.characters[0];
    let rank: ViewAsRank = m.status === "PENDING" ? "PENDING" : m.status === "APPROVED" ? (place ? (place.type === "TRIAL" ? "TRIAL" : "RAIDER") : m.person.freelancerIn.length ? "FREELANCER" : "RAIDER") : "VISITOR";
    if (m.testOfficer && officers) rank = "OFFICER";
    return { personId: m.person.id, name: main ? `${main.firstName} ${main.lastName}` : m.person.displayName, wowClass: main?.class ?? null, rank, team: place?.team.name ?? null };
  });
  return list.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
}

/** Marks a test person as holding the guild's Officer role, or not (a guild leader, audited). */
export async function setTestOfficer(directory: MemberDirectory, actor: Actor, input: { guildId: string; personId: string; on: boolean }): Promise<void> {
  if (!ghostsAllowed()) throw new ViewAsRefused("ghosts_off");
  await authorize(directory, actor, "ghosts.officer", { guildId: input.guildId });
  if (!(await eligibleGhost(input.guildId, input.personId))) throw new ViewAsRefused("not_test_person");
  await withAudit(actor, { action: "ghosts.officer", guildId: input.guildId, subjectIds: [input.personId], targetIds: [input.personId], change: { after: { testOfficer: input.on } } }, (tx) =>
    tx.guildMember.update({ where: { guildId_personId: { guildId: input.guildId, personId: input.personId } }, data: { testOfficer: input.on, version: { increment: 1 } } }),
  );
}
