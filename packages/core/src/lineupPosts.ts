import { prisma } from "./db.js";
import { featureOn } from "./features.js";
import { lineupCards, loadNight, nameOf, nightPeople, POST_BEFORE_MS, sheetRaids, wantsOf } from "./lineups.js";
import { endsAt, nightOver } from "./raidNights.js";
import type { NightKind, SpecRole, SpecSlot, WowClass } from "./generated/prisma/client.js";

// The Discord lineup posts (the Discord bot page's lineup-posts boards): once
// an officer has pressed Publish night, and from POST_BEFORE_MS before the
// night, each of its raids gets a post below the team's schedule post, in the
// night's published order. This is the bot's bookkeeping (no actor, like the
// other posts): which night a team's channel shows, what each post draws and
// which old posts to delete. Only published spots are ever read, never a
// draft. A spot whose person isn't in tonight any more (called out, off the
// team, forgotten) is drawn as Open, with no name.
//
// One night at a time per team: the earliest published night that hasn't
// ended, once its posts may go up, or else the one that ended less than an
// hour ago. So the night before's posts come down before the next night's go
// up, and a night's posts stay until an hour after it ends (nightOver). A
// cancelled night, a raid taken off or cancelled, a removed team, a channel
// with no schedule post and a changed channel all leave their posts stale,
// for the bot to delete.

/** A spot as a post takes it in: ids, group, slot and spec only. */
export interface PostedSpot {
  personId: string;
  group: number;
  slot: number;
  spec: SpecSlot;
}

/** What a publish changed in one raid, by person id (names are drawn when posted). */
export type StoredChange =
  | { kind: "swap"; personId: string; otherId: string; group: number }
  | { kind: "in"; personId: string; group: number }
  | { kind: "out"; personId: string }
  | { kind: "moved"; personId: string; group: number }
  | { kind: "spec"; personId: string; os: boolean };

/** A change as a post draws it: full names (the bot shortens them), never a forgotten person's. */
export type PostChange =
  | { kind: "swap"; name: string; other: string; group: number }
  | { kind: "in"; name: string; group: number }
  | { kind: "out"; name: string }
  | { kind: "moved"; name: string; group: number }
  | { kind: "spec"; name: string; os: boolean };

export interface PostPerson {
  /** The roster main's full name. */
  name: string;
  wowClass: WowClass | null;
  /** What they play in this spot: their OS's role when on their OS. */
  role: SpecRole;
  os: boolean;
}

export interface LineupPostSpot {
  group: number;
  slot: number;
  /** Null: Open (they're not in tonight any more, or were forgotten). */
  person: PostPerson | null;
}

export interface LineupPostRaid {
  rowId: string;
  raidId: string;
  channelId: string;
  messageId: string | null;
  drawn: string | null;
  /** "Onyxia's Lair", "Hyjal Summit 1", or its title. */
  name: string;
  /** "Onyxia's Lair (40)". */
  label: string;
  size: number;
  groups: number;
  spots: LineupPostSpot[];
  /** What open spots want (published, lineupWants.ts); a want under a spot whose person is in is never drawn. */
  wants: { group: number; slot: number; specs: string[] }[];
  /** On the last post of each card (an instance's raids, up to 40): who's in tonight and in none of the card's raids. */
  bench: { label: string; people: Omit<PostPerson, "os">[] } | null;
  /** What the last publish that changed this raid changed. */
  changes: PostChange[];
}

export interface StalePost {
  rowId: string;
  serverId: string;
  channelId: string;
  messageId: string | null;
}

export interface LineupPostPlan {
  teamId: string;
  guildId: string;
  teamName: string;
  serverId: string;
  /** The schedule post's channel and message: lineups go below it, only while it's posted. */
  channelId: string | null;
  scheduleMessageId: string | null;
  /** Whether the Full lineup link may show: raiders can sign in to the site. */
  raidersSignIn: boolean;
  night: { id: string; startsAt: Date; endsAt: Date; kind: NightKind } | null;
  publishedAt: Date | null;
  publishedBy: string | null;
  /** In the night's published order: the order the posts go in. */
  raids: LineupPostRaid[];
  /** Posts to delete first. */
  stale: StalePost[];
}

const SNAP_KEYS = ["personId", "group", "slot", "spec"] as const;

/** A row's stored spots, read defensively (anything unexpected is left out). */
function readSnap(raw: unknown): PostedSpot[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (s): s is PostedSpot =>
      !!s && typeof s === "object" && SNAP_KEYS.every((k) => k in s) && typeof s.personId === "string" && Number.isInteger(s.group) && Number.isInteger(s.slot) && (s.spec === "MAIN" || s.spec === "OFF"),
  );
}

