import { createContext, useContext, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useHighlight } from "./highlight.js";
import { BUFFS, canGive, type Blessing, type BlessingPlan, type Buff, type BuffCount } from "./buffList.js";
import { classWord } from "./buffWords.js";
import { classText } from "../components/classColors.js";
import { listNames, text } from "../text.js";
import type { LineupPerson } from "./api.js";
import { firstName } from "./sheet.js";

// A raid's buffs (the fluid layout, the owner, 2027-01-02). Under each raid's
// groups, one line: "Missing A, B, C and 2 more", with All buffs at its right.
// Along the foot of the page, always on screen, the buffs strip: Buffs, a raid
// picker, ‹ the lit buff ›, Show / Hide and ✕. Show slides the whole panel up
// from the strip: with no raid picked every buff with how many tonight can
// bring it; with one picked that raid's, missing first. Pressing a buff lights
// everyone who brings it across the page and the panel stays open; ‹ › and the
// ← → keys step through the list. A picked raid's card scrolls to the top of
// the cards, pulses twice and keeps an outline. Nothing ever moves or grows.

const T = text.lineup;
const L = T.buffsLine;
const D = T.buffsDock;

export type RaidBuffList = { missing: Buff[]; present: BuffCount[]; groups: BuffCount[][]; blessings?: BlessingPlan; placed: number };
export type DockRaid = { id: string; label: string; short: string; buffs: RaidBuffList };

/** The dock's state, kept by the page: which raid is picked, and whether the panel is up. */
export type Dock = { raidId: string | null; open: boolean; pick: (raidId: string | null) => void; setOpen: (open: boolean) => void };
export const DockContext = createContext<Dock | null>(null);
export const useDock = () => useContext(DockContext);

/** How many missing buffs the line names: three on a computer, two on a phone. */
const NAMED = { desk: 3, phone: 2 };
const notUtility = (b: Buff) => b.scope !== "target";
/** Every buff with no raid picked, section by section. */
const GENERAL: { title: string; scopes: string[] }[] = [
  { title: T.raidBuffs, scopes: ["raid"] },
  { title: D.resistances, scopes: ["resist"] },
  { title: T.bossDebuffs, scopes: ["boss"] },
  { title: T.utility, scopes: ["target"] },
];

/** Under each raid's groups: what it's missing, and All buffs, which picks this raid in the dock. */
export function BuffsLine({ raidId, label, buffs, phone = false }: { raidId: string; label: string; buffs: RaidBuffList; phone?: boolean }) {
  const dock = useDock();
  const shown = buffs.missing.filter(notUtility);
  const named = phone ? NAMED.phone : NAMED.desk;
  const on = dock?.raidId === raidId;
  return (
    <div className="flex items-start justify-between gap-4 pt-0.5 text-[13px]" data-buffs-line>
      <p className="min-w-0 py-1 leading-snug text-zinc-400" data-buffs-summary>
        {buffs.placed === 0 ? (
          L.nobody
        ) : shown.length === 0 ? (
          L.none
        ) : (
          <>
            <span className="font-semibold text-[#ffe08a]">{`${L.missing} `}</span>
            {L.list(
              shown
                .slice(0, named)
                .map((b) => b.name)
                .join(", "),
              shown.length - named,
            )}
          </>
        )}
      </p>
      <button
        type="button"
        aria-pressed={on}
        aria-label={L.openLabel(label)}
        data-all-buffs={raidId}
        onClick={() => {
          dock?.pick(on ? null : raidId);
          if (!on) dock?.setOpen(true);
        }}
        className={`${phone ? "min-h-11" : "min-h-7 pointer-coarse:min-h-11"} shrink-0 cursor-pointer font-semibold text-indigo-300 hover:underline`}
      >
        {L.open}
      </button>
    </div>
  );
}

