import type { ReactNode } from "react";

/**
 * Every page's header, as the spec draws it: an eyebrow in capitals (the
 * guild or team), the title, an optional line under it, and the page's
 * actions at the right (they wrap below on a phone).
 */
export function PageHeader({
  eyebrow,
  title,
  intro,
  actions,
  id,
  titleClass = "",
  above,
  titleAction,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  intro?: ReactNode;
  actions?: ReactNode;
  id?: string;
  /** Extra classes for the title (the player page colours it by class). */
  titleClass?: string;
  /** Something above the eyebrow (the player page's back link). */
  above?: ReactNode;
  /** Below 640 px, shown at the right of the title row instead of on a row of its own (the Night page's ⋯; UX). Pass it in actions too, wrapped in max-sm:hidden. */
  titleAction?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end gap-4">
      <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-1.5">
        {above}
        {eyebrow && <p className="text-[13px] font-semibold tracking-[0.04em] text-indigo-300 uppercase">{eyebrow}</p>}
        <div className="flex items-start gap-3">
          <h2 id={id} className={`text-[26px] leading-tight font-bold lg:text-[32px] ${titleClass}`}>
            {title}
          </h2>
          {titleAction && <div className="ml-auto shrink-0 sm:hidden">{titleAction}</div>}
        </div>
        {intro && <div className="text-muted">{intro}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2.5 max-sm:w-full">{actions}</div>}
    </div>
  );
}

/** The + on a page's main action (Add raid, Add player). */
export function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
