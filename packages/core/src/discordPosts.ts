import { prisma } from "./db.js";
import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import type { Tx } from "./audit.js";
import { cleanParagraph } from "./guilds.js";
import { audited, lockGuildShare, NothingToChange } from "./teams.js";
import { lockTeamShare, RaidRefused } from "./raidNights.js";

// Discord posts: the bot keeps each team's schedule post and the guild's
// Ask to join post by itself. An officer only chooses where (on the site's
// setup), and for the Ask to join post an optional message. A chosen
// channel with no message yet is posted by the bot (lib/discordPosts.ts);
// a changed channel retires the old post, which the bot deletes. Which
// channels may be chosen is the site's to check, since only its directory
// knows channels and the bot's permissions in them.

export const JOIN_MESSAGE_MAX = 1000;
const SNOWFLAKE = /^\d{17,20}$/;

/** A channel id, or null for none; anything else is bad_input. */
function cleanChannel(raw: unknown): string | null {
  if (raw === null) return null;
  if (typeof raw !== "string" || !SNOWFLAKE.test(raw)) throw new RaidRefused("bad_input");
  return raw;
}

/** The officers' message on the Ask to join post: markdown, newlines, no hidden characters; empty means none. */
export function cleanJoinMessage(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") throw new RaidRefused("bad_input");
  const text = cleanParagraph(raw, JOIN_MESSAGE_MAX);
  if (text === null) throw new RaidRefused("bad_input");
  return text ?? null;
}

async function retire(tx: Tx, serverId: string, channelId: string | null, messageId: string | null): Promise<void> {
  if (channelId && messageId) await tx.retiredPost.create({ data: { serverId, channelId, messageId } });
}

/** Where a team's schedule post goes (raid.manage), or null for nowhere; a new channel retires the old post. */
export async function setSchedulePostChannel(directory: MemberDirectory, actor: Actor, input: { teamId: string; channelId: unknown }) {
  await authorize(directory, actor, "raid.manage", { teamId: input.teamId });
  const channelId = cleanChannel(input.channelId);
  return audited(actor, async (tx) => {
    const team = await lockTeamShare(tx, input.teamId);
    if (team.channelId === channelId) throw new NothingToChange(team);
    await tx.$queryRaw`SELECT "id" FROM "Team" WHERE "id" = ${team.id}::uuid FOR UPDATE`;
    const fresh = await tx.team.findUniqueOrThrow({ where: { id: team.id } });
    await retire(tx, team.guild.serverId, fresh.channelId, fresh.messageId);
    const saved = await tx.team.update({ where: { id: team.id }, data: { channelId, messageId: null, postedAt: null } });
    return {
      result: saved,
      entry: { action: "team.post", guildId: team.guildId, teamId: team.id, targetIds: [team.id], change: { after: { channel: channelId ? "set" : "none" } } },
    };
  });
}

/**
 * Where the guild's Ask to join post goes and its message (join.post,
 * officers). A new channel retires the old post; a new message alone is an
 * edit the bot makes. The message's words are in AuditText, never AuditLog.
 */
export async function setJoinPost(directory: MemberDirectory, actor: Actor, input: { guildId: string; channelId: unknown; message: unknown }) {
  await authorize(directory, actor, "join.post", { guildId: input.guildId });
  const channelId = cleanChannel(input.channelId);
  const message = cleanJoinMessage(input.message);
  return audited(actor, async (tx) => {
    await lockGuildShare(tx, input.guildId);
    await tx.$queryRaw`SELECT "id" FROM "Guild" WHERE "id" = ${input.guildId}::uuid FOR NO KEY UPDATE`;
    const guild = await tx.guild.findUniqueOrThrow({ where: { id: input.guildId } });
    if (guild.joinChannelId === channelId && guild.joinMessage === message) throw new NothingToChange(guild);
    const moved = guild.joinChannelId !== channelId;
    if (moved) await retire(tx, guild.serverId, guild.joinChannelId, guild.joinMessageId);
    const saved = await tx.guild.update({
      where: { id: guild.id },
      data: { joinChannelId: channelId, joinMessage: message, ...(moved ? { joinMessageId: null, joinPostedAt: null } : {}) },
    });
    return {
      result: saved,
      entry: {
        action: "guild.joinPost",
        guildId: guild.id,
        targetIds: [guild.id],
        change: { after: { channel: channelId ? "set" : "none", message: message ? "set" : "none" } },
        ...(message && message !== guild.joinMessage ? { texts: [{ kind: "joinMessage", text: message }] } : {}),
      },
    };
  });
}

/**
 * Settings' Repost: retires the team's schedule message (the sweep deletes
 * it) and the bot posts a new one at the bottom of the channel. Nothing to
 * do while none is posted yet.
 */
export async function repostSchedulePost(directory: MemberDirectory, actor: Actor, input: { teamId: string }) {
  await authorize(directory, actor, "raid.manage", { teamId: input.teamId });
  return audited(actor, async (tx) => {
    const team = await lockTeamShare(tx, input.teamId);
    await tx.$queryRaw`SELECT "id" FROM "Team" WHERE "id" = ${team.id}::uuid FOR UPDATE`;
    const fresh = await tx.team.findUniqueOrThrow({ where: { id: team.id } });
    if (!fresh.channelId || !fresh.messageId) throw new NothingToChange(fresh);
    await retire(tx, team.guild.serverId, fresh.channelId, fresh.messageId);
    const saved = await tx.team.update({ where: { id: team.id }, data: { messageId: null, postedAt: null } });
    return { result: saved, entry: { action: "team.repost", guildId: team.guildId, teamId: team.id, targetIds: [team.id] } };
  });
}

