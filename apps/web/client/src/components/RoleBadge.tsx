// A role's badge (the spec's dark tile in its role's shade, with a shield, a
// hollow cross or a sword outlined in its colour, and a small badge for the
// off-spec in that role's shades), and each role's shades. The badge is
// decorative: the role is always written beside it.

/**
 * The Roster tiles' icon and its glyph, shared with RankIcon: it grows with
 * its tile (an @container, which measures the tile inside its padding and
 * border): 22 px in a narrow one, 30 px from 120 px inside and 38 px from
 * 136 px, so it never reaches the tile's label.
 */
export const ICON_LARGE = "size-[22px] rounded-md @[7.5rem]:size-[30px] @[7.5rem]:rounded-lg @[8.5rem]:size-[38px]";
export const GLYPH_LARGE = "size-[13px] @[7.5rem]:size-[18px] @[8.5rem]:size-6";
/** Where that icon sits in its tile, at the same widths. */
export const ICON_LARGE_SPOT = "absolute top-2 right-2 @[7.5rem]:top-1.5 @[7.5rem]:right-1.5 @[8.5rem]:top-3 @[8.5rem]:right-3";

export type SpecRole = "TANK" | "HEALER" | "DAMAGE";

export const ROLE_STYLE: Record<SpecRole, { row: string; divider: string; words: string; line: string }> = {
  TANK: { row: "bg-red-500/6", divider: "border-red-500/60 text-red-300", words: "text-red-300", line: "bg-red-500/25" },
  HEALER: { row: "bg-green-500/6", divider: "border-green-500/60 text-green-300", words: "text-green-300", line: "bg-green-500/25" },
  DAMAGE: { row: "bg-blue-500/6", divider: "border-blue-500/60 text-blue-300", words: "text-blue-300", line: "bg-blue-500/25" },
};

/** A shield, a hollow cross or a sword: never a plain +, which reads as an add button. */
export const ROLE_PATH: Record<SpecRole, string> = {
  TANK: "M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6z",
  HEALER: "M9 3h6v6h6v6h-6v6H9v-6H3V9h6z",
  DAMAGE: "M9.5 17.5 21 6V3h-3L6.5 14.5M11 19l-6-6M8 16l-4 4M5 21l-2-2",
};

/** An OS badge takes its own role's colours (owner decision): background, icon and border. */
export const OS_STYLE: Record<SpecRole, { box: string }> = {
  TANK: { box: "border-[#7f1d1d] bg-[#3b1414] text-[#fca5a5]" },
  HEALER: { box: "border-[#166534] bg-[#0f2e1a] text-[#86efac]" },
  DAMAGE: { box: "border-[#1e40af] bg-[#10223f] text-[#93c5fd]" },
};

/** A full-size badge for an OS spec (My character, the player page): its role's OS colours. */
export function OsBadge({ role, small = false }: { role: SpecRole; small?: boolean }) {
  return (
    <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-lg border ${small ? "size-[30px]" : "size-[34px]"} ${OS_STYLE[role].box}`}>
      <svg viewBox="0 0 24 24" width={small ? 16 : 20} height={small ? 16 : 20} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d={ROLE_PATH[role]} />
      </svg>
    </span>
  );
}

export function RoleBadge({ role, off }: { role: SpecRole; off: SpecRole | null }) {
  return (
    <span aria-hidden="true" className={`relative inline-flex size-[34px] shrink-0 items-center justify-center rounded-[9px] border ${OS_STYLE[role].box}`}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d={ROLE_PATH[role]} />
      </svg>
      {off && (
        <span className={`absolute -bottom-1 -right-1 inline-flex size-[18px] items-center justify-center rounded-md border ring-[1.5px] ring-[#18181b] ${OS_STYLE[off].box}`}>
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d={ROLE_PATH[off]} />
          </svg>
        </span>
      )}
    </span>
  );
}


/** A small role tile for the roster's Tanks, Healers and Damage filters: the role's shades, decorative. `large`: the Roster's tiles, sized by the tile (ICON_LARGE). */
export function RoleIcon({ role, large = false }: { role: SpecRole; large?: boolean }) {
  return (
    <span aria-hidden="true" className={`inline-flex items-center justify-center border ${large ? ICON_LARGE : "size-[22px] rounded-md"} ${OS_STYLE[role].box}`}>
      <svg viewBox="0 0 24 24" width={large ? undefined : 13} height={large ? undefined : 13} className={large ? GLYPH_LARGE : undefined} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d={ROLE_PATH[role]} />
      </svg>
    </span>
  );
}
