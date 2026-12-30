import type { SetupChannel } from "../session.js";

// A wizard step's channel picker is one dropdown that filters as you type
// (owner feedback, 2026-12-30: listing every channel was too much), its
// channels grouped by who can see them, from Discord's permissions, never
// the name (UX). Join requests start with the channels only officers can
// see; the posts start with the ones everyone can see. Channels the bot
// can't post in come last, greyed out, with the reason.

export type ChannelKind = "officer" | "schedule" | "join";
/** officers: hidden from @everyone and seen by a mapped role; hidden: hidden from @everyone otherwise. */
export type ChannelGroup = "officers" | "hidden" | "everyone" | "cantPost";

const ORDER: Record<ChannelKind, ChannelGroup[]> = {
  officer: ["officers", "hidden", "everyone", "cantPost"],
  schedule: ["everyone", "hidden", "officers", "cantPost"],
  join: ["everyone", "hidden", "officers", "cantPost"],
};

export function channelGroup(c: SetupChannel): ChannelGroup {
  if (c.missing.length) return "cantPost";
  if (c.everyoneCanView) return "everyone";
  return c.officerOnly === true ? "officers" : "hidden";
}

/** Every channel the server still has, grouped for the kind, Discord's order within a group. */
export function groupedChannels(all: readonly SetupChannel[], kind: ChannelKind): { group: ChannelGroup; channel: SetupChannel }[] {
  const live = all.filter((c) => c.name !== null);
  return ORDER[kind].flatMap((group) => live.filter((c) => channelGroup(c) === group).map((channel) => ({ group, channel })));
}