function readChanges(raw: unknown): StoredChange[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((c): c is StoredChange => !!c && typeof c === "object" && typeof c.kind === "string" && typeof c.personId === "string");
}

const bySpot = (a: Pick<PostedSpot, "group" | "slot">, b: Pick<PostedSpot, "group" | "slot">) => a.group - b.group || a.slot - b.slot;

/**
 * What one raid's publish changed: who came in (for whom, when they took the
 * spot of someone who's gone from the raid, else in that group), who went
 * out, who moved group and who switched spec. In group order, those out last.
 */
export function lineupChanges(before: readonly PostedSpot[], after: readonly PostedSpot[]): StoredChange[] {
  const was = new Map(before.map((s) => [s.personId, s]));
  const now = new Map(after.map((s) => [s.personId, s]));
  const gone = before.filter((s) => !now.has(s.personId)).sort(bySpot);
  const taken = new Set<string>();
  const changes: { at: PostedSpot | null; change: StoredChange }[] = [];
  for (const s of [...after].sort(bySpot)) {
    const old = was.get(s.personId);
    if (!old) {
      const free = (match: (g: PostedSpot) => boolean) => gone.find((g) => !taken.has(g.personId) && match(g));
      const other = free((g) => g.group === s.group && g.slot === s.slot) ?? free((g) => g.group === s.group);
      if (other) {
        taken.add(other.personId);
        changes.push({ at: s, change: { kind: "swap", personId: s.personId, otherId: other.personId, group: s.group } });
      } else changes.push({ at: s, change: { kind: "in", personId: s.personId, group: s.group } });
    } else if (old.group !== s.group) changes.push({ at: s, change: { kind: "moved", personId: s.personId, group: s.group } });
    else if (old.spec !== s.spec) changes.push({ at: s, change: { kind: "spec", personId: s.personId, os: s.spec === "OFF" } });
  }
  for (const g of gone) if (!taken.has(g.personId)) changes.push({ at: null, change: { kind: "out", personId: g.personId } });
  return changes.map((c) => c.change);
}

/** The night a team's channel shows now, if any: see the top of this file. */
async function nightToShow(teamId: string, now: Date) {
  const nights = await prisma.raidNight.findMany({
    where: {
      teamId,
      removedAt: null,
      cancelledAt: null,
      startsAt: { lte: new Date(now.getTime() + POST_BEFORE_MS), gte: new Date(now.getTime() - 2 * 24 * 3600_000) },
      lineup: { publishedAt: { not: null } },
    },
    orderBy: { startsAt: "asc" },
    select: { id: true, startsAt: true, lengthMinutes: true },
  });
  const open = nights.filter((n) => !nightOver(n, now));
  return open.find((n) => endsAt(n) > now) ?? open.at(-1) ?? null;
}

/**
 * A team's lineup posts as they should be now, and the old ones to delete.
 * It also keeps each post's row: made for a raid that has none yet, and
 * moved on to the latest publish (with what it changed) once one lands. A
 * raid whose row is stale gets a new one on the next call, once the bot has
 * deleted the old post.
 */
