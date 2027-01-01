import { createHash } from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, PermissionFlagsBits, type Client } from "discord.js";
import { onChange } from "@ready-check/core/changes.js";
import { appEmoji } from "@ready-check/core/emojis.js";
import type { SpecRole } from "@ready-check/core/generated/prisma/client.js";
import {
  dropLineupPost,
  forgetLineupPostMessage,
  lineupPostTeams,
  prepareLineupPosts,
  recordLineupPost,
  setLineupPostDrawn,
  type LineupPostNight,
  type LineupPostPlan,
  type LineupPostRaid,
  type PostChange,
  type StalePost,
} from "@ready-check/core/lineupPosts.js";
import { discordTime, raidTime } from "@ready-check/core/time.js";
import { frontPage } from "../commands/site.js";
import { escapeName } from "./escape.js";
import { REDRAW_MS, TICK_MS } from "./schedulePosts.js";

// The Discord lineup posts (the Discord bot page's lineup-posts and
// lineup-phone boards): once a night is published, and from 24 hours before
// it, one post per raid below the team's schedule post, in the night's
// published order. Core decides which night and what each post holds, from
// published spots only (lineupPosts.ts); this keeps the messages in step.
//
// Classic embeds, since Components V2 has no columns: one inline field per
// group, three across, tanks then healers then damage, each name with its
// class icon and a tank or healer mark for what they play tonight, OS when
// it's their off-spec. Names are roster mains' first names (full names where
// two share one), escaped, never a Discord name or mention, and nothing pings.
// Publishing again edits posts in place with a Changed line. Every published
// night's posts stay up together, in the order the raids happen (owner,
// 2027-01-01): a new raid, a new order or a night that goes in before ones
// already up deletes and posts again from the first out of place on, as
// Discord can't move a message, and those posted again are silent and keep
// their Changed line. Posts come down an hour after their night ends, and at
// once when it's cancelled; a restart's first sweep deletes any that were
// missed, as core keeps every post's row. A round stopped halfway (a
// restart, an error) is finished by the next, which posts from the first
// out of place again.

/** How often every team's posts are checked, so they go up 24 hours before and come down an hour after on time. */
export const LINEUP_TICK_MS = 60 * 1000;

/** Every word the posts show. Names passed in are escaped by the caller; the author and footer are plain text, which Discord never formats. */
export const LINEUP_TEXT = {
  author: (team: string) => `${team.toUpperCase()} · LINEUP`,
  when: (date: string, fromNow: string) => `**${date}** · ${fromNow}`,
  counts: (filled: number, size: number, tanks: number, healers: number, damage: number) => `**${filled}/${size}** · Tanks ${tanks} · Healers ${healers} · Damage ${damage}`,
  changed: (lines: string[]) => `**Changed:** ${lines.join(" · ")}`,
  swap: (name: string, other: string, group: number) => `${name} in for ${other} (group ${group})`,
  in: (name: string, group: number) => `${name} in (group ${group})`,
  out: (name: string) => `${name} out`,
  moved: (name: string, group: number) => `${name} to group ${group}`,
  spec: (name: string, os: boolean) => (os ? `${name} on OS` : `${name} back on MS`),
  andMore: (n: number) => `and ${n} more`,
  group: (n: number) => `Group ${n}`,
  open: "*Open*",
  os: "OS",
  subs: "Subs",
  bench: (label: string) => `Bench for ${label}`,
  published: (name: string | null) => (name ? `Published by ${name}` : "Published"),
  fullLineup: "Full lineup",
} as const;

/** The Changed line names up to this many, then "and N more". */
export const CHANGES_SHOWN = 3;
/** Discord's limits: an embed field's value and all of an embed's text. */
export const FIELD_MAX = 1024;
export const EMBED_MAX = 6000;

/** Raid sizes' colours, as on the site (owner): 40 gold, 20 cyan, 10 slate. */
export const sizeColour = (size: number): number => (size >= 40 ? 0xa16207 : size >= 20 ? 0x0e7490 : 0x475569);

const ROLE_ORDER: Record<SpecRole, number> = { TANK: 0, HEALER: 1, DAMAGE: 2 };
const ROLE_MARK: Partial<Record<SpecRole, [string, string]>> = { TANK: ["mark_tank", "🛡️"], HEALER: ["mark_healer", "➕"] };

type Fit = { classes: boolean; benchShown: number };
const FITS: Fit[] = [
  { classes: true, benchShown: 40 },
  { classes: false, benchShown: 40 },
  { classes: false, benchShown: 10 },
];

