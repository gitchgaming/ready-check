import { prisma } from "./db.js";
import { featureOn } from "./features.js";
import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import type { Tx } from "./audit.js";
import { audited } from "./teams.js";
import { isSub, LOCK_HOLD_MS, lineupCards, loadNight, lockUndos, nameOf, nightPeople, POST_BEFORE_MS, sheetRaids } from "./lineups.js";
import { endsAt, lockTeamForRaids, nightOver } from "./raidNights.js";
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
// Every night at once (owner, 2027-01-01): each published night with a raid
// due keeps its posts until an hour after it ends (nightOver), and the posts
// sit in the order the raids happen, night by night (by start), each night's
// raids in its published order. A night or raid added before ones already up
// goes in its place: the bot posts again, below it, only those that must
// move. A cancelled night, a raid taken off or cancelled, a removed team, a
// channel with no schedule post and a changed channel all leave their posts
// stale, for the bot to delete.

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
  /** The night it's on: one of the plan's nights. */
  nightId: string;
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
  /** The raid's subs who are in tonight, in order ("Subs · Fenna · Nyx"); none for a one-boss raid. */
  subs: Omit<PostPerson, "os">[];
  /** On the last post of each card (an instance's raids, up to 40): who's in tonight and in none of the card's raids. */
  bench: { label: string; people: Omit<PostPerson, "os">[] } | null;
  /** What the last publish that changed this raid changed. */
  changes: PostChange[];
  /** When this raid was last published, and by whom (null: the night's). */
  published: { at: Date; by: string | null } | null;
  /** It has been up before (its night's postedRaidIds): posting it again, to keep the order, is silent. */
  postedBefore: boolean;
}

