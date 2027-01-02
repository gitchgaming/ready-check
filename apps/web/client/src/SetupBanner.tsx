import { createContext, useContext } from "react";
import { Link } from "@tanstack/react-router";
import { PAGES } from "./pages.js";
import type { SetupNext } from "./session.js";
import { text } from "./text.js";

// The setup banner (owner, 2026-12-30; UX's look): on every signed-in page
// but the wizard, until a guild's required setup is saved, for whoever may do
// its next step. A to-do, not a fault, so indigo rather than amber; one line,
// scrolling with the page; its button is the outline style, so each page
// keeps its one primary button.

const B = text.setupBanner;
const STEP_NUMBER: Record<SetupNext["next"], number> = { guild: 1, roles: 2, team: 3, joins: 4, posts: 5, nights: 6, raids: 7 };

const SetupContext = createContext<SetupNext | null>(null);
export const SetupProvider = SetupContext.Provider;

/** The setup step the banner points at, or null. */
export function useSetupNext(): SetupNext | null {
  return useContext(SetupContext);
}

/** Whether the banner is up for this guild (or for any, with no guild), so a page drops what would repeat it. */
export function useSetupBanner(guildId?: string): boolean {
  const next = useContext(SetupContext);
  return next !== null && (guildId === undefined || next.guildId === guildId);
}

export function SetupBanner({ next }: { next: SetupNext }) {
  const step = text.wizard.steps[next.next].label;
  return (
    <div role="status" className="flex min-h-12 items-center gap-3 border-b border-indigo-800 bg-indigo-950/60 px-4 py-2 lg:px-10">
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-indigo-600 text-xs font-semibold text-white" aria-hidden="true">
        {STEP_NUMBER[next.next]}
      </span>
      <p className="min-w-0 grow text-sm text-indigo-100">
        <span className="sm:hidden">{B.short}</span>
        <span className="hidden sm:inline">{B.wide(step)}</span>
      </p>
      <Link
        to={PAGES.setup}
        search={next.guildId ? { guild: next.guildId } : {}}
        aria-label={B.label(step)}
        className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-indigo-500 px-3 text-sm font-semibold text-indigo-100 hover:bg-indigo-900"
      >
        <span className="sm:hidden">{B.buttonShort}</span>
        <span className="hidden sm:inline">{B.button}</span>
      </Link>
    </div>
  );
}