export interface LineupPayload {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
  allowedMentions: { parse: [] };
}

const firstName = (name: string) => name.split(" ")[0]!;

/** Each full name as the post shows it: the first name, or the full name where two people on the post share one. */
function shortNames(names: string[]): (name: string) => string {
  const count = new Map<string, number>();
  for (const n of new Set(names)) count.set(firstName(n), (count.get(firstName(n)) ?? 0) + 1);
  return (name) => escapeName((count.get(firstName(name)) ?? 0) > 1 ? name : firstName(name));
}

const classIcon = (wowClass: string | null, fit: Fit) => (fit.classes && wowClass ? appEmoji(wowClass.toLowerCase()) : "");
const mark = (role: SpecRole) => {
  const m = ROLE_MARK[role];
  return m ? appEmoji(m[0], m[1]) : "";
};

function personLine(p: { name: string; wowClass: string | null; role: SpecRole; os?: boolean }, short: (n: string) => string, fit: Fit): string {
  return [classIcon(p.wowClass, fit), short(p.name), mark(p.role), p.os ? LINEUP_TEXT.os : ""].filter(Boolean).join(" ");
}

function changeLine(c: PostChange, short: (n: string) => string): string {
  switch (c.kind) {
    case "swap":
      return LINEUP_TEXT.swap(short(c.name), short(c.other), c.group);
    case "in":
      return LINEUP_TEXT.in(short(c.name), c.group);
    case "out":
      return LINEUP_TEXT.out(short(c.name));
    case "moved":
      return LINEUP_TEXT.moved(short(c.name), c.group);
    case "spec":
      return LINEUP_TEXT.spec(short(c.name), c.os);
  }
}

/** Lines (or, with `join`, items on one line) that fit one field, with "and N more" when they don't all. */
function fieldValue(lines: string[], most = Infinity, join = "\n"): string {
  let shown = lines.slice(0, most);
  const more = () => (lines.length > shown.length ? [...shown, LINEUP_TEXT.andMore(lines.length - shown.length)] : shown).join(join);
  while (shown.length > 1 && more().length > FIELD_MAX) shown = shown.slice(0, -1);
  return more().slice(0, FIELD_MAX);
}

/** All of an embed's text, as Discord counts it toward EMBED_MAX. */
export function embedLength(e: EmbedBuilder): number {
  const d = e.toJSON();
  return (d.title?.length ?? 0) + (d.description?.length ?? 0) + (d.author?.name.length ?? 0) + (d.footer?.text.length ?? 0) + (d.fields ?? []).reduce((n, f) => n + f.name.length + f.value.length, 0);
}

/** What a post draws besides its raid: the team, its night, and when that night was published. */
export interface PostContext {
  teamName: string;
  raidersSignIn: boolean;
  night: Pick<LineupPostNight, "id" | "startsAt" | "endsAt" | "kind">;
  publishedAt: Date | null;
  publishedBy: string | null;
}

/** A raid's post's context, from the plan it's in. */
export function postContext(plan: Pick<LineupPostPlan, "teamName" | "raidersSignIn" | "nights">, raid: LineupPostRaid): PostContext {
  const night = plan.nights.find((n) => n.id === raid.nightId)!;
  return { teamName: plan.teamName, raidersSignIn: plan.raidersSignIn, night, publishedAt: night.publishedAt, publishedBy: night.publishedBy };
}

/** One raid's post. `site` is the site's front page, for Full lineup; none, or raiders can't sign in, and there's no link. */
export function drawLineupPost(plan: PostContext, raid: LineupPostRaid, site = frontPage()): LineupPayload {
  for (const fit of FITS) {
    const drawn = drawFitted(plan, raid, site, fit);
    if (embedLength(drawn.embeds[0]!) <= EMBED_MAX) return drawn;
  }
  return drawFitted(plan, raid, site, FITS.at(-1)!);
}