/** A night with posts up or going up, and when it was last published and by whom. */
export interface LineupPostNight {
  id: string;
  startsAt: Date;
  endsAt: Date;
  kind: NightKind;
  publishedAt: Date | null;
  publishedBy: string | null;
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
  /** Every night shown, soonest first. */
  nights: LineupPostNight[];
  /** The order the posts go in: night by night, soonest first, each in its published order. */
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
export function lineupChanges(beforeAll: readonly PostedSpot[], afterAll: readonly PostedSpot[]): StoredChange[] {
  // Subs aren't in the groups, so the Changed line only follows who's placed.
  const before = beforeAll.filter((s) => !isSub(s));
  const after = afterAll.filter((s) => !isSub(s));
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
/** What decides whether a raid's post may go up: the night's lineup row. */
interface DueLineup {
  publishedOrder: string[];
  finalRaidIds: string[];
  postNightAt: Date | null;
  postRaidIds: string[];
  postedRaidIds: string[];
  /** Raids just locked in (and so published), which wait LOCK_HOLD_MS for an Undo before going up by themselves. */
  lockUndo?: unknown;
}

/**
 * Whether a raid's post may go up (owner, 2027-01-01): it must be published,
 * and then either an officer posted that raid now (final or not), or it's
 * final and the night was posted now or is within POST_BEFORE_MS. One that
 * has been up stays up, final or not.
 */
export function raidDue(l: DueLineup, raidId: string, startsAt: Date, now: Date): boolean {
  if (!l.publishedOrder.includes(raidId)) return false;
  if (l.postRaidIds.includes(raidId) || l.postedRaidIds.includes(raidId)) return true;
  const locked = lockUndos(l.lockUndo)[raidId];
  if (locked && !locked.postNow && now.getTime() - new Date(locked.at).getTime() < LOCK_HOLD_MS) return false;
  return l.finalRaidIds.includes(raidId) && (l.postNightAt !== null || now.getTime() >= startsAt.getTime() - POST_BEFORE_MS);
}

const DUE_SELECT = { publishedOrder: true, finalRaidIds: true, postNightAt: true, postRaidIds: true, postedRaidIds: true, lockUndo: true } as const;

/** The nights a team's channel shows now, soonest first: each with a raid due (and someone placed in it) that isn't over. */
async function nightsToShow(teamId: string, now: Date, db: Tx | typeof prisma = prisma) {
  const nights = await db.raidNight.findMany({
    where: { teamId, removedAt: null, cancelledAt: null, startsAt: { gte: new Date(now.getTime() - 2 * 24 * 3600_000) }, lineup: { publishedAt: { not: null } } },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
    select: { id: true, startsAt: true, lengthMinutes: true, lineup: { select: DUE_SELECT } },
  });
  // Only a raid with someone published in it gets a post.
  const placed = new Set(
    (await db.lineupSpot.findMany({ where: { raidNightId: { in: nights.map((n) => n.id) }, published: true, group: { gt: 0 } }, select: { raidNightId: true, raidId: true }, distinct: ["raidNightId", "raidId"] })).map(
      (s) => `${s.raidNightId}:${s.raidId}`,
    ),
  );
  return nights.filter((n) => !nightOver(n, now) && n.lineup!.publishedOrder.some((id) => placed.has(`${n.id}:${id}`) && raidDue(n.lineup!, id, n.startsAt, now)));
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
  const shown = postable ? await nightsToShow(teamId, now) : [];
  const kept = new Map<string, (typeof rows)[number]>();
  const raids: LineupPostRaid[] = [];
  const nights: LineupPostNight[] = [];
  for (const shownNight of shown) {
    const night = await loadNight(prisma, shownNight.id);
    if (!night?.lineup?.publishedAt || night.cancelledAt || night.removedAt) continue;
    const byRaid = new Map<string, (typeof rows)[number]>();
    const lineup = night.lineup;
    const inOrder = sheetRaids(night).filter((r) => lineup.publishedOrder.includes(r.id));
    const cards = lineupCards(inOrder, lineup.publishedOrder);
    // Cards as the whole night groups them, drafts included: a card's bench waits for all of them.
    const fullCards = lineupCards(sheetRaids(night), lineup.raidOrder);
    const due = new Set(inOrder.map((r) => r.id).filter((id) => raidDue(lineup, id, night.startsAt, now)));
    // A raid locked in again under a minute ago keeps showing what it showed before, so its Undo edits
    // nothing in Discord (Security review 7); the new version follows once the minute is up.
    const held = new Map(
      Object.entries(lockUndos(lineup.lockUndo)).filter(([, u]) => u.before && !u.postNow && now.getTime() - new Date(u.at).getTime() < LOCK_HOLD_MS).map(([raidId, u]) => [raidId, u.before!]),
    );
    const fetched = await prisma.lineupSpot.findMany({ where: { raidNightId: night.id, raidId: { in: inOrder.map((r) => r.id) }, published: true }, select: { raidId: true, personId: true, group: true, slot: true, spec: true } });
    const spots = [...fetched.filter((s) => !held.has(s.raidId)), ...[...held].flatMap(([raidId, b]) => (inOrder.some((r) => r.id === raidId) ? b.spots.map((x) => ({ raidId, personId: x.personId, group: x.group, slot: x.slot, spec: x.spec })) : []))];
    // A raid published with nobody placed in it has nothing to post (subs alone aren't a lineup).
    const ordered = cards.flatMap((c) => c.raidIds).filter((id) => due.has(id) && spots.some((s) => s.raidId === id && !isSub(s)));
    const planned = new Set(ordered);
    const isPlanned = (r: (typeof rows)[number]) => r.raidNightId === night.id && planned.has(r.raidId) && r.channelId === team.channelId && r.serverId === team.guild.serverId;
    const version = lineup.publishedVersion ?? lineup.version;
    const snapOf = (raidId: string): PostedSpot[] =>
      spots
        .filter((s) => s.raidId === raidId)
        .map((s) => ({ personId: s.personId, group: s.group, slot: s.slot, spec: s.spec }))
        .sort(bySpot);
    // Keep each planned raid's row: new, or moved on to this publish.
    for (const raidId of ordered) {
      const row = rows.find((r) => r.raidNightId === night.id && r.raidId === raidId);
      if (row && !isPlanned(row)) continue; // stale: deleted first, then made again
      const snap = snapOf(raidId);
      if (!row) {
        const made = await prisma.lineupPost.upsert({
          where: { raidNightId_raidId: { raidNightId: night.id, raidId } },
          // Made while held, it takes the new version once the minute is up.
          create: { guildId: team.guildId, teamId, raidNightId: night.id, raidId, serverId: team.guild.serverId, channelId: team.channelId!, version: held.has(raidId) ? -1 : version, spots: snap as never },
          update: {},
        });
        kept.set(made.id, made);
        byRaid.set(raidId, made);
      } else if (row.version !== version && !held.has(raidId)) {
        const diff = lineupChanges(readSnap(row.spots), snap);
        // A publish that left this raid as it was keeps the Changed line it had.
        const moved = await prisma.lineupPost.update({ where: { id: row.id }, data: { version, spots: snap as never, ...(diff.length ? { changes: diff as never } : {}) } });
        kept.set(moved.id, moved);
        byRaid.set(raidId, moved);
      } else {
        kept.set(row.id, row);
        byRaid.set(raidId, row);
      }
    }
    const changesOf = new Map([...byRaid].map(([raidId, r]) => [raidId, readChanges(r.changes)]));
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
    const publishedOf = raidPublished(lineup.raidPublished);
    for (const [raidId, b] of held) if (b.stamp) publishedOf.set(raidId, { at: new Date(b.stamp.at), byId: b.stamp.byId });
    for (const raidId of ordered) {
      const row = byRaid.get(raidId);
      if (!row) continue;
      const raid = raidById.get(raidId)!;
      const card = cards.find((c) => c.raidIds.includes(raidId))!;
      const lastOfCard = ordered.filter((id) => card.raidIds.includes(id)).at(-1) === raidId;
      let bench: LineupPostRaid["bench"] = null;
      // The bench goes up only once every raid of its card is published and due,
      // so nobody reads as benched while a raid still being built may have them.
      const fullCard = fullCards.find((c) => c.raidIds.includes(raidId));
      const cardDone = !!fullCard && fullCard.raidIds.every((id) => due.has(id));
      if (lastOfCard && cardDone) {
        const placed = new Set(spots.filter((s) => fullCard.raidIds.includes(s.raidId)).map((s) => s.personId));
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
        nightId: night.id,
        raidId,
        channelId: row.channelId,
        messageId: row.messageId,
        drawn: row.drawn,
        name: raid.name,
        label: raid.label,
        size: raid.size,
        groups: raid.groups,
        subs: raid.subs
          ? spots
              .filter((s) => s.raidId === raidId && isSub(s) && isIn(s.personId))
              .sort(bySpot)
              .map((s) => {
                const p = byPerson.get(s.personId)!.person;
                return { name: p.name!, wowClass: p.wowClass, role: p.role };
              })
          : [],
        spots: spots
          .filter((s) => s.raidId === raidId && !isSub(s))
          .sort(bySpot)
          .map((s) => {
            if (!isIn(s.personId)) return { group: s.group, slot: s.slot, person: null };
            const p = byPerson.get(s.personId)!.person;
            const os = s.spec === "OFF" && !!p.offSpec;
            return { group: s.group, slot: s.slot, person: { name: p.name!, wowClass: p.wowClass, role: os && p.offRole ? p.offRole : p.role, os } };
          }),
        bench,
        changes,
        published: publishedOf.has(raidId) ? { at: publishedOf.get(raidId)!.at, by: await nameOf(team.guildId, publishedOf.get(raidId)!.byId) } : null,
        postedBefore: lineup.postedRaidIds.includes(raidId),
      });
    }
    if (byRaid.size)
      nights.push({ id: night.id, startsAt: night.startsAt, endsAt: endsAt(night), kind: night.kind, publishedAt: lineup.publishedAt, publishedBy: await nameOf(team.guildId, lineup.publishedById) });
  }
  return { ...base, nights, raids, stale: stale((r) => kept.has(r.id)) };
}

/** NightLineup.raidPublished (raidId → { at, byId }), read defensively. */
function raidPublished(raw: unknown): Map<string, { at: Date; byId: string | null }> {
  const out = new Map<string, { at: Date; byId: string | null }>();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [raidId, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const { at, byId } = v as { at?: unknown; byId?: unknown };
    const when = typeof at === "string" ? new Date(at) : null;
    if (!when || Number.isNaN(when.getTime())) continue;
    out.set(raidId, { at: when, byId: typeof byId === "string" ? byId : null });
  }
  return out;
}

const EMPTY = {
  teamName: "",
  channelId: null,
  scheduleMessageId: null,
  raidersSignIn: false,
  nights: [],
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
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.lineupPost.updateMany({ where: { id: rowId, channelId, messageId: null }, data: { messageId, drawn, postedAt: new Date() } });
    if (count !== 1) return false;
    // Once up, a raid stays due: un-finalling it never takes its post down.
    await tx.$executeRaw`UPDATE "NightLineup" l SET "postedRaidIds" = array_append(l."postedRaidIds", p."raidId")
      FROM "LineupPost" p WHERE p."id" = ${rowId}::uuid AND l."raidNightId" = p."raidNightId" AND NOT (p."raidId" = ANY(l."postedRaidIds"))`;
    return true;
  });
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