/** The buffs to step through: missing first, then covered; group buffs and utility left out. */
export function stepOrder(raid: RaidBuffList | null): { order: Buff[]; missing: number } {
  if (!raid) return { order: GENERAL.filter((g) => !g.scopes.includes("target")).flatMap((g) => BUFFS.filter((b) => g.scopes.includes(b.scope))), missing: 0 };
  const missing = raid.missing.filter(notUtility);
  return { order: [...missing, ...raid.present.map((c) => c.buff).filter((b) => b.scope !== "group" && notUtility(b))], missing: missing.length };
}

/** Keys the page keeps for itself: typing, tabs, pickers, dialogs and a drag. */
// The raid picker is plain pressed buttons, not radios, so ← → and Esc work from it as anywhere in the strip (engineering).
const keyBelongsElsewhere = (e: KeyboardEvent) => {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return true;
  const el = e.target instanceof Element ? e.target : null;
  if (el?.closest("input, textarea, select, [contenteditable=true], [role=tablist], [role=radiogroup], [role=dialog], [role=menu]")) return true;
  return !!document.querySelector("[role=dialog]");
};

export function BuffDock({ raids, bench, phone, dragging }: { raids: DockRaid[]; bench: readonly LineupPerson[]; phone: boolean; dragging: boolean }) {
  const dock = useDock()!;
  const h = useHighlight();
  const box = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const picked = raids.find((r) => r.id === dock.raidId) ?? null;
  const { order, missing } = stepOrder(picked?.buffs ?? null);
  const litId = h?.light?.kind === "buff" ? h.light.id : null;
  const at = order.findIndex((b) => b.id === litId);
  const lit = litId ? (BUFFS.find((b) => b.id === litId) ?? null) : null;
  const step = (by: 1 | -1) => {
    const next = order[at === -1 ? (by === 1 ? 0 : order.length - 1) : (at + by + order.length) % order.length];
    if (next) h?.toggle({ kind: "buff", id: next.id });
  };
  // ← → step through the list; Esc drops the picked raid, then hides the panel; then the page's Escape turns the light off.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (dragging || keyBelongsElsewhere(e)) return;
      if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && (dock.open || litId)) {
        e.preventDefault();
        step(e.key === "ArrowRight" ? 1 : -1);
      } else if (e.key === "Escape") {
        // With neither, the page's own Escape lets go of everything lit or picked.
        if (dock.raidId) dock.pick(null);
        else if (dock.open) dock.setOpen(false);
        else return;
        e.preventDefault();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  // Where it sits, set through CSSOM (the security policy allows no style attributes): from the Bench's right edge on a
  // computer, above the Undo / Save bar on a phone (which sits over its hidden part there). The cards get room below them for it, so the last row can always be
  // scrolled up out from under it (--dock-space).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const root = document.documentElement;
    const place = () => {
      const benchEl = document.querySelector<HTMLElement>("[data-bench-drop]");
      const bar = document.querySelector<HTMLElement>("[data-phone-bar]");
      el.style.setProperty("--dock-left", phone || !benchEl ? "0px" : `${Math.round(benchEl.getBoundingClientRect().right + 12)}px`);
      const barH = phone && bar ? Math.round(bar.getBoundingClientRect().height) : 0;
      el.style.setProperty("--dock-bottom", `${barH}px`);
      root.style.setProperty("--phone-bar", `${barH}px`);
      const headH = Math.round(head.current?.getBoundingClientRect().height ?? 56);
      el.style.setProperty("--dock-head", `${headH}px`);
      root.style.setProperty("--dock-space", `${dock.open ? Math.round(el.getBoundingClientRect().height) : headH}px`);
      // Slides only once it knows where it sits, so it never slides in on its own as the page opens.
      requestAnimationFrame(() => el.setAttribute("data-ready", ""));
    };
    place();
    const seen = new ResizeObserver(place);
    seen.observe(el);
    if (head.current) seen.observe(head.current);
    const benchEl = document.querySelector<HTMLElement>("[data-bench-drop]");
    if (benchEl) seen.observe(benchEl);
    const bar = document.querySelector<HTMLElement>("[data-phone-bar]");
    if (bar) seen.observe(bar);
    window.addEventListener("resize", place);
    return () => {
      seen.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [dock.open, phone]);
  useEffect(
    () => () => {
      document.documentElement.style.removeProperty("--dock-space");
      document.documentElement.style.removeProperty("--phone-bar");
    },
    [],
  );

  // Where the lit buff is in the list: "Missing · 3 of 32", "Covered · 7 of 32", or with no raid "6 of 44".
  const found = at !== -1;
  const litMissing = !!picked && found && missing - at > 0;
  const place = litMissing ? D.missingAt : picked ? D.coveredAt : D.at;
  // A missing Blessing that the Paladins here do give, to some classes only (UX): say who goes without, so its lit givers don't read as a contradiction.
  const short = litMissing && litId && picked?.buffs.blessings && litId in picked.buffs.blessings.short ? picked.buffs.blessings.short[litId as Blessing] : [];
  const words = lit && found ? (short.length ? (phone ? D.shortPhone(listNames(short.map(classWord))) : D.shortAt(listNames(short.map(classWord)), at + 1, order.length)) : place(at + 1, order.length)) : lit ? "" : picked ? D.missingCount(missing) : D.hint;
  // The heading already says Buffs, so the stepper doesn't say it again (UX).
  const name = lit ? lit.name : D.pickBuff;
  const arrow = "grid size-11 shrink-0 place-items-center rounded-full text-lg text-zinc-200 hover:bg-zinc-800";
  const stepper = (
    // On a computer the stepper keeps its width and the raid picker scrolls instead, so the lit buff's name always shows (QA).
    // On a narrow phone Hide and ✕ wrap to a row of their own, so the buff's name keeps at least 150 px (QA, 320 to 399 px).
    <div className={`flex items-center gap-1 ${phone ? "min-w-0 flex-wrap" : "shrink-0"}`} data-dock-stepper>
      <button type="button" aria-label={D.previous} onClick={() => step(-1)} className={arrow}>
        ‹
      </button>
      <span className={`flex min-w-0 flex-col items-center px-1 leading-tight ${phone ? "min-w-[150px] flex-1 basis-0" : "w-[132px] min-[900px]:w-[180px] min-[1100px]:w-[220px]"}`}>
        <span className={`max-w-full font-semibold ${phone ? "line-clamp-2 text-center break-words" : "truncate"} ${lit && litMissing ? "text-[#ffe08a]" : "text-zinc-100"}`} data-dock-buff>
          {name}
        </span>
        {/* Who goes without a Blessing wraps to a second line rather than being cut (UX). */}
        <span className={`max-w-full text-xs text-zinc-400 ${short.length ? `${phone ? "line-clamp-3" : "line-clamp-2"} text-center` : "truncate"}`} data-dock-where>
          {words}
        </span>
      </span>
      <span className="sr-only" aria-live="polite">
        {lit ? D.lit(lit.name) : ""}
      </span>
      <button type="button" aria-label={D.next} onClick={() => step(1)} className={arrow}>
        ›
      </button>
      <span className="ml-auto flex shrink-0 items-center gap-1" data-dock-controls>
        <span className="mx-1 h-6 w-px shrink-0 bg-zinc-700" aria-hidden="true" />
        <button type="button" aria-expanded={dock.open} onClick={() => dock.setOpen(!dock.open)} className="min-h-11 shrink-0 rounded-full px-3 font-semibold whitespace-nowrap text-indigo-300 hover:bg-zinc-800" data-dock-toggle>
          {dock.open ? D.hide : D.show}
        </button>
        {litId && (
          <button type="button" aria-label={D.off} onClick={() => h?.toggle({ kind: "buff", id: litId })} className="grid size-11 shrink-0 place-items-center rounded-full text-zinc-300 hover:bg-zinc-800">
            <span aria-hidden="true">✕</span>
          </button>
        )}
      </span>
    </div>
  );
  const picker = (
    <div role="group" aria-label={D.which} className="flex min-w-0 items-center gap-1.5 overflow-x-auto py-1">
      {[null, ...raids].map((r) => {
        const on = dock.raidId === (r?.id ?? null);
        const miss = r ? r.buffs.missing.filter(notUtility).length : 0;
        return (
          <button
            key={r?.id ?? "all"}
            type="button"
            aria-pressed={on}
            title={r?.label}
            onClick={() => {
              dock.pick(r?.id ?? null);
              if (r) dock.setOpen(true);
            }}
            className={`min-h-9 shrink-0 rounded-full border px-3 text-xs font-semibold whitespace-nowrap pointer-coarse:min-h-11 ${on ? "border-indigo-400 bg-indigo-950 text-white" : "border-line text-zinc-300 hover:bg-zinc-800"}`}
            data-dock-raid={r?.id ?? "all"}
          >
            {r ? r.short : D.allRaids}
            {/* Its name starts with the words it shows (WCAG 2.5.3): "Barrow 2, 7 missing"; the raid's full name is its title. */}
            {r && miss > 0 && (
              <>
                <span className="sr-only">{D.listComma}</span>
                <span className="ml-1.5 text-[#ffe08a]">{miss}</span>
                <span className="sr-only">{D.missingWord}</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
  return createPortal(
    <div ref={box} role="region" aria-label={D.region} data-dock data-phone={phone ? "" : undefined} data-open={dock.open ? "" : undefined} className={`buffs-dock fixed right-0 flex flex-col border-t border-line-strong bg-zinc-900 shadow-[0_-10px_40px_rgba(0,0,0,.55)] ${phone ? "z-[29] h-[42dvh]" : "right-4 z-[45] h-[max(260px,36vh)] rounded-t-2xl border-x"}`}>
      <div ref={head} className={`flex shrink-0 gap-3 border-b border-line ${phone ? "flex-col px-2 pt-1" : "items-center justify-between px-3 py-1"}`}>
        <div className="flex min-w-0 items-center gap-2 px-1">
          <h2 className="shrink-0 text-[15px] font-bold">{D.title}</h2>
          {picker}
        </div>
        {stepper}
      </div>
      <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-3 ${phone ? "pb-6" : "columns-[210px] gap-8"}`} inert={!dock.open} data-dock-list>
        {picked ? <RaidList buffs={picked.buffs} bench={phone ? bench : undefined} /> : <EveryBuff />}
      </div>
    </div>,
    document.body,
  );
}

const Heading = ({ children }: { children: ReactNode }) => <h3 className="mb-1 text-xs font-semibold tracking-[0.06em] text-zinc-400 uppercase">{children}</h3>;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="break-inside-avoid pb-3" data-dock-section={title}>
      <Heading>{title}</Heading>
      {children}
    </section>
  );
}

/** No raid picked: every buff, with how many tonight can bring it. */
function EveryBuff() {
  const h = useHighlight();
  return (
    <>
      {GENERAL.map((g) => (
        <Section key={g.title} title={g.title}>
          <ul className="flex flex-col gap-0.5 text-[13px]">
            {BUFFS.filter((b) => g.scopes.includes(b.scope)).map((b) => (
              <BuffRow key={b.id} buff={b} tone="plain" count={h?.count(b.id)} />
            ))}
          </ul>
        </Section>
      ))}
    </>
  );
}

/** One raid picked: missing first in amber, then covered with a ✓; group buffs by group; Blessings, classes down. */
function RaidList({ buffs, bench }: { buffs: RaidBuffList; bench?: readonly LineupPerson[] }) {
  const part = (scopes: string[]) => [...buffs.missing.filter((b) => scopes.includes(b.scope)).map((b) => ({ b, missing: true })), ...buffs.present.filter((c) => scopes.includes(c.buff.scope)).map((c) => ({ b: c.buff, missing: false }))];
  const sections = [
    { title: T.raidBuffs, rows: part(["raid", "resist"]) },
    { title: T.bossDebuffs, rows: part(["boss"]) },
    { title: T.utility, rows: buffs.present.filter((c) => c.buff.scope === "target").map((c) => ({ b: c.buff, missing: false })) },
  ];
  const groups = buffs.groups.map((g, i) => ({ g, i })).filter(({ g }) => g.length > 0);
  const plan = buffs.blessings;
  return (
    <>
      {sections
        .filter((s) => s.rows.length > 0)
        .map((s) => (
          <Section key={s.title} title={s.title}>
            <ul className="flex flex-col gap-0.5 text-[13px]">
              {s.rows.map(({ b, missing }) => (
                <BuffRow key={b.id} buff={b} tone={missing ? "missing" : "have"} bench={missing ? bench : undefined} />
              ))}
            </ul>
          </Section>
        ))}
      {groups.length > 0 && (
        <Section title={D.groups}>
          {groups.map(({ g, i }) => (
            <p key={i} className="text-[13px] leading-snug text-zinc-300">
              <span className="text-zinc-400">{`${T.group(i + 1)}: `}</span>
              {g.map((b) => b.buff.name).join(", ")}
            </p>
          ))}
        </Section>
      )}
      {plan && plan.rows.length > 0 && (
        <Section title={T.blessingsHeading}>
          <table className="text-[13px]" aria-label={D.blessingsLabel}>
            <thead>
              <tr>
                <td />
                {plan.rows.map((r) => (
                  <th key={r.key ?? r.name} scope="col" className="pr-4 text-left font-semibold text-zinc-200">
                    {r.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {plan.classes.map((c) => (
                <tr key={c}>
                  <th scope="row" className={`pr-4 text-left font-semibold ${classText(c)}`}>
                    {classWord(c)}
                  </th>
                  {plan.rows.map((r) => (
                    <td key={r.key ?? r.name} className="pr-4 text-zinc-300">
                      {r.byClass[c] ? T.blessingWord[r.byClass[c]] : ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}
    </>
  );
}

/** Pressing a buff lights everyone who brings it, across the page; the panel stays open (the owner). */
function BuffRow({ buff, tone, bench, count }: { buff: Buff; tone: "missing" | "have" | "plain"; bench?: readonly LineupPerson[]; count?: number }) {
  const h = useHighlight();
  const on = h?.light?.kind === "buff" && h.light.id === buff.id;
  const givers = bench ? bench.filter((p) => canGive(buff.id, p.wowClass, [p.spec, p.offSpec])) : null;
  return (
    <li className={tone === "missing" ? "text-[#ffe08a]" : tone === "have" ? "text-zinc-200" : "text-zinc-300"} data-dock-row={buff.id} data-tone={tone}>
      <button type="button" aria-pressed={on} onClick={() => h?.toggle({ kind: "buff", id: buff.id })} className={`-mx-1.5 flex min-h-7 w-full cursor-pointer items-center gap-2 rounded px-1.5 text-left hover:bg-zinc-800 pointer-coarse:min-h-11 ${on ? "bg-indigo-900 text-white ring-1 ring-indigo-400 hover:bg-indigo-900" : ""}`}>
        {tone === "have" && (
          <span className="text-emerald-400" aria-hidden="true">
            ✓
          </span>
        )}
        {/* Its name for screen readers is one string, starting with the words that show (WCAG 2.5.3). */}
        <span className="min-w-0" aria-hidden="true">
          {buff.name}
        </span>
        <span className="sr-only">{buff.name + D.givers(h?.count(buff.id) ?? 0) + (tone === "have" ? `, ${D.covered}` : "")}</span>
        {count !== undefined && (
          <span className={`ml-auto text-xs ${count ? "text-zinc-400" : "text-zinc-600"}`} aria-hidden="true">
            {count}
          </span>
        )}
      </button>
      {givers && (
        // Tucked under its buff, but below a lit buff's box so the box never covers it (QA).
        <span className={`${on ? "mt-0.5" : "-mt-1"} block pb-1 text-xs text-zinc-400`} data-bench-givers>
          {givers.length
            ? D.bench(
                givers
                  .slice(0, 3)
                  .map((p) => firstName(p))
                  .join(", "),
                givers.length - 3,
              )
            : D.benchNobody}
        </span>
      )}
    </li>
  );
}
