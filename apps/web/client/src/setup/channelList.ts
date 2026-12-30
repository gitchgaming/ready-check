import type { SetupChannel } from "../session.js";

// Which channels a wizard step shows as cards (owner feedback, 2026-12-30;
// UX's pattern, as for roles). A small server shows them all, the saved pick
// first. From CHANNELS_ALL + 1 on: the saved pick, the current pick, up to
// CHANNELS_LIKELY likely ones the bot can post in (for join requests, officer-only
// channels first, then by name), and a search
// for the rest. The list is worked out from what was saved when the step
// opened, so a tap never moves a card.

/** Up to this many channels, every one shows and there's no search (cards are taller than chips). */
export const CHANNELS_ALL = 7;
export const CHANNELS_LIKELY = 4;
export const CHANNELS_FOUND = 20;

export type ChannelKind = "officer" | "schedule" | "join";
const LIKELY: Record<ChannelKind, RegExp> = {
  officer: /officer|staff|leader|council|recruit|application|apply|\bmod/i,
  schedule: /raid|schedule|sign-?up|attendance|announce/i,
  join: /join|apply|recruit|welcome|application/i,
};

export type ShownChannels = { channels: SetupChannel[]; searchable: boolean; hidden: number; total: number };

export function shownChannels(
  all: readonly SetupChannel[],
  kind: ChannelKind,
  opts: { firstId?: string; currentId?: string | null; query: string; canChange: boolean },
): ShownChannels {
  const total = all.length;
  const first = all.find((c) => c.id === opts.firstId);
  // Join requests: officers' own channels first, the ones a mapped role can see and @everyone can't,
  // from Discord's permissions, never the name, and only where the bot can post (owner, 2026-12-30).
  const ours = (c: SetupChannel) => kind === "officer" && c.officerOnly === true && c.missing.length === 0;
  const rest = [...all.filter((c) => c !== first && ours(c)), ...all.filter((c) => c !== first && !ours(c))];
  if (total <= CHANNELS_ALL) return { channels: first ? [first, ...rest] : rest, searchable: false, hidden: 0, total };
  const current = all.find((c) => c.id === opts.currentId && c !== first);
  const head = first ? [first] : [];
  if (!opts.canChange) return { channels: [...head, ...(current ? [current] : [])], searchable: false, hidden: 0, total };
  // The current pick keeps its place when it's among the cards anyway, so a tap never moves it.
  const withCurrent = (cards: SetupChannel[]) => [...head, ...(current && !cards.includes(current) ? [current] : []), ...cards];
  const needle = opts.query.trim().replace(/^#/, "").toLocaleLowerCase();
  if (needle) {
    const found = rest.filter((c) => (c.name ?? "").toLocaleLowerCase().includes(needle));
    const shown = found.slice(0, CHANNELS_FOUND);
    return { channels: withCurrent(shown), searchable: true, hidden: found.length - shown.length, total };
  }
  const likely = rest.filter((c) => ours(c) || (c.name !== null && c.missing.length === 0 && LIKELY[kind].test(c.name))).slice(0, CHANNELS_LIKELY);
  const channels = withCurrent(likely);
  return { channels, searchable: true, hidden: total - channels.length, total };
}