// ---------------------------------------------------------------------------
// Post to Discord now (owner, 2027-01-01), and what the Lineup page says
// about Discord.

export const POST_NOW_REFUSALS = {
  not_found: "That night isn't there any more.",
  not_published: "Publish it first: only a published lineup goes to Discord.",
  nobody_placed: "There's nobody in it to post: place someone and publish it first.",
  nothing_final: "None of this night's published raids are locked in yet. Lock one in, or post it by itself.",
  no_schedule_post: "This team has no schedule post in Discord, so its lineups have nowhere to go. Choose a channel in Settings.",
  cancelled: "This night is cancelled.",
  over: "This night is over.",
  bad_request: "That couldn't be read.",
} as const;
export type PostNowRefusalCode = keyof typeof POST_NOW_REFUSALS;

export class PostNowRefused extends Error {
  constructor(readonly code: PostNowRefusalCode) {
    super(POST_NOW_REFUSALS[code]);
    this.name = "PostNowRefused";
  }
}

export type LineupDiscordBlocker = "no_schedule_post" | "cancelled" | "over";

export interface LineupDiscord {
  /** Why nothing of this night can go up now, whatever is published. */
  blocker: LineupDiscordBlocker | null;
  /** When final raids go up by themselves (POST_BEFORE_MS before the start), and whether the night was posted now. */
  night: { postAt: Date; early: boolean };
  /** In the night's order. draft: not published; waiting: published, not due yet; due: the bot is posting it; up: posted. */
  raids: { raidId: string; state: "draft" | "waiting" | "due" | "up"; final: boolean; early: boolean }[];
}