/** Repost for the guild's Ask to join post (join.post), on the same terms. */
export async function repostJoinPost(directory: MemberDirectory, actor: Actor, input: { guildId: string }) {
  await authorize(directory, actor, "join.post", { guildId: input.guildId });
  return audited(actor, async (tx) => {
    await lockGuildShare(tx, input.guildId);
    await tx.$queryRaw`SELECT "id" FROM "Guild" WHERE "id" = ${input.guildId}::uuid FOR NO KEY UPDATE`;
    const guild = await tx.guild.findUniqueOrThrow({ where: { id: input.guildId } });
    if (!guild.joinChannelId || !guild.joinMessageId) throw new NothingToChange(guild);
    await retire(tx, guild.serverId, guild.joinChannelId, guild.joinMessageId);
    const saved = await tx.guild.update({ where: { id: guild.id }, data: { joinMessageId: null, joinPostedAt: null } });
    return { result: saved, entry: { action: "guild.joinRepost", guildId: guild.id, targetIds: [guild.id] } };
  });
}

// ---------------------------------------------------------------- the bot's side (no actor: bookkeeping of its own posts)

export type SchedulePostToMake = { kind: "schedule"; teamId: string; serverId: string; channelId: string };
export type JoinPostToKeep = { kind: "join"; guildId: string; guildName: string; serverId: string; channelId: string; messageId: string | null; message: string | null };

/** Posts the bot owes: schedule posts with a channel and no message, and every chosen Ask to join post (to post or redraw). */
export async function postsToKeep(guildId?: string): Promise<(SchedulePostToMake | JoinPostToKeep)[]> {
  const teams = await prisma.team.findMany({
    where: { channelId: { not: null }, messageId: null, removedAt: null, ...(guildId ? { guildId } : {}) },
    select: { id: true, channelId: true, guild: { select: { serverId: true } } },
  });
  const guilds = await prisma.guild.findMany({
    where: { joinChannelId: { not: null }, ...(guildId ? { id: guildId } : {}) },
    select: { id: true, name: true, serverId: true, joinChannelId: true, joinMessageId: true, joinMessage: true },
  });
  // Join posts first, so in a shared channel the Ask to join post goes above.
  return [
    ...guilds.map((g) => ({
      kind: "join" as const,
      guildId: g.id,
      guildName: g.name,
      serverId: g.serverId,
      channelId: g.joinChannelId!,
      messageId: g.joinMessageId,
      message: g.joinMessage,
    })),
    ...teams.map((t) => ({ kind: "schedule" as const, teamId: t.id, serverId: t.guild.serverId, channelId: t.channelId! })),
  ];
}

/** Records the bot's new schedule post, only if that channel is still the chosen one and nothing is posted; false means delete it. */
export async function recordBotSchedulePost(teamId: string, channelId: string, messageId: string): Promise<boolean> {
  const { count } = await prisma.team.updateMany({ where: { id: teamId, channelId, messageId: null, removedAt: null }, data: { messageId, postedAt: new Date() } });
  return count === 1;
}

/** Records the bot's new Ask to join post, on the same terms. */
export async function recordBotJoinPost(guildId: string, channelId: string, messageId: string): Promise<boolean> {
  const { count } = await prisma.guild.updateMany({ where: { id: guildId, joinChannelId: channelId, joinMessageId: null }, data: { joinMessageId: messageId, joinPostedAt: new Date() } });
  return count === 1;
}

/** Forgets an Ask to join post deleted by hand, so the bot posts it again. Only if it's still that message. */
export async function forgetJoinPost(guildId: string, messageId: string): Promise<void> {
  await prisma.guild.updateMany({ where: { id: guildId, joinMessageId: messageId }, data: { joinMessageId: null, joinPostedAt: null } });
}

/**
 * The Ask to join post always sits above the schedule posts in a channel they
 * share (owner, 2026-12-30). Discord can't reorder messages, so a schedule
 * post older than the Join post there is retired (the bot deletes it, with no
 * ping) and the sweep posts it again below. Only when the order is wrong, so
 * ordinary redraws still edit in place. Nothing is lost: the post is drawn
 * from the records each time. Returns how many it retired.
 */
export async function schedulePostsBelowJoin(guildId?: string): Promise<number> {
  const guilds = await prisma.guild.findMany({
    where: { joinChannelId: { not: null }, joinMessageId: { not: null }, ...(guildId ? { id: guildId } : {}) },
    select: { serverId: true, joinChannelId: true, joinMessageId: true, teams: { where: { removedAt: null, messageId: { not: null } }, select: { id: true, channelId: true, messageId: true } } },
  });
  let moved = 0;
  for (const g of guilds) {
    for (const t of g.teams) {
      // Snowflakes count up with time: a smaller id was posted first.
      if (t.channelId !== g.joinChannelId || BigInt(t.messageId!) > BigInt(g.joinMessageId!)) continue;
      await prisma.$transaction(async (tx) => {
        const { count } = await tx.team.updateMany({ where: { id: t.id, channelId: t.channelId, messageId: t.messageId }, data: { messageId: null, postedAt: null } });
        if (count === 1) {
          await retire(tx, g.serverId, t.channelId, t.messageId);
          moved++;
        }
      });
    }
  }
  return moved;
}

/** Old posts to delete, oldest first. */
export const retiredPosts = () => prisma.retiredPost.findMany({ orderBy: { createdAt: "asc" }, take: 50 });
export const dropRetiredPost = (id: string) => prisma.retiredPost.deleteMany({ where: { id } });