function drawFitted(plan: PostContext, raid: LineupPostRaid, site: string | undefined, fit: Fit): LineupPayload {
  const night = plan.night;
  const filled = raid.spots.filter((s) => s.person);
  const names = [
    ...filled.map((s) => s.person!.name),
    ...raid.subs.map((p) => p.name),
    ...(raid.bench?.people.map((p) => p.name) ?? []),
    ...raid.changes.flatMap((c) => (c.kind === "swap" ? [c.name, c.other] : [c.name])),
  ];
  const short = shortNames(names);
  const count = (r: SpecRole) => filled.filter((s) => s.person!.role === r).length;
  // The date stands out, as several nights may be up with raids of the same name (Discord design).
  const description = [LINEUP_TEXT.when(raidTime(night.startsAt), discordTime(night.startsAt, "R")), LINEUP_TEXT.counts(filled.length, raid.size, count("TANK"), count("HEALER"), count("DAMAGE"))];
  if (raid.changes.length) {
    const lines = raid.changes.slice(0, CHANGES_SHOWN).map((c) => changeLine(c, short));
    if (raid.changes.length > CHANGES_SHOWN) lines.push(LINEUP_TEXT.andMore(raid.changes.length - CHANGES_SHOWN));
    description.push(LINEUP_TEXT.changed(lines));
  }
  const embed = new EmbedBuilder()
    .setColor(sizeColour(raid.size))
    .setAuthor({ name: LINEUP_TEXT.author(plan.teamName) })
    .setTitle(escapeName(raid.label))
    .setDescription(description.join("\n"))
    .setFooter({ text: LINEUP_TEXT.published(raid.published ? raid.published.by : plan.publishedBy) });
  // The footer's timestamp shows in each viewer's own zone: when it was last published.
  const publishedAt = raid.published?.at ?? plan.publishedAt;
  if (publishedAt) embed.setTimestamp(publishedAt);
  for (let group = 1; group <= raid.groups; group++) {
    const spots = raid.spots
      .filter((s) => s.group === group)
      .sort((a, b) => (a.person ? ROLE_ORDER[a.person.role] : 3) - (b.person ? ROLE_ORDER[b.person.role] : 3) || a.slot - b.slot);
    if (!spots.length) continue;
    embed.addFields({ name: LINEUP_TEXT.group(group), value: fieldValue(spots.map((s) => (s.person ? personLine(s.person, short, fit) : LINEUP_TEXT.open))), inline: true });
  }
  // Subs may swap in on bosses: one line under the groups, in the officers' order (owner: "Subs · Fenna · Nyx").
  if (raid.subs.length) embed.addFields({ name: LINEUP_TEXT.subs, value: fieldValue(raid.subs.map((p) => personLine(p, short, fit)), Infinity, " · ") });
  if (raid.bench) {
    const people = [...raid.bench.people].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.name.localeCompare(b.name));
    embed.addFields({ name: escapeName(LINEUP_TEXT.bench(raid.bench.label)), value: fieldValue(people.map((p) => personLine(p, short, fit)), fit.benchShown) });
  }
  const components: ActionRowBuilder<ButtonBuilder>[] = [];
  if (site && plan.raidersSignIn) {
    const url = `${site}lineup?night=${night.id}&raid=${raid.raidId}`;
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setLabel(LINEUP_TEXT.fullLineup)));
  }
  return { embeds: [embed], components, allowedMentions: { parse: [] } };
}

/** What a payload draws, as a short hash stored on the post's row, so an unchanged post isn't edited. */
export const lineupKey = (p: LineupPayload): string =>
  createHash("sha256")
    .update(JSON.stringify({ e: p.embeds.map((e) => e.toJSON()), c: p.components.map((c) => c.toJSON()) }))
    .digest("hex")
    .slice(0, 32);

// ---------------------------------------------------------------- keeping the messages in step

interface Channel {
  guildId?: string;
  send(payload: unknown): Promise<{ id: string; delete(): Promise<unknown> }>;
  messages: { fetch(id: string | { message: string; force: boolean }): Promise<{ edit(p: unknown): Promise<unknown>; delete(): Promise<unknown> }> };
  /** discord.js's text channels have it; a channel without it is taken as postable. */
  permissionsFor?(member: unknown): { has(bit: bigint): boolean } | null;
  guild?: { members?: { me?: unknown } };
}

/**
 * Whether the bot can post a lineup there now: View, Send and Embed Links.
 * Checked before posts are deleted to be posted again lower down, so a bot
 * that lost them never wipes posts it can't put back (engineering review).
 */
function canPost(channel: Channel): boolean {
  const me = channel.guild?.members?.me;
  if (typeof channel.permissionsFor !== "function" || !me) return true;
  const perms = channel.permissionsFor(me);
  return !!perms && [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks].every((bit) => perms.has(bit));
}