async function discordState(db: Tx | typeof prisma, raidNightId: string, now: Date): Promise<LineupDiscord | null> {
  const night = await loadNight(db, raidNightId);
  if (!night || night.removedAt) return null;
  const team = await db.team.findUnique({ where: { id: night.teamId }, select: { removedAt: true, channelId: true, messageId: true } });
  const l = night.lineup;
  const lineup: DueLineup = l ?? { publishedOrder: [], finalRaidIds: [], postNightAt: null, postRaidIds: [], postedRaidIds: [] };
  const posted = new Set(
    (await db.lineupPost.findMany({ where: { raidNightId, messageId: { not: null } }, select: { raidId: true } })).map((p) => p.raidId),
  );
  let blocker: LineupDiscordBlocker | null = null;
  if (night.cancelledAt) blocker = "cancelled";
  else if (nightOver(night, now)) blocker = "over";
  else if (!team || team.removedAt || !team.channelId || !team.messageId) blocker = "no_schedule_post";
  const order = l?.raidOrder.length ? l.raidOrder : [];
  const raids = lineupCards(sheetRaids(night), order).flatMap((c) => c.raidIds);
  return {
    blocker,
    night: { postAt: new Date(night.startsAt.getTime() - POST_BEFORE_MS), early: lineup.postNightAt !== null },
    raids: raids.map((raidId) => ({
      raidId,
      state: !lineup.publishedOrder.includes(raidId) ? "draft" : posted.has(raidId) ? "up" : raidDue(lineup, raidId, night.startsAt, now) ? "due" : "waiting",
      final: lineup.finalRaidIds.includes(raidId),
      early: lineup.postRaidIds.includes(raidId),
    })),
  };
}

