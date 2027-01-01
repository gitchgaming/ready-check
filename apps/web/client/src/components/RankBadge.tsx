import type { ReactNode } from "react";
import { text } from "../text.js";
import { GLYPH_LARGE, ICON_LARGE } from "./RoleBadge.js";

/**
 * A person's rank badge (UX's "Rank badges", locked by the owner 2026-12-30):
 * Guild Leader (gold crown), Officer (slate pip), Raider (fuchsia chevrons)
 * and Trial (teal sprout; the sprout, not the colour, tells it from Healers' green),
 * and Freelancer (sky arrow at a line: someone who comes in for a raid).
 * Leaders and officers count as Raiders: their badge replaces Raider's.
 */
export type Rank = "GUILD_LEADER" | "OFFICER" | "RAIDER" | "TRIAL" | "FREELANCER";

const RANK_PATH: Record<Rank, string> = {
  GUILD_LEADER: "M3 7l4 4 5-6 5 6 4-4-2 11H5z",
  OFFICER: "M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4z",
  RAIDER: "M6 12.5l6-4.5 6 4.5M6 18l6-4.5 6 4.5",
  TRIAL: "M12 21v-8M12 13c0-4 3-6.5 7-6.5 0 4-3 6.5-7 6.5zM12 15c0-3.2-2.4-5.2-5.6-5.2 0 3.2 2.4 5.2 5.6 5.2z",
  FREELANCER: "M3 12h12M11 7l5 5-5 5M20 4v16",
};

export const RANK_STYLE: Record<Rank, { box: string; words: string }> = {
  GUILD_LEADER: { box: "border border-[#854d0e] bg-[#2e2306] text-[#fde047]", words: "text-[#fde047]" },
  OFFICER: { box: "border border-[#475569] bg-[#1e2530] text-[#cbd5e1]", words: "text-[#cbd5e1]" },
  RAIDER: { box: "border border-[#86198f] bg-[#34103a] text-[#f0abfc]", words: "text-[#f0abfc]" },
  TRIAL: { box: "border border-[#115e59] bg-[#0b2b29] text-[#5eead4]", words: "text-[#5eead4]" },
  FREELANCER: { box: "border border-[#0c4a6e] bg-[#0b2233] text-[#7dd3fc]", words: "text-[#7dd3fc]" },
};

/** The badge someone shows: a leader's or officer's replaces Raider's and Freelancer's (a Trial stays a Trial). */
export const rankOf = (type: "RAIDER" | "TRIAL" | "FREE_LANCER", lead: "GUILD_LEADER" | "OFFICER" | null | undefined): Rank =>
  type === "TRIAL" ? "TRIAL" : (lead ?? (type === "FREE_LANCER" ? "FREELANCER" : "RAIDER"));

/** The rank's icon alone, decorative, in the colour around it. */
export function RankGlyph({ rank, size }: { rank: Rank; size: number | string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <path d={RANK_PATH[rank]} />
    </svg>
  );
}

/** The 22 px tile for the roster's rank tiles, as RoleIcon is for Tanks, Healers and Damage; `large` as RoleIcon's. */
export function RankIcon({ rank, large = false }: { rank: Rank; large?: boolean }) {
  return (
    <span aria-hidden="true" className={`inline-flex items-center justify-center ${large ? ICON_LARGE : "size-[22px] rounded-md"} ${RANK_STYLE[rank].box}`}>
      {large ? (
        <span className={GLYPH_LARGE}>
          <RankGlyph rank={rank} size="100%" />
        </span>
      ) : (
        <RankGlyph rank={rank} size={13} />
      )}
    </span>
  );
}

/** The rank pill: roster rows and the player page. The word is read; the icon isn't. */
export function RankPill({ rank }: { rank: Rank }) {
  return (
    <span className={`inline-flex h-6 shrink-0 items-center gap-[5px] rounded-full pr-[9px] pl-1.5 text-xs font-medium whitespace-nowrap ${RANK_STYLE[rank].box}`}>
      <RankGlyph rank={rank} size={14} />
      {text.rank[rank]}
    </span>
  );
}

/**
 * The small rank mark after a name, in every list (owner, 2026-12-30: the pills
 * added too much colour): 13 px in the rank's colour, Raider's at 75% since
 * it's the most common. Its word is its accessible name.
 */
/** A rank's mark beside a name; `large` scales it with a heading's text (0.6em, centred on the capitals). */
export function RankMark({ rank, large = false }: { rank: Rank; large?: boolean }) {
  return (
    <span role="img" aria-label={text.rank[rank]} title={text.rank[rank]} className={`ml-1.5 inline-flex shrink-0 ${large ? "align-[0.08em]" : "align-[-2px]"} ${RANK_STYLE[rank].words} ${rank === "RAIDER" ? "opacity-75" : ""}`}>
      <RankGlyph rank={rank} size={large ? "0.6em" : 13} />
    </span>
  );
}

/** A name that may wrap, with its rank mark right after the last word: the name keeps the mark's 19 px at its end, so the mark never wraps alone. */
export function RankedName({ rank, className, children }: { rank: Rank; className: string; children: ReactNode }) {
  return (
    <>
      <span className={`pr-[19px] break-words ${className}`}>{children}</span>
      <span className="-ml-[19px] inline-block w-[19px]">
        <RankMark rank={rank} />
      </span>
    </>
  );
}
