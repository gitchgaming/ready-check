import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  escapeMarkdown,
  type Client,
} from "discord.js";
import { featureOn } from "@ready-check/core/features.js";
import { onChange } from "@ready-check/core/changes.js";
import {
  LIMIT_ACTIONS,
  PEOPLE_ACTIONS,
  POST_ACTIONS,
  postedApprovalsOf,
  postedRequestsOf,
  forgetRequestPost,
  outcomeDelivered,
  recordRequestPost,
  requestForPost,
  requestsToRedraw,
  waitingOutcomes,
  type RequestForPost,
} from "@ready-check/core/joins.js";
import type { TeamMemberType } from "@ready-check/core/generated/prisma/client.js";
import { CLASS_LABELS, specLabel } from "../commands/join.js";
import { mentionFor } from "./ghostGuard.js";
import { freelancerTeamsNotice } from "@ready-check/core/freelancers.js";
import { listNames } from "./words.js";

// E4: each join request's post in the guild's officer channel, and the
// outcome for the person (a DM, or a notice on their next new reply).
// Every draw reads the request's current state (requestForPost, the system
// job join.notify), never the event, and post work is serialised per
// request in-process, so the listener and the boot sweep at once give one
// post. The contract is /mnt/project-files/rework/e4-approve-contract.md.

export const REQ_PREFIX = "rc-req:";
const NO_PINGS = { parse: [] as never[] };
const NOTE_LINES = 5;
const HOUR = 60 * 60 * 1000;
/** Discord's "Unknown Message". */
const UNKNOWN_MESSAGE = 10008;

export const TYPE_LABELS: Record<TeamMemberType, string> = { RAIDER: "Raider", TRIAL: "Trial", FREE_LANCER: "Freelancer" };

const ts = (d: Date, style = "R") => `<t:${Math.floor(d.getTime() / 1000)}:${style}>`;

/** A button or form id for this request: rc-req:<action>:<memberId>:<requestedAt ms>. */
export const reqId = (action: string, r: { memberId: string; requestedAt: Date }) =>
  `${REQ_PREFIX}${action}:${r.memberId}:${r.requestedAt.getTime()}`;

/**
 * One line someone typed (a note, a reason, a name), escaped so nothing in it
 * formats: besides escapeMarkdown's defaults, headings and lists; every `[`
 * and `]`, so no masked link forms (a `[Verify](https://…)` under the bot's
 * name is a phishing link; escapeMarkdown's maskedLink option escapes only
 * the first on a line); and a leading `-#`, which no option covers.
 */
