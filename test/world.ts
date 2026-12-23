/** Shared setup for the bot's integration tests: a guild/channel/client trio and reply helpers. */
import { MessageFlags, type GuildMember } from "discord.js";
import { fakeChannel, fakeClient, fakeGuild, payloadText, teamRole, type FakeRole } from "./discord.js";

export interface WorldOptions {
  members?: GuildMember[];
  roles?: FakeRole[];
  ownerId?: string;
  memberCount?: number;
}

/** One guild (with the team role) whose channel is `CHANNEL_ID`, and a client that sees both. */
export function world({ members = [], roles = [teamRole], ownerId, memberCount }: WorldOptions = {}) {
  const guild = fakeGuild({ members, roles, ownerId, memberCount });
  const channel = fakeChannel();
  const client = fakeClient({ guilds: [guild], channels: [channel] });
  return { guild, channel, client };
}

/** Whether a reply payload is ephemeral (flags as a number or an array of flags). */
export function isEphemeral(payload: { flags?: unknown }): boolean {
  const flags = payload.flags;
  if (Array.isArray(flags)) return flags.includes(MessageFlags.Ephemeral);
  return typeof flags === "number" && (flags & MessageFlags.Ephemeral) !== 0;
}

/** The single reply's text (or a V2 reply's text blocks), asserting there was exactly one ephemeral reply. */
export function onlyReply(interaction: { replies: any[] }): string {
  if (interaction.replies.length !== 1) throw new Error(`Expected 1 reply, got ${interaction.replies.length}`);
  const reply = interaction.replies[0];
  if (!isEphemeral(reply)) throw new Error("Expected an ephemeral reply");
  return (reply.content as string | undefined) ?? payloadText(reply);
}
