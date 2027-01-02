import { useState, type ReactNode } from "react";
import { useWidth } from "./useWidth.js";
import { text } from "../text.js";
import { classLayout, MIN_SIDE_BY_SIDE, roleLayout, rowsOf, stacksLayout, type PanelLayout } from "./rosterPanels.js";

// A roster's sections as panels (the Night page's layout B, owner and UX,
// 2027-01-01; meant for the Roster page too): by role, panels side by side;
// by class, one panel per class in two rows. Each panel gets the columns
// `rosterPanels.ts` works out, and its people read down each column, then the
// next. The page draws each person's card (with its own right-hand control)
// and may add a side column (the Night page's Bench) at the right. Too narrow
// for 5 columns, the panels stack full width, one under another.

/**
 * How panels are laid out: side by side in one row ("row", as Role), across and then down in two ("rows", as Class),
 * or in stacks side by side, one of them taking the spare columns (the Roster's Rank: `stacks` are section keys).
 */
export type PanelShape = "row" | "rows" | { stacks: string[][]; grow: number };

export type PanelSection<T> = {
  key: string;
  /** What the panel's heading says (inside its h4 or fold button); null for a list with no heading. */
  heading: ReactNode;
  /** The panel's name for screen readers. */
  label: string;
  /** Those shown, in reading order (a search may leave out some). */
  items: T[];
  /** Everyone in the section, shown or not: the columns go by this, so pressing a switch or searching never resizes a panel. */
  size: number;
  /** Where the columns go by more people than `size` (an Optional night's two boxes share one layout), the rows still by `size`. */
  columnsBy?: number;
  /** What an empty list says ("Nobody here.", "No match"). */
  empty: ReactNode;
  /** Extra attributes' worth: the Night page's `data-role`. */
  dataRole?: string;
};

/** The grouping chosen, remembered on this device (the first of `choices` to start). */
export function useGrouping<G extends string>(key: string, choices: readonly G[]): [G, (g: G) => void] {
  const [grouping, setGrouping] = useState<G>(() => {
    try {
      const saved = localStorage.getItem(key);
      return choices.find((c) => c === saved) ?? choices[0]!;
    } catch {
      return choices[0]!;
    }
  });
  const set = (g: G) => {
    setGrouping(g);
    try {
      localStorage.setItem(key, g);
    } catch {
      // A private window without storage just forgets.
    }
  };
  return [grouping, set];
}