export function escapeNote(line: string): string {
  const escaped = escapeMarkdown(line, { heading: true, bulletedList: true, numberedList: true });
  return escaped.replace(/[[\]]/g, "\\$&").replace(/^(\s*)-#/, "$1\\-#");
}

/** A name (guild, team, character, display name, username), escaped as a note line is. */
export const escapeName = (name: string): string => escapeNote(name.replace(/\n/g, " "));

/** The note, escaped, at most 5 lines, as a quote. */
function noteLines(note: string): string {
  const lines = note.split("\n");
  const shown = lines.slice(0, NOTE_LINES).map((l) => `> ${escapeNote(l)}`);
  if (lines.length > NOTE_LINES) shown.push("> …");
  return `Note:\n${shown.join("\n")}`;
}

/** A person on the post: a mention, or a ghost's escaped name. */
const named = (p: { discordId: string; displayName: string }) => mentionFor({ discordId: p.discordId, displayName: escapeName(p.displayName) });

/** Where they'll be, for the decision line and the DM: "Trial on Main Raid" or "Trial". */
const placeText = (r: RequestForPost) =>
  r.decidedType
    ? `${TYPE_LABELS[r.decidedType]}${r.decidedTeam ? ` on ${escapeName(r.decidedTeam.name)}` : ""}${
        r.decidedType === "FREE_LANCER"
          ? r.decidedLimit && r.decidedLimit.length === 0
            ? " · teams to be decided"
            : ` for ${r.decidedLimit ? `${listNames(r.decidedLimit.map(escapeName))} only` : "any team"}`
          : ""
      }`
    : "";

/** The decision line under the request, or undefined while it's waiting. */
function decisionLine(r: RequestForPost, dmFailed: boolean): string | undefined {
  let line: string;
  if (r.status === "PENDING") return undefined;
  // Someone approved who has since left or was removed: the post keeps its decision.
  const status = r.status === "LEFT" && r.decidedType ? "APPROVED" : r.status;
  // A Freelancer belongs to the guild, so "team to be decided" is only for Raiders and Trials.
  const where = r.decidedTeam || r.decidedType === "FREE_LANCER" ? placeText(r) : `${placeText(r)} · team to be decided`;
  if (status === "APPROVED" && r.auto) line = `**Approved automatically** · ${where}`;
  else if (status === "APPROVED") {
    line = `**Approved** by ${r.decidedBy ? named(r.decidedBy) : "an officer"} · ${where}`;
  } else if (r.status === "DECLINED") line = `**Declined** by ${r.decidedBy ? named(r.decidedBy) : "an officer"}`;
  else if (r.status === "WITHDRAWN") line = "**They withdrew their request.**";
  else if (r.status === "LEFT" && r.removedBy) line = `**Removed from the guild** by ${named(r.removedBy)}`;
  else line = "**No longer waiting**";
  if (dmFailed) line += "\n-# They couldn't be reached by DM.";
  return line;
}

export interface DrawOptions {
  /** The member's server join date, from the cache (never for a ghost). */
  joinedAt?: Date | null;
  /** The decision's DM didn't go. */
  dmFailed?: boolean;
}

/** What a post says once its person is forgotten: no name, note or character, and no buttons. */
export const FORGOTTEN_POST = "**This request is no longer waiting.** The person's details were removed.";

/** The officers' post for one request, drawn from its current state. */
export function drawPost(r: RequestForPost, options: DrawOptions = {}) {
  if (r.forgotten) {
    const box = new ContainerBuilder().addTextDisplayComponents((t) => t.setContent(`## Join request · ${escapeName(r.guildName)}\n${FORGOTTEN_POST}`));
    return { components: [box], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: NO_PINGS };
  }
  const lines = [`## Join request · ${escapeName(r.guildName)}`];
  const many = r.characters.length > 1;
  r.characters.forEach((c, i) => {
    const cls = CLASS_LABELS[c.class as keyof typeof CLASS_LABELS] ?? c.class;
    const name = `**${escapeName(`${c.firstName} ${c.lastName}`)}**, ${cls}`;
    if (many) {
      lines.push(`${name}${i === 0 ? " (main)" : ""}${c.main ? ` · ${c.main}` : ""}`);
    } else {
      lines.push(name);
      const specs = [c.main && `${c.main} (main)`, c.off && `${c.off} (off-spec)`].filter(Boolean);
      if (specs.length) lines.push(specs.join(", "));
    }
  });
  // Asked as Raider or Freelancer: only a choice while Freelancers are on.
  if (featureOn("freelancers")) lines.push(`Wants to join as: ${r.commitment === "EVERY_RAID" ? "Raider" : "Freelancer"}`);
  if (r.note) lines.push(noteLines(r.note));
  const since = !r.isTest && options.joinedAt ? ` · in the server since ${ts(options.joinedAt)}` : "";
  lines.push(`Discord: ${named(r)}${since}`);

  const box = new ContainerBuilder().addTextDisplayComponents((t) => t.setContent(lines.join("\n")));
  const decided = decisionLine(r, options.dmFailed ?? false);
  if (decided) box.addTextDisplayComponents((t) => t.setContent(decided));
  else {
    box.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(reqId("approve", r)).setLabel("Approve").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(reqId("decline", r)).setLabel("Decline").setStyle(ButtonStyle.Danger),
      ),
    );
  }
  return { components: [box], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: NO_PINGS };
}

/** What an old post says once its person asked again: the new request has its own post. */
export function replacedPost() {
  const box = new ContainerBuilder().addTextDisplayComponents((t) =>
    t.setContent("**This request was replaced by a newer one.** It has its own post."),
  );
  return { components: [box], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: NO_PINGS };
}