const codeOf = (err: unknown): unknown => (err && typeof err === "object" && "code" in err ? err.code : undefined);
const isUnknownMessage = (err: unknown) => codeOf(err) === 10008;
/**
 * Discord's answers that mean a message can never be deleted by the bot:
 * Unknown Message, Unknown Channel, and Missing Access or Missing
 * Permissions (the bot can no longer see the channel; a bot may always
 * delete its own messages where it can see them). Anything else (a 5xx, a
 * rate limit, a dropped connection) is tried again next round.
 */
const GONE_CODES = new Set([10008, 10003, 50001, 50013]);
const isGone = (err: unknown) => GONE_CODES.has(codeOf(err) as number);

/** The channel; "gone" when Discord says it can't be reached for good (or it's another server's); null to try again later. */
async function channelIn(client: Client, channelId: string, serverId: string): Promise<Channel | "gone" | null> {
  let channel: Channel | null;
  try {
    channel = (await client.channels.fetch(channelId)) as unknown as Channel | null;
  } catch (err) {
    return isGone(err) ? "gone" : null;
  }
  if (!channel || !("send" in channel) || typeof channel.send !== "function" || !("messages" in channel)) return "gone";
  // Only ever in the guild's own server, as the schedule post.
  return channel.guildId === serverId ? channel : "gone";
}

/** Deletes a post's message; true once it's gone for good (deleted now or already, or out of the bot's reach), false to try again. */
async function deleteMessage(client: Client, post: { channelId: string; serverId: string; messageId: string | null }): Promise<boolean> {
  if (!post.messageId) return true;
  const channel = await channelIn(client, post.channelId, post.serverId);
  if (channel === "gone") {
    console.error("Lineup post left in a channel the bot can't reach any more");
    return true;
  }
  if (!channel) return false;
  try {
    const message = await channel.messages.fetch(post.messageId);
    await message.delete();
    return true;
  } catch (err) {
    if (isGone(err) && !isUnknownMessage(err)) console.error("Lineup post left in a channel the bot can't delete in any more");
    return isGone(err);
  }
}

/** Deletes stale posts, keeping the row of any that couldn't be deleted yet. True when every one is gone. */
async function dropStale(client: Client, stale: StalePost[]): Promise<boolean> {
  let all = true;
  for (const s of stale) {
    if (await deleteMessage(client, s)) await dropLineupPost(s.rowId, s.messageId);
    else all = false;
  }
  return all;
}

async function reconcile(client: Client, teamId: string, check: boolean): Promise<void> {
  let plan = await prepareLineupPosts(teamId);
  if (plan?.stale.length) {
    // Old posts come down first: the night before's, a cancelled night's, a
    // raid's taken off. Until every one has, nothing new goes up.
    if (!(await dropStale(client, plan.stale))) return;
    plan = await prepareLineupPosts(teamId);
    if (plan?.stale.length) return;
  }
  if (!plan?.nights.length || !plan.channelId || !plan.scheduleMessageId || !plan.raids.length) return;
  const channel = await channelIn(client, plan.channelId, plan.serverId);
  if (!channel || channel === "gone") return;
  // Posts must sit below the schedule post and in the order the raids happen. The
  // first that doesn't (new, moved, reposted schedule post, deleted by hand)
  // and every one after it are posted again.
  let floor = BigInt(plan.scheduleMessageId);
  let broken = false;
  const keep = new Set<string>();
  for (const raid of plan.raids) {
    if (!broken && raid.messageId && BigInt(raid.messageId) > floor) {
      keep.add(raid.rowId);
      floor = BigInt(raid.messageId);
    } else broken = true;
  }
  let cleared = true;
  const postable = canPost(channel);
  for (const raid of plan.raids) {
    if (keep.has(raid.rowId) || !raid.messageId) continue;
    // Nothing comes down to be posted again while nothing could replace it.
    if (!postable) {
      cleared = false;
      break;
    }
    if (await deleteMessage(client, { channelId: raid.channelId, serverId: plan.serverId, messageId: raid.messageId })) await forgetLineupPostMessage(raid.rowId, raid.messageId);
    else cleared = false;
  }
  for (const raid of plan.raids) {
    const payload = drawLineupPost(postContext(plan, raid), raid);
    const key = lineupKey(payload);
    if (keep.has(raid.rowId)) {
      if (raid.drawn === key && !check) continue;
      // The check asks Discord itself: with no message intent, discord.js's cache never hears of a delete.
      const message = await channel.messages
        .fetch(check ? { message: raid.messageId!, force: true } : raid.messageId!)
        .catch((err: unknown) => (isUnknownMessage(err) ? "gone" : null));
      const goneByHand = async () => {
        // Deleted by hand: this one and those after it go up again on the next round.
        await forgetLineupPostMessage(raid.rowId, raid.messageId!);
        queueLineupPosts(client, teamId, 0);
      };
      if (message === "gone") return goneByHand();
      if (!message || raid.drawn === key) continue;
      try {
        await message.edit(payload);
      } catch (err) {
        // A cached message Discord no longer has: gone, not a round that fails for good.
        if (isUnknownMessage(err)) return goneByHand();
        throw err;
      }
      await setLineupPostDrawn(raid.rowId, raid.messageId!, key);
      continue;
    }
    // A post out of place that couldn't be deleted yet: nothing goes up after it until it has.
    if (!cleared) return;
    // One posted again to keep the order notifies nobody: it isn't news.
    const sent = await channel.send(raid.postedBefore ? { ...payload, flags: MessageFlags.SuppressNotifications } : payload);
    let recorded: boolean;
    try {
      recorded = await recordLineupPost(raid.rowId, plan.channelId, sent.id, key);
    } catch (err) {
      // Unrecorded, it would be sent again next round beside this one (engineering review).
      await sent.delete().catch(() => undefined);
      throw err;
    }
    if (!recorded) {
      // Its row changed meanwhile (another round posted it, or it went stale).
      await sent.delete().catch(() => undefined);
      return;
    }
  }
}

