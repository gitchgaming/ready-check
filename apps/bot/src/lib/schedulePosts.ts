import { escapeName } from "./escape.js";
import { DateTime } from "luxon";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  type Client,
} from "discord.js";
import { onChange } from "@ready-check/core/changes.js";
import { featureOn } from "@ready-check/core/features.js";
import { appEmoji } from "@ready-check/core/emojis.js";
import { countedPlaces, type RosterPerson } from "@ready-check/core/nightRoster.js";
import { instanceName, raidNames } from "@ready-check/core/raidInstances.js";
import { discordTime, raidTime } from "@ready-check/core/time.js";
import { frontPage } from "../commands/site.js";
import { forgetSchedulePost, nightExpectsPeople, postedTeams, removedTeamPost, schedulePostState, type PostNight, type SchedulePostState } from "@ready-check/core/raidNights.js";

// Each team's schedule post (its channel is chosen on the site): Next up
// with the attendance bar and who called out, Coming up's raid nights,
// the next off-night raids, and Future raids. It names people only by
// their roster main (never a Discord name or mention), so a ghost shows
// like anyone and a forgotten person not at all. Redraws are batched per
// team: a burst of changes waits REDRAW_MS and makes one edit, and an edit
// that wouldn't change the post is skipped. Every change in the team's
// guild and a timer (so Next up moves on once a night ends) redraw it.

export const REDRAW_MS = 2000;
/** How often every post is redrawn anyway, so Next Up moves on as nights pass. Unchanged posts aren't edited. */
export const TICK_MS = 10 * 60 * 1000;

/** Every function here that takes a team's name escapes it (escapeName), so a name never formats or makes a link. */
export const POST_TEXT = {
  nextUpLabel: (team: string) => `-# **${escapeName(team).toUpperCase()} · NEXT UP**`,
  nothing: (team: string) => `-# **${escapeName(team).toUpperCase()} · NEXT UP**\nNo raid nights coming up yet. Officers add them on the website.`,
  noRaids: "No raids planned",
  cancelled: "Cancelled",
  movedFrom: (weekday: string) => `Moved from ${weekday}`,
  inOf: (inn: number, of: number) => `**${inn} of ${of} in**`,
  calledOutCount: (n: number) => `${n} called out`,
  nobody: "Nobody on the team yet.",
  roles: (tanks: string, healers: string, damage: string) => `${tanks}   ${healers}   ${damage}`,
  calledOutLabel: (n: number) => `-# **CALLED OUT · ${n}**`,
  andMore: (n: number) => `and ${n} more`,
  offNightNext: "Off-night raid · opt-in: nobody is in until they sign up, and it never counts for attendance.",
  started: "-# This night has started. Call-outs are closed.",
  comingUp: "-# **COMING UP**",
  ends: (at: string) => `Ends ${at}`,
  signedUp: (n: number) => `${n} signed up`,
  offNights: "-# **OFF-NIGHT RAIDS · OPT-IN**",
  further: "**Out for a night further ahead?**\nPick any coming raid nights to call out of.",
  footer: "-# Attendance is required for Raiders and Trials. Times show in your own timezone.",
  callOut: "Call out",
  imIn: "I'm in",
  signUp: "Sign up",
  future: "Future raids",
  openNight: "Open the night",
  howItWorks: "How it works",
  openSite: "Open the site",
  removed: (team: string) => `## ${escapeName(team)}: raid schedule\nThis team was removed, so this schedule no longer updates.`,
} as const;

/** The Called out list stops here and says how many more. */
export const CALLED_OUT_SHOWN = 25;

const CLASS_ICON = (c: string | null) => (c ? appEmoji(c.toLowerCase()) : "");
const ROLE_MARK = { TANK: "mark_tank", HEALER: "mark_healer", DAMAGE: null } as const;