export async function prepareLineupPosts(teamId: string, now = new Date()): Promise<LineupPostPlan | null> {
  const team = await prisma.team.findUnique({ where: { id: teamId }, include: { guild: true } });
  const rows = await prisma.lineupPost.findMany({ where: { teamId }, orderBy: { createdAt: "asc" } });
  const stale = (keep: (r: (typeof rows)[number]) => boolean): StalePost[] =>
    rows.filter((r) => !keep(r)).map((r) => ({ rowId: r.id, serverId: r.serverId, channelId: r.channelId, messageId: r.messageId }));
  if (!team) return rows.length ? { ...EMPTY, teamId, guildId: rows[0]!.guildId, serverId: rows[0]!.serverId, stale: stale(() => false) } : null;
  const base = {
    teamId,
    guildId: team.guildId,
    teamName: team.name,
    serverId: team.guild.serverId,
    channelId: team.channelId,
    scheduleMessageId: team.messageId,
    raidersSignIn: featureOn("raidersOnSite") && team.guild.raidersSignIn,
  };
  const postable = !team.removedAt && team.channelId && team.messageId;
  const shown = postable ? await nightToShow(teamId, now) : null;
  const night = shown ? await loadNight(prisma, shown.id) : null;
  if (!night?.lineup?.publishedAt || night.cancelledAt || night.removedAt) return { ...EMPTY, ...base, stale: stale(() => false) };
  const lineup = night.lineup;
  const inOrder = sheetRaids(night).filter((r) => lineup.publishedOrder.includes(r.id));
  const cards = lineupCards(inOrder, lineup.publishedOrder);
  const spots = await prisma.lineupSpot.findMany({ where: { raidNightId: night.id, raidId: { in: inOrder.map((r) => r.id) }, published: true } });
  // A raid published with nobody on it has nothing to post.
  const ordered = cards.flatMap((c) => c.raidIds).filter((id) => spots.some((s) => s.raidId === id));
  const planned = new Set(ordered);
  const isPlanned = (r: (typeof rows)[number]) => r.raidNightId === night.id && planned.has(r.raidId) && r.channelId === team.channelId && r.serverId === team.guild.serverId;
  const version = lineup.publishedVersion ?? lineup.version;
  const snapOf = (raidId: string): PostedSpot[] =>
    spots
      .filter((s) => s.raidId === raidId)
      .map((s) => ({ personId: s.personId, group: s.group, slot: s.slot, spec: s.spec }))
      .sort(bySpot);
  // Keep each planned raid's row: new, or moved on to this publish.
  const kept = new Map<string, (typeof rows)[number]>();
  for (const raidId of ordered) {
    const row = rows.find((r) => r.raidNightId === night.id && r.raidId === raidId);
    if (row && !isPlanned(row)) continue; // stale: deleted first, then made again
    const snap = snapOf(raidId);
    if (!row) {
      const made = await prisma.lineupPost.upsert({
        where: { raidNightId_raidId: { raidNightId: night.id, raidId } },
        create: { guildId: team.guildId, teamId, raidNightId: night.id, raidId, serverId: team.guild.serverId, channelId: team.channelId!, version, spots: snap as never },
        update: {},
      });
      kept.set(raidId, made);
    } else if (row.version !== version) {
      const diff = lineupChanges(readSnap(row.spots), snap);
      // A publish that left this raid as it was keeps the Changed line it had.
      const moved = await prisma.lineupPost.update({ where: { id: row.id }, data: { version, spots: snap as never, ...(diff.length ? { changes: diff as never } : {}) } });
      kept.set(raidId, moved);
    } else kept.set(raidId, row);
  }
  const changesOf = new Map([...kept].map(([raidId, r]) => [raidId, readChanges(r.changes)]));
  const mentioned = [...changesOf.values()].flatMap((cs) => cs.flatMap((c) => (c.kind === "swap" ? [c.personId, c.otherId] : [c.personId])));
  const { byPerson, forgotten } = await nightPeople(night, [...new Set([...spots.map((s) => s.personId), ...mentioned])], now);
  const nameFor = (personId: string) => (forgotten.has(personId) ? null : (byPerson.get(personId)?.person.name ?? null));
  const isIn = (personId: string) => byPerson.get(personId)?.state === "IN" && !forgotten.has(personId) && !!byPerson.get(personId)?.person.name;
  // Only someone still approved here is named as who went out or was replaced; left, archived or gone, they're left out.
  const stillHere = new Set(
    (await prisma.guildMember.findMany({ where: { guildId: night.guildId, personId: { in: [...new Set(mentioned)] }, status: "APPROVED" }, select: { personId: true } })).map((m) => m.personId),
  );
  const nameIfHere = (personId: string) => (stillHere.has(personId) ? nameFor(personId) : null);
  const raidById = new Map(inOrder.map((r) => [r.id, r]));
  const wantsByRaid = new Map<string, { group: number; slot: number; specs: string[] }[]>();
  for (const w of await wantsOf(prisma, night.id, ordered, true)) wantsByRaid.set(w.raidId, [...(wantsByRaid.get(w.raidId) ?? []), w]);
  const raids: LineupPostRaid[] = [];
  for (const raidId of ordered) {
    const row = kept.get(raidId);
    if (!row) continue;
    const raid = raidById.get(raidId)!;
    const card = cards.find((c) => c.raidIds.includes(raidId))!;
    const lastOfCard = ordered.filter((id) => card.raidIds.includes(id)).at(-1) === raidId;
    let bench: LineupPostRaid["bench"] = null;
    if (lastOfCard) {
      const placed = new Set(spots.filter((s) => card.raidIds.includes(s.raidId)).map((s) => s.personId));
      const people = [...byPerson.entries()]
        .filter(([personId]) => isIn(personId) && !placed.has(personId))
        .map(([, p]) => ({ name: p.person.name!, wowClass: p.person.wowClass, role: p.person.role }));
      if (people.length) bench = { label: card.short, people };
    }
    // Who came in, moved or switched spec is named only while they're in tonight (else their spot reads Open).
    const changes = changesOf.get(raidId)!.flatMap((c): PostChange[] => {
      if (c.kind === "out") {
        const name = nameIfHere(c.personId);
        return name ? [{ kind: "out", name }] : [];
      }
      if (!isIn(c.personId)) return [];
      const name = nameFor(c.personId)!;
      switch (c.kind) {
        case "swap": {
          const other = nameIfHere(c.otherId);
          return [other ? { kind: "swap", name, other, group: c.group } : { kind: "in", name, group: c.group }];
        }
        case "in":
        case "moved":
          return Number.isInteger(c.group) ? [{ kind: c.kind, name, group: c.group }] : [];
        case "spec":
          return [{ kind: "spec", name, os: c.os === true }];
        default:
          return [];
      }
    });
    raids.push({
      rowId: row.id,
      raidId,
      channelId: row.channelId,
      messageId: row.messageId,
      drawn: row.drawn,
      name: raid.name,
      label: raid.label,
      size: raid.size,
      groups: raid.groups,
      spots: spots
        .filter((s) => s.raidId === raidId)
        .sort(bySpot)
        .map((s) => {
          if (!isIn(s.personId)) return { group: s.group, slot: s.slot, person: null };
          const p = byPerson.get(s.personId)!.person;
          const os = s.spec === "OFF" && !!p.offSpec;
          return { group: s.group, slot: s.slot, person: { name: p.name!, wowClass: p.wowClass, role: os && p.offRole ? p.offRole : p.role, os } };
        }),
      wants: (wantsByRaid.get(raidId) ?? []).map((w) => ({ group: w.group, slot: w.slot, specs: w.specs })),
      bench,
      changes,
    });
  }
  return {
    ...base,
    night: { id: night.id, startsAt: night.startsAt, endsAt: endsAt(night), kind: night.kind },
    publishedAt: lineup.publishedAt,
    publishedBy: await nameOf(team.guildId, lineup.publishedById),
    raids,
    stale: stale((r) => kept.get(r.raidId)?.id === r.id),
  };
}

