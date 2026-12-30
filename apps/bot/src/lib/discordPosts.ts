import type { Client } from "discord.js";
import { onChange } from "@ready-check/core/changes.js";
import {
  dropRetiredPost,
  forgetJoinPost,
  postsToKeep,
  schedulePostsBelowJoin,
  recordBotJoinPost,
  recordBotSchedulePost,
  retiredPosts,
  type JoinPostToKeep,
  type SchedulePostToMake,
} from "@ready-check/core/discordPosts.js";
import { joinPost } from "../commands/join.js";
import { payloadKey, postFor, rememberPosted, TICK_MS } from "./schedulePosts.js";

// Discord posts: the bot posts by itself where officers chose on the site.
// A team's schedule post with a channel and no message is posted (then
// schedulePosts.ts keeps it up to date); the guild's Ask to join post is
// posted, and redrawn when its message changes; an old post whose channel
// was changed is deleted. Every sweep runs one at a time, from core's
// records, on a change in a guild and every TICK_MS, so a restart catches
// up. A channel must be in the guild's own server; failures only log.

interface Postable {
  guildId?: string;
  send(payload: unknown): Promise<{ id: string; delete(): Promise<unknown> }>;
  messages: { fetch(id: string): Promise<{ edit(p: unknown): Promise<unknown>; delete(): Promise<unknown> }> };
}

/** What each Ask to join post last held, so an unchanged one isn't edited. */
const drawnJoin = new Map<string, string>();
let queue: Promise<void> = Promise.resolve();

async function channelIn(client: Client, channelId: string, serverId: string): Promise<Postable | null> {
  const channel = (await client.channels.fetch(channelId).catch(() => null)) as unknown as Postable | null;
  if (!channel || !("send" in channel) || typeof channel.send !== "function" || !("messages" in channel)) return null;
  return channel.guildId === serverId ? channel : null;
}

const isUnknownMessage = (err: unknown) => !!err && typeof err === "object" && "code" in err && err.code === 10008;

async function makeSchedulePost(client: Client, post: SchedulePostToMake): Promise<void> {
  const channel = await channelIn(client, post.channelId, post.serverId);
  if (!channel) return;
  const drawn = await postFor(post.teamId);
  if (!drawn.state) return;
  const sent = await channel.send(drawn.payload);
  if (await recordBotSchedulePost(post.teamId, post.channelId, sent.id)) rememberPosted(post.teamId, sent.id, payloadKey(drawn.payload));
  else await sent.delete().catch(() => undefined); // the channel changed meanwhile
}

async function keepJoinPost(client: Client, post: JoinPostToKeep, check: boolean): Promise<void> {
  const payload = joinPost({ id: post.guildId, name: post.guildName }, post.message ?? undefined);
  const key = JSON.stringify(payload.components.map((c) => c.toJSON()));
  const same = !!post.messageId && drawnJoin.get(post.guildId) === `${post.messageId}:${key}`;
  // Unchanged: skipped, except on the tick, which fetches it so one deleted by hand is posted again (QA).
  if (same && !check) return;
  const channel = await channelIn(client, post.channelId, post.serverId);
  if (!channel) return;
  if (post.messageId) {
    let gone = false;
    const message = await channel.messages.fetch(post.messageId).catch((err: unknown) => {
      gone = isUnknownMessage(err);
      return null;
    });
    // Deleted by hand: forgotten, then posted again in this same round (QA).
    if (gone) await forgetJoinPost(post.guildId, post.messageId);
    else {
      if (!message || same) return;
      await message.edit(payload);
      drawnJoin.set(post.guildId, `${post.messageId}:${key}`);
      return;
    }
  }
  const sent = await channel.send(payload);
  if (await recordBotJoinPost(post.guildId, post.channelId, sent.id)) drawnJoin.set(post.guildId, `${sent.id}:${key}`);
  else await sent.delete().catch(() => undefined);
}

async function deleteRetired(client: Client): Promise<void> {
  for (const old of await retiredPosts()) {
    const channel = await channelIn(client, old.channelId, old.serverId);
    const message = await channel?.messages.fetch(old.messageId).catch(() => null);
    await message?.delete().catch(() => undefined);
    await dropRetiredPost(old.id);
  }
}

async function sweep(client: Client, guildId?: string, check = false): Promise<void> {
  await deleteRetired(client);
  const posts = await postsToKeep(guildId);
  // Join posts first, then any schedule post left above one moves below it, then schedule posts.
  for (const post of posts.filter((p) => p.kind === "join")) await keep(client, post, check);
  if (await schedulePostsBelowJoin(guildId)) await deleteRetired(client);
  for (const post of await postsToKeep(guildId)) if (post.kind === "schedule") await keep(client, post);
}

async function keep(client: Client, post: SchedulePostToMake | JoinPostToKeep, check = false): Promise<void> {
  try {
    if (post.kind === "schedule") await makeSchedulePost(client, post);
    else await keepJoinPost(client, post, check);
  } catch (err) {
    console.error(`Discord post (${post.kind}) failed: ${err instanceof Error ? err.name : typeof err}`);
  }
}

/** Queues a sweep after the ones before it. */
export function queueSweep(client: Client, guildId?: string, check = false): Promise<void> {
  queue = queue.then(() => sweep(client, guildId, check)).catch((err: unknown) => console.error("Discord posts sweep failed:", err instanceof Error ? err.name : typeof err));
  return queue;
}

/** Waits for queued sweeps (tests). */
export const discordPostsIdle = async () => {
  await new Promise((r) => setTimeout(r, 10)); // announcements run on the next tick
  await queue;
};

/** Forgets what was drawn (tests). */
export function resetDiscordPosts(): void {
  drawnJoin.clear();
  queue = Promise.resolve();
}

/** Sweeps on every change in a guild and every TICK_MS. Returns a stop. */
export function startDiscordPosts(client: Client): () => void {
  const stop = onChange((event) => {
    if (event.kind !== "record" || !event.guildId) return;
    void queueSweep(client, event.guildId);
  });
  void queueSweep(client);
  const interval = setInterval(() => void queueSweep(client, undefined, true), TICK_MS);
  return () => {
    stop();
    clearInterval(interval);
  };
}