/** A night's raids, numbered and sized: "Onyxia's Lair (40) · Hyjal Summit 1 (20)". */
function raidsFull(n: PostNight): string {
  if (n.raids.length === 0) return POST_TEXT.noRaids;
  return raidNames(n.raids)
    .map(({ raid: r, label }) => (r.cancelled ? `~~${escapeName(label)}~~` : escapeName(label)))
    .join(" · ");
}

/** A night's raids, short: "Onyxia's Lair · Hyjal Summit ×2" (titles stay as they are, unescaped: escape it for message text). */
export function raidsShort(raids: PostNight["raids"]): string {
  const live = raids.filter((r) => !r.cancelled);
  if (live.length === 0) return POST_TEXT.noRaids;
  const groups: { name: string; n: number }[] = [];
  for (const r of live) {
    const name = r.title ?? instanceName(r.instance);
    const last = groups.find((g) => g.name === name);
    if (last) last.n++;
    else groups.push({ name, n: 1 });
  }
  return groups.map((g) => (g.n > 1 ? `${g.name} ×${g.n}` : g.name)).join(" · ");
}

const weekday = (at: Date, tz: string) => DateTime.fromJSDate(at).setZone(tz).setLocale("en-US").toFormat("cccc");

/** The ten-square bar: green for in, yellow for called out. */
export function bar(inn: number, out: number): string {
  const total = inn + out;
  if (total === 0) return "";
  const yellow = out === 0 ? 0 : Math.max(1, Math.round((out / total) * 10));
  const green = 10 - yellow;
  return appEmoji("seg_green", "🟩").repeat(green) + appEmoji("seg_yellow", "🟨").repeat(yellow);
}

/** Each person by first name, or full name when someone else on the team shares it. */
function shortNames(people: RosterPerson[]): Map<string, string> {
  const firsts = new Map<string, number>();
  for (const p of people) if (p.name) firsts.set(p.name.split(" ")[0]!, (firsts.get(p.name.split(" ")[0]!) ?? 0) + 1);
  return new Map(people.map((p) => [p.teamMemberId, !p.name ? "?" : (firsts.get(p.name.split(" ")[0]!) ?? 0) > 1 ? p.name : p.name.split(" ")[0]!]));
}

export function calledOutText(people: RosterPerson[], outIds: string[]): string {
  const names = shortNames(people);
  const out = people
    .filter((p) => outIds.includes(p.teamMemberId))
    .sort((a, b) => (names.get(a.teamMemberId) ?? "").localeCompare(names.get(b.teamMemberId) ?? "") || a.teamMemberId.localeCompare(b.teamMemberId));
  const shown = out.slice(0, CALLED_OUT_SHOWN).map((p) => {
    const mark = ROLE_MARK[p.role];
    const icon = CLASS_ICON(p.wowClass);
    return `${icon ? `${icon} ` : ""}${escapeName(names.get(p.teamMemberId) ?? "?")}${mark ? ` ${appEmoji(mark)}` : ""}`.trim();
  });
  const more = out.length - shown.length;
  return [POST_TEXT.calledOutLabel(out.length), shown.join("\n") + (more > 0 ? `\n${POST_TEXT.andMore(more)}` : "")].join("\n");
}

/** The post's button ids (commands/callout.ts answers them). */
export const POST_IDS = {
  out: (nightId: string) => `rc-att:out:${nightId}`,
  in: (nightId: string) => `rc-att:in:${nightId}`,
  signUp: (nightId: string) => `rc-att:signup:${nightId}`,
  future: (teamId: string) => `rc-att:future:${teamId}`,
  help: "rc-help:post",
} as const;