// ---------------------------------------------------------------- rounds, batched per team

const timers = new Map<string, NodeJS.Timeout>();
const running = new Map<string, Promise<void>>();
const checkDue = new Set<string>();
const looking = new Set<Promise<unknown>>();
const track = <T>(p: Promise<T>): Promise<T> => {
  looking.add(p);
  void p.finally(() => looking.delete(p)).catch(() => undefined);
  return p;
};

/** Queues one round for a team's lineup posts: changes within `delay` make one round, one team at a time. */
export function queueLineupPosts(client: Client, teamId: string, delay = REDRAW_MS, check = false): void {
  if (check) checkDue.add(teamId);
  if (timers.has(teamId)) return;
  timers.set(
    teamId,
    setTimeout(() => {
      timers.delete(teamId);
      const prior = running.get(teamId) ?? Promise.resolve();
      const next = prior
        .then(() => reconcile(client, teamId, checkDue.delete(teamId)))
        .catch((err: unknown) => console.error(`Lineup posts failed: ${err instanceof Error ? err.name : typeof err}`));
      running.set(teamId, next);
      void next.finally(() => {
        if (running.get(teamId) === next) running.delete(teamId);
      });
    }, delay),
  );
}

/** Waits for every queued round (tests). */
export async function lineupPostsIdle(): Promise<void> {
  await new Promise((r) => setTimeout(r, 10)); // announcements run on the next tick
  while (timers.size || running.size || looking.size) {
    await Promise.all([...looking]);
    await new Promise((r) => setTimeout(r, 10));
    await Promise.all([...running.values()]);
  }
}

/** Forgets queued rounds (tests). */
export function resetLineupPosts(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  running.clear();
  checkDue.clear();
}

/** Runs a round for every team now (tests, and the boot sweep). */
export function sweepLineupPosts(client: Client, guildId?: string, check = false, delay = 0): Promise<void> {
  return track(lineupPostTeams(guildId)).then(
    (ids) => ids.forEach((id) => queueLineupPosts(client, id, delay, check)),
    (err: unknown) => console.error(`Lineup posts sweep failed: ${err instanceof Error ? err.name : typeof err}`),
  );
}

/** Follows every change in a guild, checks every team each LINEUP_TICK_MS and fetches every post each TICK_MS. Returns a stop. */
export function startLineupPosts(client: Client, delay = REDRAW_MS): () => void {
  const stop = onChange((event) => {
    if (event.kind !== "record" || !event.guildId) return;
    return sweepLineupPosts(client, event.guildId, false, delay);
  });
  // The first round after a restart fetches every post, so one deleted meanwhile is posted again.
  void sweepLineupPosts(client, undefined, true, delay);
  let ticks = 0;
  const interval = setInterval(() => {
    ticks++;
    void sweepLineupPosts(client, undefined, (ticks * LINEUP_TICK_MS) % TICK_MS === 0, delay);
  }, LINEUP_TICK_MS);
  return () => {
    stop();
    clearInterval(interval);
  };
}
