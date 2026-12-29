import { ActionRowBuilder, ButtonBuilder, ButtonStyle, type Client } from "discord.js";
import { onChange } from "@ready-check/core/changes.js";
import { raidNames } from "@ready-check/core/raidInstances.js";
import { discordTime, raidTime } from "@ready-check/core/time.js";
import { forgetSchedulePost, nightExpectsPeople, postedTeams, removedTeamPost, schedulePostState, type PostNight, type SchedulePostState } from "@ready-check/core/raidNights.js";

// Piece 5: each team's schedule post (its channel is chosen on the site), with Next Up and
// Coming Up. It names nobody, only counts, so no ghost or forgotten person
// can show. Redraws are batched per team: a burst of changes waits
// REDRAW_MS and makes one edit, and an edit that wouldn't change the text
// is skipped. Every change in the team's guild (roster, nights, raids) and
// a timer (so Next Up moves on once a night has passed) redraw it.

export const REDRAW_MS = 2000;
/** How often every post is redrawn anyway, so Next Up moves on as nights pass. Unchanged posts aren't edited. */
export const TICK_MS = 10 * 60 * 1000;

export const POST_TEXT = {
  title: (team: string) => `## ${team}: raid schedule`,
  nextUp: "### Next up",
  comingUp: "### Coming up",
  nothing: "No raid nights coming up yet. Officers add them on the website.",
  noRaids: "No raids planned",
  cancelled: "Cancelled",
  offNight: "Off-night raid · opt-in",
  movedFrom: (at: string) => `Moved from ${at}`,
  when: (start: string, end: string) => `${start} to ${end}`,
  signedUp: (n: number) => (n === 1 ? "1 signed up" : `${n} signed up`),
  inLine: (raiders: number, trials: number, out: number) =>
    raiders + trials + out === 0 ? "Nobody on the team yet." : `${plural(raiders, "Raider")} and ${plural(trials, "Trial")} in${out ? ` · ${out} out` : ""}`,
  inShort: (n: number, out: number) => `${n} in${out ? `, ${out} out` : ""}`,
  yourZone: "-# Times are shown in your timezone.",
  footer:
    "-# Raid nights count for attendance: Raiders and Trials are in unless they call out. Off-night raids are opt-in and never do. Status calls you out of Next Up or back in, or signs you up for an off-night raid; /attendance covers every raid night, and /howitworks explains the rest.",
  status: "Status",
  removed: (team: string) => `## ${team}: raid schedule\nThis team was removed, so this schedule no longer updates.`,
} as const;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function raidsLine(n: PostNight): string {
  if (n.cancelled) return `**${POST_TEXT.cancelled}**`;
  if (n.raids.length === 0) return POST_TEXT.noRaids;
  return raidNames(n.raids).map(({ raid: r, label }) => (r.cancelled ? `~~${label}~~ (${POST_TEXT.cancelled.toLowerCase()})` : label)).join(" · ");
}

/** A night's tags after its time: an off-night raid says so; a raid night an officer moved says where from. */
function tags(n: PostNight): string {
  if (n.kind === "OFF_NIGHT") return ` · ${POST_TEXT.offNight}`;
  return n.movedFrom ? ` · ${POST_TEXT.movedFrom(raidTime(n.movedFrom))}` : "";
}

/** The post's text: every time a Discord timestamp, every state in words, nothing that pings. */
/** The post's one button: the person's own status for Next Up (interactions/attendance.ts). */
export const statusId = (teamId: string) => `rc-att:status:${teamId}`;

export function drawSchedulePost(s: SchedulePostState): { content: string; components: ActionRowBuilder<ButtonBuilder>[]; allowedMentions: { parse: [] } } {
  const lines = [POST_TEXT.title(s.teamName)];
  const people = s.raiders + s.trials;
  const outOf = (n: PostNight) => n.raidersOut + n.trialsOut;
  if (!s.next) lines.push(POST_TEXT.nothing);
  else {
    const n = s.next;
    lines.push(POST_TEXT.nextUp, `**${POST_TEXT.when(raidTime(n.startsAt), discordTime(n.endsAt, "t"))}** (${discordTime(n.startsAt, "R")})${tags(n)}`, raidsLine(n));
    // A night with no raids says only "No raids planned" (its raids line).
    if (nightExpectsPeople(n)) lines.push(n.kind === "OFF_NIGHT" ? POST_TEXT.signedUp(n.signedUp) : POST_TEXT.inLine(s.raiders - n.raidersOut, s.trials - n.trialsOut, outOf(n)));
  }
  if (s.coming.length) {
    lines.push(POST_TEXT.comingUp);
    for (const n of s.coming) {
      const count = !nightExpectsPeople(n) ? "" : ` · ${n.kind === "OFF_NIGHT" ? POST_TEXT.signedUp(n.signedUp) : POST_TEXT.inShort(people - outOf(n), outOf(n))}`;
      lines.push(`- ${POST_TEXT.when(raidTime(n.startsAt), discordTime(n.endsAt, "t"))}${tags(n)} · ${raidsLine(n)}${count}`);
    }
  }
  if (s.next) lines.push(POST_TEXT.yourZone);
  lines.push(POST_TEXT.footer);
  const content = lines.filter((l) => l !== "").join("\n");
  const components = [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(statusId(s.teamId)).setLabel(POST_TEXT.status).setStyle(ButtonStyle.Primary))];
  return { content: content.length > 2000 ? `${content.slice(0, 1990)}\n…` : content, components, allowedMentions: { parse: [] } };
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
  messages: { fetch(id: string): Promise<{ edit(p: unknown): Promise<unknown> }> };
}

async function redraw(client: Client, teamId: string): Promise<void> {
  const state = await schedulePostState(teamId);
  if (!state) return sayRemoved(client, teamId);
  if (!state.channelId || !state.messageId) return;
  const payload = drawSchedulePost(state);
  const key = `${state.messageId}:${payload.content}`;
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
  await message.edit(payload);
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
export function rememberPosted(teamId: string, messageId: string, content: string): void {
  drawn.set(teamId, `${messageId}:${content}`);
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