const text = (content: string) => new TextDisplayBuilder().setContent(content);
const line = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const button = (id: string, label: string, emoji: string, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setEmoji(emoji);
const link = (url: string, label: string) => new ButtonBuilder().setURL(url).setLabel(label).setStyle(ButtonStyle.Link);
const icons = {
  out: () => appEmoji("mark_out", "✖️"),
  in: () => appEmoji("mark_in", "✔️"),
  // Custom icons: Discord's own ➕ and ❔ are dark grey, lost on a grey button (owner, 2026-12-30).
  signUp: () => appEmoji("mark_signup", "➕"),
  future: () => "📅",
  help: () => appEmoji("mark_help", "❔"),
};

/** One night of Coming up or off-night raids: the start in bold, then Ends and its raids in small grey. */
function nightLines(n: PostNight, tz: string): string {
  if (n.cancelled) return `~~**${raidTime(n.startsAt)}**~~\n-# ${POST_TEXT.cancelled}`;
  const second = [POST_TEXT.ends(discordTime(n.endsAt, "t")), escapeName(raidsShort(n.raids))];
  if (n.movedFrom) second.push(POST_TEXT.movedFrom(weekday(n.movedFrom, tz)));
  if (n.kind === "OFF_NIGHT") second.push(POST_TEXT.signedUp(n.signedUp));
  return `**${raidTime(n.startsAt)}**\n-# ${second.join(" · ")}`;
}

export interface PostPayload {
  flags: MessageFlags.IsComponentsV2;
  components: ContainerBuilder[];
  allowedMentions: { parse: [] };
}

/**
 * The schedule post (the Discord bot page's schedule-post board): Next up
 * with its bar and who called out, Coming up's raid nights, the next
 * off-night raids, Future raids, and the footer. Every time a Discord
 * timestamp; names are characters' names, never Discord's; nothing pings.
 */
export function drawSchedulePost(s: SchedulePostState, people: RosterPerson[], now = new Date(), site = frontPage()): PostPayload {
  const box = new ContainerBuilder().setAccentColor(0x5865f2);
  const n = s.next;
  if (!n) box.addTextDisplayComponents(text(POST_TEXT.nothing(s.teamName)));
  else {
    const started = n.startsAt <= now;
    const head = [POST_TEXT.nextUpLabel(s.teamName), `## ${raidTime(n.startsAt)} – ${discordTime(n.endsAt, "t")}`];
    const sub = [started ? "" : discordTime(n.startsAt, "R"), n.cancelled ? `**${POST_TEXT.cancelled}**` : raidsFull(n)];
    if (n.movedFrom) sub.push(POST_TEXT.movedFrom(weekday(n.movedFrom, s.timezone)));
    head.push(sub.filter(Boolean).join(" · "));
    const expects = nightExpectsPeople(n);
    if (n.kind === "OFF_NIGHT") head.push(POST_TEXT.offNightNext, POST_TEXT.signedUp(n.signedUp));
    else if (expects) {
      const total = people.length;
      const out = n.outIds.length;
      if (total === 0) head.push(POST_TEXT.nobody);
      else {
        head.push(`${bar(total - out, out)}\n${POST_TEXT.inOf(total - out, total)} · ${POST_TEXT.calledOutCount(out)}`);
        const inn = people.filter((p) => !n.outIds.includes(p.teamMemberId));
        const count = (r: string) => inn.filter((p) => p.role === r).length;
        head.push(POST_TEXT.roles(`${appEmoji("tank")} Tanks ${count("TANK")}`.trim(), `${appEmoji("healer")} Healers ${count("HEALER")}`.trim(), `${appEmoji("dps")} Damage ${count("DAMAGE")}`.trim()));
      }
    }
    if (started) head.push(POST_TEXT.started);
    box.addTextDisplayComponents(text(head.join("\n")));
    if (n.kind === "MANDATORY" && expects && n.outIds.length > 0) box.addSeparatorComponents(line()).addTextDisplayComponents(text(calledOutText(people, n.outIds)));
    const row = new ActionRowBuilder<ButtonBuilder>();
    if (!started && !n.cancelled && expects) {
      if (n.kind === "OFF_NIGHT") row.addComponents(button(POST_IDS.signUp(n.id), POST_TEXT.signUp, icons.signUp()));
      else row.addComponents(button(POST_IDS.out(n.id), POST_TEXT.callOut, icons.out()), button(POST_IDS.in(n.id), POST_TEXT.imIn, icons.in()));
    }
    if (site && featureOn("raidersOnSite")) row.addComponents(link(`${site}night?id=${n.id}`, POST_TEXT.openNight));
    if (row.components.length) box.addActionRowComponents(row);
  }
  const section = (night: PostNight, id: string, label: string, emoji: string) =>
    new SectionBuilder().addTextDisplayComponents(text(nightLines(night, s.timezone))).setButtonAccessory(button(id, label, emoji));
  if (s.raidNights.length) {
    box.addSeparatorComponents(line()).addTextDisplayComponents(text(POST_TEXT.comingUp));
    for (const night of s.raidNights) {
      if (night.cancelled || !nightExpectsPeople(night)) box.addTextDisplayComponents(text(nightLines(night, s.timezone)));
      else box.addSectionComponents(section(night, POST_IDS.out(night.id), POST_TEXT.callOut, icons.out()));
    }
  }
  if (s.offNights.length) {
    box.addSeparatorComponents(line()).addTextDisplayComponents(text(POST_TEXT.offNights));
    for (const night of s.offNights) {
      if (night.cancelled || !nightExpectsPeople(night)) box.addTextDisplayComponents(text(nightLines(night, s.timezone)));
      else box.addSectionComponents(section(night, POST_IDS.signUp(night.id), POST_TEXT.signUp, icons.signUp()));
    }
  }
  box
    .addSeparatorComponents(line())
    .addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(POST_TEXT.further)).setButtonAccessory(button(POST_IDS.future(s.teamId), POST_TEXT.future, icons.future(), ButtonStyle.Primary)))
    .addSeparatorComponents(line())
    .addTextDisplayComponents(text(POST_TEXT.footer));
  const foot = new ActionRowBuilder<ButtonBuilder>().addComponents(button(POST_IDS.help, POST_TEXT.howItWorks, icons.help()));
  // The site's links only while raiders can sign in there (the coordinator, 2026-12-30): until then they'd reach a closed page.
  if (site && featureOn("raidersOnSite")) foot.addComponents(link(site, POST_TEXT.openSite));
  box.addActionRowComponents(foot);
  return { flags: MessageFlags.IsComponentsV2, components: [box], allowedMentions: { parse: [] } };
}

