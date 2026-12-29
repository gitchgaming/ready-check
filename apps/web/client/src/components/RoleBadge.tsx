// A role's badge (a shield, a hollow cross or a sword on its colour, with a
// small grey off-spec badge), and each role's shades. The badge is
// decorative: the role is always written beside it.

export type SpecRole = "TANK" | "HEALER" | "DAMAGE";

export const ROLE_STYLE: Record<SpecRole, { tile: string; row: string; divider: string; words: string }> = {
  TANK: { tile: "bg-red-600", row: "bg-red-500/6", divider: "border-red-500/60 text-red-300", words: "text-red-300" },
  HEALER: { tile: "bg-green-600", row: "bg-green-500/6", divider: "border-green-500/60 text-green-300", words: "text-green-300" },
  DAMAGE: { tile: "bg-blue-600", row: "bg-blue-500/6", divider: "border-blue-500/60 text-blue-300", words: "text-blue-300" },
};

/** A shield, a hollow cross or a sword: never a plain +, which reads as an add button. */
export const ROLE_PATH: Record<SpecRole, string> = {
  TANK: "M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6z",
  HEALER: "M9 3h6v6h6v6h-6v6H9v-6H3V9h6z",
  DAMAGE: "M14.5 3H21v6.5L10 20.5 7.5 18l-2 2L4 18.5l2-2L3.5 14z",
};

/** An OS badge takes its own role's colours (owner decision): background, icon and border. */
export const OS_STYLE: Record<SpecRole, { box: string }> = {
  TANK: { box: "border-[#7f1d1d] bg-[#3b1414] text-[#fca5a5]" },
  HEALER: { box: "border-[#166534] bg-[#0f2e1a] text-[#86efac]" },
  DAMAGE: { box: "border-[#1e40af] bg-[#10223f] text-[#93c5fd]" },
};

/** A full-size badge for an OS spec (My character, the player page): its role's OS colours. */
export function OsBadge({ role }: { role: SpecRole }) {
  return (
    <span aria-hidden="true" className={`inline-flex size-[34px] shrink-0 items-center justify-center rounded-lg border ${OS_STYLE[role].box}`}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
        <path d={ROLE_PATH[role]} />
      </svg>
    </span>
  );
}

export function RoleBadge({ role, off }: { role: SpecRole; off: SpecRole | null }) {
  return (
    <span aria-hidden="true" className={`relative inline-flex size-[34px] shrink-0 items-center justify-center rounded-lg ${ROLE_STYLE[role].tile}`}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="white" strokeWidth="1.8" strokeLinejoin="round">
        <path d={ROLE_PATH[role]} />
      </svg>
      {off && (
        <span className={`absolute -bottom-1 -right-1 inline-flex size-[18px] items-center justify-center rounded-md border ring-[1.5px] ring-[#18181b] ${OS_STYLE[off].box}`}>
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
            <path d={ROLE_PATH[off]} />
          </svg>
        </span>
      )}
    </span>
  );
}