/** "Group by  Role | Class" (and whatever else a page offers): one button each, the chosen one pressed. */
export function GroupBySwitch<G extends string>({ choices, grouping, onChange, quiet = false }: { choices: readonly { value: G; label: string }[]; grouping: G; onChange: (g: G) => void; /** No "Group by" in words below 1600 px, where the line is short of room (the buttons keep their group's name). */ quiet?: boolean }) {
  const T = text.rosterPanels;
  return (
    <div role="group" aria-label={T.groupBy} className="flex items-center gap-2">
      <span aria-hidden="true" className={`text-[13px] text-muted ${quiet ? "max-[1599px]:hidden" : ""}`}>
        {T.groupBy}
      </span>
      <div className="flex overflow-hidden rounded-[10px] border border-line-strong">
        {choices.map((c) => (
          <button
            key={c.value}
            type="button"
            aria-pressed={grouping === c.value}
            onClick={() => onChange(c.value)}
            className="inline-flex h-9 min-w-14 items-center justify-center px-3 text-[13px] font-semibold text-muted not-first:border-l not-first:border-line-strong hover:bg-zinc-800 aria-pressed:bg-accent aria-pressed:text-white pointer-coarse:h-11"
          >
            {c.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const PANEL = "flex min-w-0 flex-col rounded-[14px] border border-line bg-surface";

/**
 * The panels, and an optional side column at the right (at least `sideMin` px wide for the roster, otherwise it goes
 * last, full width). `stackedList` is the list's classes when stacked (cards that fill across, or ruled lines on a
 * phone); `fold` lets each stacked heading fold its panel (phones).
 */
export function RosterPanels<T>({
  sections,
  shape,
  item,
  stackedList,
  side,
  fold,
  headClass = "px-3 pt-3 pb-2",
  bare = false,
  least = MIN_SIDE_BY_SIDE,
  stickyHeads = false,
}: {
  sections: PanelSection<T>[];
  shape: PanelShape;
  /** One person's `<li>`. */
  item: (t: T) => ReactNode;
  stackedList: string;
  side?: { label: string; node: ReactNode } | undefined;
  /** Each heading folds its panel: stacked only (the night page's phones), or `always` (the Roster). */
  fold?: { closed: readonly string[]; toggle: (key: string) => void; ids: string; always?: boolean } | undefined;
  headClass?: string;
  /** Sections without their own edge, inside a box that has one (an Optional night's Signed up and Not signed up). */
  bare?: boolean;
  /** Role side by side down to this many columns (the Roster: one each). */
  least?: number;
  /** Stacked, each heading sticks under the top bar while its people scroll (the Roster on phones). */
  stickyHeads?: boolean;
}) {
  const [outer, width] = useWidth<HTMLDivElement>();
  // The side column (the Bench) keeps 312 px and a gap, as long as the roster keeps 1000 px beside it.
  const SIDE = 312 + 12;
  const sideBeside = side !== undefined && width - SIDE >= 1000;
  const main = sideBeside ? width - SIDE : width;
  const sizes = sections.map((s) => s.columnsBy ?? s.size);
  const index = (key: string) => sections.findIndex((s) => s.key === key);
  let layout: PanelLayout;
  if (width === 0) layout = { stacked: true };
  else if (shape === "row") layout = roleLayout(sizes, main, least);
  else if (shape === "rows") layout = classLayout(sizes, main);
  else {
    // An empty stack has no column; the Raiders' stack keeps its spare columns wherever it lands.
    const kept = shape.stacks.map((keys, i) => ({ i, at: keys.map(index).filter((n) => n >= 0) })).filter((st) => st.at.length > 0);
    layout = stacksLayout(kept.map((st) => st.at), kept.findIndex((st) => st.i === shape.grow), sizes, main);
  }

  /** `columns` null: stacked, full width. `sized` false: a panel inside a stack, which sizes the stack instead. */
  const panel = (s: PanelSection<T>, columns: number | null, rows: number, sized = true) => {
    const closed = fold?.closed.includes(s.key) ?? false;
    const listId = fold ? `${fold.ids}-${s.key}` : undefined;
    // Past 80 rows the CSS has no class: it fills across instead (a huge team on one column, never seen).
    const down = columns !== null && rows <= 80;
    const head = fold && (columns === null || fold.always) ? (
      <h4 className={stickyHeads && columns === null ? "sticky top-14 z-10 rounded-t-[14px] bg-surface" : ""}>
        <button type="button" aria-expanded={!closed} aria-controls={listId} onClick={(e) => {
            const button = e.currentTarget;
            fold.toggle(s.key);
            // Folding from a stuck heading would leave it above the screen, or under the 56 px top bar: bring it back below the bar.
            requestAnimationFrame(() => {
              if (button.getBoundingClientRect().top < 56) button.scrollIntoView({ block: "start" });
            });
          }} className={`scroll-mt-14 flex min-h-11 w-full items-center gap-2 text-left ${columns === null ? "px-3 pt-1" : "px-3 pt-1.5"}`}>
          {s.heading}
          <span aria-hidden="true" className={`ml-auto text-muted transition-transform ${closed ? "-rotate-90" : ""}`}>
            ▾
          </span>
        </button>
      </h4>
    ) : (
      <h4 className={`flex items-center gap-2 ${headClass}`}>{s.heading}</h4>
    );
    return (
      <section
        key={s.key}
        aria-label={s.label}
        data-role={s.dataRole}
        className={`${bare ? "flex min-w-0 flex-col" : PANEL} scroll-mt-28 ${columns !== null && sized ? `panel-cols-${columns}` : ""}`}
      >
        {s.heading === null ? <div className="pt-3" /> : head}
        {!closed && !(s.items.length === 0 && s.empty === null) && (
          <div id={listId} className="px-3 pb-3">
            {s.items.length === 0 ? (
              <p className="text-sm text-muted">{s.empty}</p>
            ) : (
              <ul className={columns === null ? stackedList : `grid gap-2 grid-cols-${columns} ${down ? `read-down-${rows}` : ""}`}>{s.items.map(item)}</ul>
            )}
          </div>
        )}
      </section>
    );
  };

  const sideNode = side && (
    <section aria-label={side.label} className={`flex flex-col rounded-[14px] border border-[#0c4a6e] bg-[#0b2233] ${sideBeside ? "w-[312px] shrink-0 self-start" : ""}`}>
      {side.node}
    </section>
  );

  let body: ReactNode;
  // Bare sections sit closer, about 20 px from one list to the next heading (UX).
  if (layout.stacked) body = <div className={`flex min-w-0 flex-col ${bare ? "" : "gap-3"}`}>{sections.map((s) => panel(s, null, rowsOf(s.size, 1)))}</div>;
  else if ("stacks" in layout)
    body = (
      <div className="flex min-w-0 items-start gap-3">
        {layout.stacks.map((stack) => (
          <div key={stack.sections.join()} className={`flex min-w-0 flex-col gap-3 panel-cols-${stack.columns}`}>
            {stack.sections.map((i) => panel(sections[i]!, stack.columns, rowsOf(sections[i]!.size, stack.columns), false))}
          </div>
        ))}
      </div>
    );
  else
    body = (
      <div className="flex min-w-0 flex-col gap-3">
        {layout.rows.map((row) => (
          // Class's two rows: panels in a row share a top and a bottom edge. Role's panels end with their people.
          <div key={row.sections.join()} className={`flex min-w-0 gap-3 ${shape === "rows" ? "items-stretch" : "items-start"}`}>
            {row.sections.map((i, n) => panel(sections[i]!, row.columns[n]!, rowsOf(sections[i]!.size, row.columns[n]!)))}
          </div>
        ))}
      </div>
    );
  return (
    <div ref={outer} className={`flex min-w-0 gap-3 ${sideBeside ? "flex-row items-start" : "flex-col"}`}>
      <div className="min-w-0 flex-1">{body}</div>
      {sideNode}
    </div>
  );
}