/** What a payload draws, to skip edits that change nothing. */
export const payloadKey = (p: PostPayload) => JSON.stringify(p.components.map((c) => c.toJSON()));

/** A team's post, drawn from core's state and its counted places. */
export async function postFor(teamId: string): Promise<{ state: SchedulePostState; payload: PostPayload } | { state: undefined }> {
  const state = await schedulePostState(teamId);
  if (!state) return { state };
  const people = await countedPlaces(teamId, state.guildId);
  return { state, payload: drawSchedulePost(state, people) };
}

// ---------------------------------------------------------------- redraws, batched per team

const timers = new Map<string, NodeJS.Timeout>();
const running = new Map<string, Promise<void>>();
const drawn = new Map<string, string>();
/** Lookups of which teams a change touches, still running (tests wait for them). */
const looking = new Set<Promise<unknown>>();
const track = <T>(p: Promise<T>): Promise<T> => {
  looking.add(p);
  void p.finally(() => looking.delete(p)).catch(() => undefined);
  return p;
};

interface Editable {
  guildId?: string;
  messages: { fetch(id: string): Promise<{ edit(p: unknown): Promise<unknown>; delete?(): Promise<unknown> }> };
}

async function redraw(client: Client, teamId: string): Promise<void> {
  const drawnNow = await postFor(teamId);
  if (!drawnNow.state) return sayRemoved(client, teamId);
  const { state, payload } = drawnNow;
  if (!state.channelId || !state.messageId) return;
  const key = `${state.messageId}:${payloadKey(payload)}`;
  if (drawn.get(teamId) === key) return;
  const channel = (await client.channels.fetch(state.channelId).catch(() => null)) as unknown as Editable | null;
  // The channel must be in the team's own guild's server, as when it was posted.
  if (!channel || !("messages" in channel) || channel.guildId !== state.serverId) return;
  const message = await channel.messages.fetch(state.messageId).catch((err: unknown) => {
    // Deleted by hand (Unknown Message): stop trying until it's posted again.
    if (err && typeof err === "object" && "code" in err && err.code === 10008) void forgetSchedulePost(teamId, state.messageId!);
    return null;
  });
  if (!message) return;
  try {
    await message.edit(payload);
  } catch (err) {
    // A post from before the redesign can't become a Components V2 message:
    // delete it and forget it, so the sweep posts the new one.
    console.error(`Schedule post edit failed, reposting: ${err instanceof Error ? err.name : typeof err}`);
    await message.delete?.().catch(() => undefined);
    await forgetSchedulePost(teamId, state.messageId);
    drawn.delete(teamId);
    return;
  }
  drawn.set(teamId, key);
}