/** The outcome, as the person reads it (a DM, or the notice on their next reply). */
export function outcomeText(r: RequestForPost): string | undefined {
  const guild = `**${escapeName(r.guildName)}**`;
  if (r.status === "APPROVED") {
    const where = r.decidedTeam
      ? `You're in ${guild}. An officer placed you as a ${placeText(r)}.`
      : r.decidedType === "FREE_LANCER"
        ? r.decidedLimit && r.decidedLimit.length === 0
          ? `You're in ${guild} as a Freelancer. An officer will pick your teams soon.`
          : r.decidedLimit
          ? `You're in ${guild} as a Freelancer. You can sign up for ${listNames(r.decidedLimit.map(escapeName))}.`
          : `You're in ${guild} as a Freelancer. You can sign up for any of the guild's teams.`
        : `You're in ${guild}${r.decidedType ? ` as a ${TYPE_LABELS[r.decidedType]}` : ""}. An officer will place you on a team soon.`;
    // While alts are switched off, there's nothing to add: no alts line.
    return `${where}\nSay hi in the server${featureOn("alts") ? ", and add your alts with /profile (coming soon)" : ""}.`;
  }
  if (r.status === "DECLINED") {
    const lines = [`Your request to join ${guild} was declined.`];
    if (r.reason) lines.push(`Reason: ${r.reason.split("\n").map(escapeNote).join("\n")}`);
    const again = r.mayAskAgainAt && r.mayAskAgainAt.getTime() > Date.now() ? ts(r.mayAskAgainAt) : undefined;
    lines.push(again ? `You can ask again ${again}.` : "You can ask again any time.");
    return lines.join("\n");
  }
  return undefined;
}

const outcomeBox = (text: string) => new ContainerBuilder().addTextDisplayComponents((t) => t.setContent(text));

// ---------------------------------------------------------------- posting

/** DMs that didn't go, by request and decision time, so redraws keep the post's line. */
const failedDms = new Set<string>();
const dmKey = (r: RequestForPost) => `${r.memberId}:${r.decidedAt?.getTime()}`;
const dmFailed = (r: RequestForPost) =>
  r.outcomeUnseen && !r.isTest && r.decidedBy !== null && r.decidedAt !== null &&
  (failedDms.has(dmKey(r)) || Date.now() - r.decidedAt.getTime() > 5 * 60 * 1000);

/** Post work per request, one at a time, in order (a promise chain per id). */
const queues = new Map<string, Promise<void>>();

function enqueue(memberId: string, work: () => Promise<void>): Promise<void> {
  const next = (queues.get(memberId) ?? Promise.resolve()).then(work).catch((err: unknown) => {
    console.error(`Join post work failed: ${err instanceof Error ? err.name : typeof err}`);
  });
  queues.set(memberId, next);
  void next.finally(() => {
    if (queues.get(memberId) === next) queues.delete(memberId);
  });
  return next;
}

/** Waits for every queued post (tests). */
export async function joinPostsIdle(): Promise<void> {
  while (queues.size) await Promise.all([...queues.values()]);
}

/** Forgets failed DMs (tests). */
export function resetJoinPosts(): void {
  failedDms.clear();
  lastDrawn.clear();
}

/**
 * What each post was last drawn as, by message id, so a redraw that would
 * change nothing (a losing press redrawing after the winner's decision, E6.3)
 * edits nothing. Forgotten on restart, when the next redraw edits once; a
 * post that's deleted or replaced is forgotten at once, and the map keeps at
 * most DRAWN_MAX posts, oldest drawn forgotten first, so it never grows
 * without end. A decided post stays until then: the losing press redraws it.
 */
const lastDrawn = new Map<string, string>();
const DRAWN_MAX = 2000;

function rememberDrawn(messageId: string, drawn: string): void {
  lastDrawn.delete(messageId);
  lastDrawn.set(messageId, drawn);
  while (lastDrawn.size > DRAWN_MAX) lastDrawn.delete(lastDrawn.keys().next().value!);
}

/** Records what a button's own `update` drew on a post, so the announcement's redraw doesn't edit it again. */
export function noteDrawn(messageId: string, payload: unknown): void {
  rememberDrawn(messageId, JSON.stringify(payload));
}

/** Forgets a post that was deleted or replaced. */
export function forgetDrawn(messageId: string): void {
  lastDrawn.delete(messageId);
}

/** How many posts are remembered (tests). */
export function drawnCount(): number {
  return lastDrawn.size;
}