/** What the Lineup page says about Discord for a night (officers: the caller has checked lineup.manage). */
export async function lineupDiscord(raidNightId: string, now = new Date()): Promise<LineupDiscord | null> {
  return discordState(prisma, raidNightId, now);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Post to Discord now, for the whole night (its final raids, and any made
 * final later) or for one raid (final or not). It only marks them due: the
 * bot posts the last publish, never a draft, as it would at the 24 hours, and
 * publishing again edits the same posts. Officers (lineup.manage, agent
 * refused), audited as lineup.postNow.
 */
export async function postLineupNow(
  directory: MemberDirectory,
  actor: Actor,
  input: { raidNightId: unknown; raidId?: unknown },
  now = new Date(),
): Promise<LineupDiscord> {
  const id = typeof input.raidNightId === "string" && UUID.test(input.raidNightId) ? input.raidNightId.toLowerCase() : null;
  if (!id) throw new PostNowRefused("not_found");
  if (input.raidId !== undefined && input.raidId !== null && (typeof input.raidId !== "string" || !UUID.test(input.raidId))) throw new PostNowRefused("bad_request");
  const raidId = typeof input.raidId === "string" ? input.raidId.toLowerCase() : null;
  const found = await prisma.raidNight.findUnique({ where: { id }, select: { teamId: true } });
  if (!found) throw new PostNowRefused("not_found");
  await authorize(directory, actor, "lineup.manage", { teamId: found.teamId });
  return audited(actor, async (tx) => {
    const team = await lockTeamForRaids(tx, found.teamId);
    await tx.$queryRaw`SELECT "id" FROM "NightLineup" WHERE "raidNightId" = ${id}::uuid FOR UPDATE`;
    const night = await loadNight(tx, id);
    if (!night || night.removedAt) throw new PostNowRefused("not_found");
    if (night.cancelledAt) throw new PostNowRefused("cancelled");
    if (nightOver(night, now)) throw new PostNowRefused("over");
    const lineup = night.lineup;
    if (!lineup?.publishedAt) throw new PostNowRefused("not_published");
    if (raidId && !lineup.publishedOrder.includes(raidId)) throw new PostNowRefused("not_published");
    if (!raidId && !lineup.publishedOrder.some((r) => lineup.finalRaidIds.includes(r))) throw new PostNowRefused("nothing_final");
    // A raid with nobody published in it never gets a post, so posting it would do nothing.
    const placed = new Set((await tx.lineupSpot.findMany({ where: { raidNightId: id, published: true, group: { gt: 0 } }, select: { raidId: true } })).map((s) => s.raidId));
    if (raidId ? !placed.has(raidId) : !lineup.publishedOrder.some((r) => lineup.finalRaidIds.includes(r) && placed.has(r))) throw new PostNowRefused("nobody_placed");
    const state = await discordState(tx, id, now);
    if (state?.blocker === "no_schedule_post") throw new PostNowRefused(state.blocker);
    await tx.nightLineup.update({
      where: { id: lineup.id },
      data: {
        ...(raidId ? { postRaidIds: lineup.postRaidIds.includes(raidId) ? lineup.postRaidIds : [...lineup.postRaidIds, raidId] } : { postNightAt: lineup.postNightAt ?? now }),
        // Posted now: no minute's hold after a lock, so the first post is the new lineup (Security review 7). Its Undo stays.
        lockUndo: Object.fromEntries(Object.entries(lockUndos(lineup.lockUndo)).map(([r, u]) => [r, !raidId || r === raidId ? { ...u, postNow: true as const } : u])),
      },
    });
    return {
      result: (await discordState(tx, id, now))!,
      entry: {
        action: "lineup.postNow",
        guildId: team.guildId,
        teamId: team.id,
        subjectIds: [],
        targetIds: [id, lineup.id, ...(raidId ? [raidId] : [])],
        change: { raid: raidId !== null },
      },
    };
  });
}
