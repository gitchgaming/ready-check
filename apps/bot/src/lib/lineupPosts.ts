import { createHash } from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, type Client } from "discord.js";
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
  type LineupPostPlan,
  type LineupPostRaid,
  type PostChange,
  type StalePost,
} from "@ready-check/core/lineupPosts.js";
import { wantSummary, type WantPart } from "@ready-check/core/lineupWants.js";
import { raidTime } from "@ready-check/core/time.js";
import { frontPage } from "../commands/site.js";
import { escapeName } from "./escape.js";
import { CLASS_NAME } from "./words.js";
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
// Publishing again edits posts in place with a Changed line; a new raid or a
// new order deletes and posts again from the change on, as Discord can't move
// a message. Posts come down an hour after the night ends, at once when it's
// cancelled, and before the next night's go up; a restart's first sweep
// deletes any that were missed, as core keeps every post's row.

/** How often every team's posts are checked, so they go up 24 hours before and come down an hour after on time. */
export const LINEUP_TICK_MS = 60 * 1000;

/** Every word the posts show. Names passed in are escaped by the caller; the author and footer are plain text, which Discord never formats. */
export const LINEUP_TEXT = {
  author: (team: string) => `${team.toUpperCase()} · LINEUP`,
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
  /** Plain gaps in a group, folded into one line. */
  opens: (n: number) => (n > 1 ? `*Open ×${n}*` : "*Open*"),
  /** An open spot that wants something: "*Open · healer*", "*Open · any damage*", "*Open · anyone*". */
  openWants: (what: string) => `*Open · ${what}*`,
  /** The top line: what the open spots want, added up. */
  lookingFor: (parts: string[]) => `**Looking for:** ${parts.join(" · ")}`,
  anyone: "anyone",
  anyRole: (role: SpecRole) => `any ${ROLE_WORD[role]}`,
  roles: (roles: SpecRole[]) => roles.map((r) => ROLE_WORD[r]).join(" or "),
  /** "1 healer", "2 healers", "2 damage", "1 anyone", with the specs after when some are named: "(Holy Priest or Holy Paladin)". */
  wanted: (n: number, what: string, specs: string[]) => `${n} ${n > 1 ? plural(what) : what}${specs.length ? ` (${orList(specs)})` : ""}`,
  os: "OS",
  bench: (label: string) => `Bench for ${label}`,
  published: (name: string | null) => (name ? `Published by ${name}` : "Published"),
  fullLineup: "Full lineup",
} as const;