type Sendable = {
  id: string;
  guildId?: string | null;
  send(payload: unknown): Promise<{ id: string; delete(): Promise<unknown> }>;
  messages: { fetch(id: string): Promise<{ edit(payload: unknown): Promise<unknown> }> };
};

async function sendableChannel(client: Client, channelId: string): Promise<Sendable | undefined> {
  const channel = (await client.channels.fetch(channelId).catch(() => null)) as unknown;
  if (!channel || typeof channel !== "object" || !("send" in channel) || !("messages" in channel)) return undefined;
  return channel as Sendable;
}

const joinedAt = (client: Client, r: RequestForPost): Date | null =>
  r.isTest || r.forgotten ? null : (client.guilds.cache.get(r.serverId)?.members.cache.get(r.discordId)?.joinedAt ?? null);

const discordCode = (err: unknown): unknown => (err && typeof err === "object" && "code" in err ? err.code : undefined);

/** Tells the person the outcome by DM, once; a ghost never gets one. */
async function sendOutcome(client: Client, r: RequestForPost): Promise<void> {
  if (r.isTest || r.forgotten || !r.outcomeUnseen || !r.decidedAt || r.auto) return;
  const text = outcomeText(r);
  if (!text) return;
  try {
    const user = await client.users.fetch(r.discordId);
    await user.send({ components: [outcomeBox(text)], flags: MessageFlags.IsComponentsV2, allowedMentions: NO_PINGS });
    await outcomeDelivered(r.memberId, r.decidedAt);
  } catch {
    failedDms.add(dmKey(r));
    console.warn("A join outcome couldn't be sent by DM; it waits for their next reply.");
  }
}

/** "You can now sign up for Main Raid only in Ascend." after Pick their teams; a ghost never gets one, and a failed DM only logs. */
export function teamsPickedText(guildName: string, teams: string[] | null): string {
  const guild = `**${escapeName(guildName)}**`;
  return teams ? `You can now sign up for ${listNames(teams.map(escapeName))} in ${guild}.` : `You can now sign up for any of ${guild}'s teams.`;
}

async function sendTeamsPicked(client: Client, guildFreelancerId: string): Promise<void> {
  const n = await freelancerTeamsNotice(guildFreelancerId);
  if (!n || n.isTest || (n.teams && n.teams.length === 0)) return;
  try {
    const user = await client.users.fetch(n.discordId);
    await user.send({ components: [outcomeBox(teamsPickedText(n.guildName, n.teams))], flags: MessageFlags.IsComponentsV2, allowedMentions: NO_PINGS });
  } catch {
    console.warn("A Freelancer's picked teams couldn't be sent by DM.");
  }
}

/** Brings one request's post up to date (posting it, if it has none and should), and DMs a decision. */
async function sync(client: Client, memberId: string, notify: boolean): Promise<void> {
  let r = await requestForPost(memberId);
  if (!r) return;
  if (notify) {
    await sendOutcome(client, r);
    r = (await requestForPost(memberId)) ?? r;
  }
  const payload = drawPost(r, { joinedAt: joinedAt(client, r), dmFailed: dmFailed(r) });

  if (r.requestMessageId && r.requestChannelId) {
    const channel = await sendableChannel(client, r.requestChannelId);
    if (channel) {
      try {
        // Fetched even when unchanged, so a deleted post is found and posted again.
        const message = await channel.messages.fetch(r.requestMessageId);
        const drawn = JSON.stringify(payload);
        if (lastDrawn.get(r.requestMessageId) === drawn) return;
        await message.edit(payload);
        rememberDrawn(r.requestMessageId, drawn);
        return;
      } catch (err) {
        if (discordCode(err) !== UNKNOWN_MESSAGE) throw err;
      }
    }
    // The post is gone (deleted, or its channel): forget it, and post again while it waits.
    forgetDrawn(r.requestMessageId);
    await forgetRequestPost(r.memberId, r.requestMessageId);
    if (r.status !== "PENDING") return;
  }

  const fresh = r.status === "PENDING" || (r.status === "APPROVED" && r.auto) || (r.status !== "WITHDRAWN" && Date.now() - r.requestedAt.getTime() < HOUR);
  if (!fresh || !r.alertsChannelId) return;
  const channel = await sendableChannel(client, r.alertsChannelId);
  // The channel must be the guild's own server's (security): else nothing is posted.
  if (!channel || channel.guildId !== r.serverId) {
    console.warn("A join request wasn't posted: the officer channel is missing or not in the guild's server.");
    return;
  }
  const message = await channel.send(payload);
  rememberDrawn(message.id, JSON.stringify(payload));
  if (!(await recordRequestPost(r.memberId, r.requestedAt, channel.id, message.id))) {
    // Another post won, or the request was replaced meanwhile: one post only.
    forgetDrawn(message.id);
    await message.delete().catch(() => undefined);
  }
}