const EMPTY = {
  teamName: "",
  channelId: null,
  scheduleMessageId: null,
  raidersSignIn: false,
  night: null,
  publishedAt: null,
  publishedBy: null,
  raids: [],
} satisfies Partial<LineupPostPlan>;

/** Teams the bot keeps lineup posts for: those with a schedule channel, and any with a post row left. */
export async function lineupPostTeams(guildId?: string): Promise<string[]> {
  const [teams, rows] = await Promise.all([
    prisma.team.findMany({ where: { channelId: { not: null }, removedAt: null, ...(guildId ? { guildId } : {}) }, select: { id: true } }),
    prisma.lineupPost.findMany({ where: guildId ? { guildId } : {}, select: { teamId: true }, distinct: ["teamId"] }),
  ]);
  return [...new Set([...teams.map((t) => t.id), ...rows.map((r) => r.teamId)])];
}

/** Records a new post's message, only if the row still has none in that channel; false means delete it. */
export async function recordLineupPost(rowId: string, channelId: string, messageId: string, drawn: string): Promise<boolean> {
  const { count } = await prisma.lineupPost.updateMany({ where: { id: rowId, channelId, messageId: null }, data: { messageId, drawn, postedAt: new Date() } });
  return count === 1;
}

/** What a post's message holds now, after an edit. */
export async function setLineupPostDrawn(rowId: string, messageId: string, drawn: string): Promise<void> {
  await prisma.lineupPost.updateMany({ where: { id: rowId, messageId }, data: { drawn } });
}

/** Forgets a post's message (deleted, by hand or to post it again lower down), keeping the row. */
export async function forgetLineupPostMessage(rowId: string, messageId: string): Promise<void> {
  await prisma.lineupPost.updateMany({ where: { id: rowId, messageId }, data: { messageId: null, drawn: null, postedAt: null } });
}

/** Drops a stale post's row once its message is deleted. */
export async function dropLineupPost(rowId: string, messageId: string | null): Promise<void> {
  await prisma.lineupPost.deleteMany({ where: { id: rowId, messageId } });
}