/** A removed team's post says so, without its button, once; then it's forgotten. */
async function sayRemoved(client: Client, teamId: string): Promise<void> {
  const gone = await removedTeamPost(teamId);
  if (!gone) return;
  const channel = (await client.channels.fetch(gone.channelId).catch(() => null)) as unknown as Editable | null;
  if (channel && "messages" in channel && channel.guildId === gone.serverId) {
    const message = await channel.messages.fetch(gone.messageId).catch(() => null);
    await message?.edit({ content: POST_TEXT.removed(gone.teamName), components: [], allowedMentions: { parse: [] } });
  }
  await forgetSchedulePost(teamId, gone.messageId);
  drawn.delete(teamId);
}

/** Queues one redraw of a team's post: changes within REDRAW_MS make one edit, one team at a time. */
export function queueRedraw(client: Client, teamId: string, delay = REDRAW_MS): void {
  if (timers.has(teamId)) return;
  timers.set(
    teamId,
    setTimeout(() => {
      timers.delete(teamId);
      const prior = running.get(teamId) ?? Promise.resolve();
      const next = prior
        .then(() => redraw(client, teamId))
        .catch((err: unknown) => console.error(`Schedule post redraw failed: ${err instanceof Error ? err.name : typeof err}`));
      running.set(teamId, next);
      void next.finally(() => {
        if (running.get(teamId) === next) running.delete(teamId);
      });
    }, delay),
  );
}

/** Waits for every queued redraw (tests): runs pending timers now. */
export async function schedulePostsIdle(): Promise<void> {
  await new Promise((r) => setTimeout(r, 10)); // announcements run on the next tick
  while (timers.size || running.size || looking.size) {
    await Promise.all([...looking]);
    await new Promise((r) => setTimeout(r, 10));
    await Promise.all([...running.values()]);
  }
}

/** Forgets what was drawn (tests). */
export function resetSchedulePosts(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  running.clear();
  drawn.clear();
}

/** Remembers what a fresh post holds, so the first redraw doesn't edit it for nothing. */
export function rememberPosted(teamId: string, messageId: string, key: string): void {
  drawn.set(teamId, `${messageId}:${key}`);
}

/** Follows every change in a guild with a posted team, and redraws every post now and then. Returns a stop. */
export function startSchedulePosts(client: Client, delay = REDRAW_MS): () => void {
  const stop = onChange((event) => {
    if (event.kind !== "record" || !event.guildId) return;
    return track(postedTeams(event.guildId).then((ids) => ids.forEach((id) => queueRedraw(client, id, delay))));
  });
  const tick = () => track(postedTeams()).then((ids) => ids.forEach((id) => queueRedraw(client, id, delay)), (err) => console.error("Schedule post tick failed:", err));
  void tick();
  const interval = setInterval(tick, TICK_MS);
  return () => {
    stop();
    clearInterval(interval);
  };
}