/** Queues a redraw of one request's post (a stale press, a refused decision). */
export function redrawPost(client: Client, memberId: string): Promise<void> {
  return enqueue(memberId, () => sync(client, memberId, false));
}

/** A request's post as it stands now, for a form's `update` of the post; undefined if it's gone. */
export async function currentPost(client: Client, memberId: string) {
  const r = await requestForPost(memberId);
  return r ? drawPost(r, { joinedAt: joinedAt(client, r), dmFailed: dmFailed(r) }) : undefined;
}

/** The request's guild and who asked, for a press's checks and the forms' titles. */
export async function requestSummary(memberId: string) {
  const r = await requestForPost(memberId);
  if (!r) return undefined;
  const main = r.characters[0];
  return {
    guildId: r.guildId,
    guildName: r.guildName,
    serverId: r.serverId,
    isTest: r.isTest,
    status: r.status,
    commitment: r.commitment,
    requestedAt: r.requestedAt,
    name: main ? `${main.firstName} ${main.lastName}` : r.displayName,
  };
}

/** Follows every request change; returns a function that stops. */
export function startJoinPosts(client: Client): () => void {
  return onChange((event) => {
    if (event.kind !== "record") return;
    if ((LIMIT_ACTIONS as readonly string[]).includes(event.action) && event.guildId) {
      const guildId = event.guildId;
      const places = event.targetIds;
      return enqueue(`limits:${guildId}`, async () => {
        for (const id of await postedApprovalsOf(guildId, places)) await enqueue(id, () => sync(client, id, false));
        for (const id of places) await sendTeamsPicked(client, id);
      });
    }
    if ((PEOPLE_ACTIONS as readonly string[]).includes(event.action) && event.guildId) {
      // One after another, so removing many people edits their posts at a pace Discord's limits allow.
      const guildId = event.guildId;
      const people = event.targetIds;
      return enqueue(`people:${guildId}`, async () => {
        for (const id of await postedRequestsOf(guildId, people)) await enqueue(id, () => sync(client, id, false));
      });
    }
    if (!(POST_ACTIONS as readonly string[]).includes(event.action)) return;
    const memberId = event.targetIds[0];
    if (!memberId) return;
    const notify = event.action === "join.approve" || event.action === "join.decline";
    return enqueue(memberId, () => sync(client, memberId, notify));
  });
}

/** Once a server's cache is warm: posts its waiting requests that have no post, and redraws the last day's decisions. */
export async function sweepJoinPosts(client: Client, serverId: string): Promise<void> {
  // notify: a decision whose DM a restart cut off is sent now (sendOutcome
  // only sends while the outcome is unseen, and the post's line still shows
  // if it fails again).
  const ids = await requestsToRedraw(serverId);
  await Promise.all(ids.map((id) => enqueue(id, () => sync(client, id, true))));
}

// ---------------------------------------------------------------- the notice on the next reply

/**
 * The person's outcomes that no DM delivered, as containers for the top of
 * their next new reply, and a function to call once that reply was sent.
 */
export async function outcomeNotices(discordId: string): Promise<{ boxes: ContainerBuilder[]; delivered: () => Promise<void> } | undefined> {
  const ids = await waitingOutcomes(discordId);
  if (ids.length === 0) return undefined;
  const shown: RequestForPost[] = [];
  for (const id of ids) {
    const r = await requestForPost(id);
    if (r && r.decidedAt && outcomeText(r)) shown.push(r);
  }
  if (shown.length === 0) return undefined;
  return {
    boxes: shown.map((r) => outcomeBox(outcomeText(r)!)),
    delivered: async () => {
      for (const r of shown) await outcomeDelivered(r.memberId, r.decidedAt!);
    },
  };
}