const ROLE_WORD: Record<SpecRole, string> = { TANK: "tank", HEALER: "healer", DAMAGE: "damage" };
const plural = (what: string) => what.replace(/\b(tank|healer)\b/g, "$1s");
const orList = (xs: readonly string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`);

/** The Changed line names up to this many, then "and N more". */
export const CHANGES_SHOWN = 3;
/** Discord's limits: an embed field's value and all of an embed's text. */
export const FIELD_MAX = 1024;
export const EMBED_MAX = 6000;

/** Raid sizes' colours, as on the site (owner): 40 gold, 20 cyan, 10 slate. */
export const sizeColour = (size: number): number => (size >= 40 ? 0xa16207 : size >= 20 ? 0x0e7490 : 0x475569);

const ROLE_ORDER: Record<SpecRole, number> = { TANK: 0, HEALER: 1, DAMAGE: 2 };
const ROLE_MARK: Partial<Record<SpecRole, [string, string]>> = { TANK: ["mark_tank", "🛡️"], HEALER: ["mark_healer", "➕"] };

type Fit = { classes: boolean; benchShown: number; wantedSpecs: boolean };
const FITS: Fit[] = [
  { classes: true, benchShown: 40, wantedSpecs: true },
  { classes: false, benchShown: 40, wantedSpecs: true },
  { classes: false, benchShown: 40, wantedSpecs: false },
  { classes: false, benchShown: 10, wantedSpecs: false },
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

/** What a want asks for, in a group's Open line: "healer", "any damage", "anyone", "tank or damage". */
function wantWhat(parts: WantPart[]): string {
  if (parts.some((p) => p.kind === "any")) return LINEUP_TEXT.anyone;
  const roles = [...new Set(parts.map((p) => (p.kind === "any" ? "DAMAGE" : p.role)))];
  if (roles.length === 1 && parts.length === 1 && parts[0]!.kind === "role") return LINEUP_TEXT.anyRole(roles[0]!);
  return LINEUP_TEXT.roles(roles);
}

const specWords = (p: WantPart) => (p.kind === "spec" ? `${p.spec} ${CLASS_NAME[p.wowClass]}` : p.kind === "role" ? LINEUP_TEXT.anyRole(p.role) : LINEUP_TEXT.anyone);

/** The Looking for line's parts: open spots wanting the same thing added up, in the order they first come. */
export function lookingFor(wants: readonly string[][], specs: boolean): string[] {
  const seen = new Map<string, { n: number; what: string; specs: string[] }>();
  for (const w of wants) {
    const parts = wantSummary(w);
    const what = wantWhat(parts).replace(/^any /, "");
    // Specs are named only where the want isn't a whole role or anyone.
    const named = parts.some((p) => p.kind === "spec") ? parts.map(specWords) : [];
    const key = JSON.stringify([what, named]);
    const had = seen.get(key);
    if (had) had.n++;
    else seen.set(key, { n: 1, what, specs: named });
  }
  return [...seen.values()].map((x) => LINEUP_TEXT.wanted(x.n, x.what, specs ? x.specs : []));
}

/** Lines that fit one field, with "and N more" when they don't all. */
function fieldValue(lines: string[], most = Infinity): string {
  let shown = lines.slice(0, most);
  const more = () => (lines.length > shown.length ? [...shown, LINEUP_TEXT.andMore(lines.length - shown.length)] : shown).join("\n");
  while (shown.length > 1 && more().length > FIELD_MAX) shown = shown.slice(0, -1);
  return more().slice(0, FIELD_MAX);
}

/** All of an embed's text, as Discord counts it toward EMBED_MAX. */
export function embedLength(e: EmbedBuilder): number {
  const d = e.toJSON();
  return (d.title?.length ?? 0) + (d.description?.length ?? 0) + (d.author?.name.length ?? 0) + (d.footer?.text.length ?? 0) + (d.fields ?? []).reduce((n, f) => n + f.name.length + f.value.length, 0);
}

/** One raid's post. `site` is the site's front page, for Full lineup; none, or raiders can't sign in, and there's no link. */
export function drawLineupPost(plan: Pick<LineupPostPlan, "teamName" | "night" | "publishedAt" | "publishedBy" | "raidersSignIn">, raid: LineupPostRaid, site = frontPage()): LineupPayload {
  for (const fit of FITS) {
    const drawn = drawFitted(plan, raid, site, fit);
    if (embedLength(drawn.embeds[0]!) <= EMBED_MAX) return drawn;
  }
  return drawFitted(plan, raid, site, FITS.at(-1)!);
}

function drawFitted(plan: Pick<LineupPostPlan, "teamName" | "night" | "publishedAt" | "publishedBy" | "raidersSignIn">, raid: LineupPostRaid, site: string | undefined, fit: Fit): LineupPayload {
  const night = plan.night!;
  const filled = raid.spots.filter((s) => s.person);
  const names = [
    ...filled.map((s) => s.person!.name),
    ...(raid.bench?.people.map((p) => p.name) ?? []),
    ...raid.changes.flatMap((c) => (c.kind === "swap" ? [c.name, c.other] : [c.name])),
  ];
  const short = shortNames(names);
  const count = (r: SpecRole) => filled.filter((s) => s.person!.role === r).length;
  const description = [raidTime(night.startsAt), LINEUP_TEXT.counts(filled.length, raid.size, count("TANK"), count("HEALER"), count("DAMAGE"))];
  // What each open spot wants: a want under someone who's in is never drawn.
  const filledAt = new Set(filled.map((s) => `${s.group}:${s.slot}`));
  const openWants = raid.wants.filter((w) => !filledAt.has(`${w.group}:${w.slot}`));
  if (openWants.length) description.push(LINEUP_TEXT.lookingFor(lookingFor(openWants.map((w) => w.specs), fit.wantedSpecs)));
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
    .setFooter({ text: LINEUP_TEXT.published(plan.publishedBy) });
  // The footer's timestamp shows in each viewer's own zone: when it was last published.
  if (plan.publishedAt) embed.setTimestamp(plan.publishedAt);
  for (let group = 1; group <= raid.groups; group++) {
    const people = raid.spots
      .filter((s) => s.group === group && s.person)
      .sort((a, b) => ROLE_ORDER[a.person!.role] - ROLE_ORDER[b.person!.role] || a.slot - b.slot);
    const wanting = openWants.filter((w) => w.group === group).sort((a, b) => a.slot - b.slot);
    // A group nobody was placed in and nothing is wanted in isn't drawn; otherwise every gap shows, plain ones folded.
    if (!raid.spots.some((s) => s.group === group) && !wanting.length) continue;
    const plain = 5 - people.length - wanting.length;
    const lines = [
      ...people.map((s) => personLine(s.person!, short, fit)),
      ...wanting.map((w) => LINEUP_TEXT.openWants(wantWhat(wantSummary(w.specs)))),
      ...(plain > 0 ? [LINEUP_TEXT.opens(plain)] : []),
    ];
    embed.addFields({ name: LINEUP_TEXT.group(group), value: fieldValue(lines), inline: true });
  }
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
  messages: { fetch(id: string): Promise<{ edit(p: unknown): Promise<unknown>; delete(): Promise<unknown> }> };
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
  if (!plan?.night || !plan.channelId || !plan.scheduleMessageId || !plan.raids.length) return;
  const channel = await channelIn(client, plan.channelId, plan.serverId);
  if (!channel || channel === "gone") return;
  // Posts must sit below the schedule post and in the night's order. The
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
  for (const raid of plan.raids) {
    if (keep.has(raid.rowId) || !raid.messageId) continue;
    if (await deleteMessage(client, { channelId: raid.channelId, serverId: plan.serverId, messageId: raid.messageId })) await forgetLineupPostMessage(raid.rowId, raid.messageId);
    else cleared = false;
  }
  for (const raid of plan.raids) {
    const payload = drawLineupPost(plan, raid);
    const key = lineupKey(payload);
    if (keep.has(raid.rowId)) {
      if (raid.drawn === key && !check) continue;
      const message = await channel.messages.fetch(raid.messageId!).catch((err: unknown) => (isUnknownMessage(err) ? "gone" : null));
      if (message === "gone") {
        // Deleted by hand: this one and those after it go up again on the next round.
        await forgetLineupPostMessage(raid.rowId, raid.messageId!);
        queueLineupPosts(client, teamId, 0);
        return;
      }
      if (!message || raid.drawn === key) continue;
      await message.edit(payload);
      await setLineupPostDrawn(raid.rowId, raid.messageId!, key);
      continue;
    }
    // A post out of place that couldn't be deleted yet: nothing goes up after it until it has.
    if (!cleared) return;
    const sent = await channel.send(payload);
    if (!(await recordLineupPost(raid.rowId, plan.channelId, sent.id, key))) {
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
