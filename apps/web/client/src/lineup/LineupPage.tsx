import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Link, useBlocker, useSearch } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { DndContext, DragOverlay, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { Gate, secondaryClass, type GateControl } from "../App.js";
import { useLiveGuild } from "../LiveUpdates.js";
import { PAGES } from "../pages.js";
import { text, listNames } from "../text.js";
import { clockOf, dayOf, rangeOf, shortDate, zoneName } from "../schedule/api.js";
import { sizeTile } from "../schedule/parts.js";
import { useMedia } from "../schedule/NightWho.js";
import { PlayerCardBody } from "./PlayerCard.js";
import { getSheet, isSub, postNow, saveSheet, SUB_GROUP, undoLockSheet, type LineupCard, type LineupPerson, type LineupRaid, type Refetch, type SavedTo, type RaidPublishState, type SaveMode, type SheetData, type SpecRole, type Spot, type SpotSpec } from "./api.js";
import {
  bench,
  buffsOf,
  cardFill,
  cardOfRaid,
  alsoIn,
  clashes,
  elsewhere,
  fill,
  fillOffered,
  firstName,
  moveCard,
  nextSubSlot,
  openSlot,
  orderOf,
  orderedCards,
  place,
  roleCounts,
  roleIn,
  same,
  sameSheet,
  setSpec,
  spotAt,
  spotOn,
  subsOf,
  supply,
  takeOut,
  type At,
  type BenchFilter,
  type Change,
  type Sheet,
} from "./sheet.js";
import { PlateBody, plateClass, RoleGlyph } from "./Plate.js";
import { classBg, classText } from "../components/classColors.js";
import { BuffDock, BuffsLine, DockContext, useDock, type Dock, type DockRaid } from "./BuffDock.js";
import { cardsPerRow, cardWidth, groupCols } from "./cardLayout.js";
import { CardFitContext, useCardFitValue } from "./cardFit.js";
import { badgeLit, HighlightContext, lights, pressBench, sameLight, useHighlight, type BenchPick, type Light, type LightOf } from "./highlight.js";
import { tokenCounts, tokenSlots } from "./tierTokens.js";
import { RaidHeadRow, TokenHeaders } from "./TokenLine.js";
import { BUFFS, canGive } from "./buffList.js";
import { counted, keptOutSpots, savedElsewhere, savedShortName, specIn, takeOutSaved } from "./sheet.js";
import { ReadOnlyLineup } from "./ReadOnly.js";
import { Menu } from "../components/Menu.js";

// The lineup builder (the design canvas's night sheet): one sheet for a whole
// raid night. Tonight's raids are cards in the order they run; each card has
// its own Bench, and its raids side by side in groups of five. Officers drag
// a person onto a spot (or click the person, then the spot), switch the spec
// they play with the MS and OS badges, and Save draft or Publish night. Undo
// takes back one change at a time. On a phone it's one group at a time.

const T = text.lineup;
const CLASS_WORD: Record<string, string> = text.roster.className;
const ROLES: SpecRole[] = ["TANK", "HEALER", "DAMAGE"];
const COLORS_KEY = "rc-lineup-class-colors";
const ROLE_RANK: Record<SpecRole, number> = { TANK: 0, HEALER: 1, DAMAGE: 2 };
const ROLE_CHIP: Record<SpecRole, string> = { TANK: "bg-[#3b1414] text-[#fca5a5]", HEALER: "bg-[#0f2e1a] text-[#86efac]", DAMAGE: "bg-[#10223f] text-[#93c5fd]" };
const ROLE_FILTER_TEXT: Record<SpecRole, string> = { TANK: "text-[#fca5a5]", HEALER: "text-[#86efac]", DAMAGE: "text-[#93c5fd]" };
const btn = "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-[10px] border border-line-strong px-3.5 text-sm font-semibold whitespace-nowrap text-zinc-100 hover:bg-zinc-800 disabled:cursor-default disabled:opacity-45";
const btnSm = "inline-flex min-h-8 pointer-coarse:min-h-11 items-center justify-center gap-1.5 rounded-lg border border-line-strong px-2.5 text-[13px] font-semibold whitespace-nowrap text-zinc-100 hover:bg-zinc-800 disabled:cursor-default disabled:opacity-45";
const primary = "inline-flex min-h-10 items-center justify-center rounded-[10px] border border-accent bg-accent px-3.5 text-sm font-semibold whitespace-nowrap text-white hover:bg-indigo-500 disabled:opacity-60";
const chip = "rounded-full px-2 py-0.5 text-xs whitespace-nowrap";

export function LineupPage() {
  return <Gate focus wide open={(person, control) => <Lineup control={control} me={person.id} />} />;
}

function Lineup({ control, me }: { control: GateControl; me: string }) {
  const search = useSearch({ from: "/lineup" });
  const id = search.night ?? "00000000-0000-0000-0000-000000000000";
  const query = useQuery({ queryKey: ["lineup", id], queryFn: () => getSheet(id), enabled: search.night !== undefined && !search.raid, refetchOnWindowFocus: false });
  const result = query.data;
  useEffect(() => {
    if (!result) return;
    if (result.status === "signedOut") control.signedOut();
    if (result.status === "closed" && result.reason !== "not_allowed") control.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);
  if (search.night === undefined) return <Gone />;
  if (search.raid) return <ReadOnlyLineup nightId={id} raidId={search.raid} control={control} />;
  if (!result || result.status === "signedOut") return <p className="text-sm text-muted" role="status">{T.loading}</p>;
  if (result.status === "notFound") return <Gone />;
  if (result.status === "closed") return result.reason === "not_allowed" ? <Notice back={id}>{T.noAccess}</Notice> : <p role="status">{T.loading}</p>;
  if (result.status !== "ok") return <p role="alert">{text.unreachable}</p>;
  return <Builder key={id} me={me} first={result.data} refetch={() => query.refetch().then((r) => (r.data?.status === "ok" ? r.data.data : undefined))} control={control} />;
}

function Gone() {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-zinc-300">{T.gone}</p>
      <Link to={PAGES.schedule} className={secondaryClass}>
        {text.night.back}
      </Link>
    </div>
  );
}

/** Leave with unsaved changes? A real modal dialog: the page behind is out of reach, Esc stays. */
function LeaveDialog({ T: W, btn: b, primary: p, onSave, onLeave, onStay }: { T: typeof T; btn: string; primary: string; onSave: () => void; onLeave: () => void; onStay: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby="leave-title" aria-describedby="leave-body" onCancel={(e) => { e.preventDefault(); onStay(); }} className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-[14px] border border-line bg-surface p-4 text-zinc-100 backdrop:bg-black/60">
      <div className="flex flex-col gap-3">
        <h3 id="leave-title" className="text-base font-bold">{W.leaveTitle}</h3>
        <p id="leave-body" className="text-sm text-muted">{W.leaveBody}</p>
        <div className="flex flex-col gap-2 [&>button]:min-h-11">
          <button type="button" className={p} onClick={onSave}>
            {W.leaveSave}
          </button>
          <button type="button" className={b} onClick={onLeave}>
            {W.leaveDiscard}
          </button>
          <button type="button" className={b} autoFocus onClick={onStay}>
            {W.leaveStay}
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** About 300 px a group at most, so a 10's two groups never stretch its plates. */
const GROUPS_WIDTH: Record<number, string> = { 1: "max-w-[300px]", 2: "max-w-[606px]", 3: "max-w-[912px]", 4: "max-w-[1218px]" };
export const groupsWidth = (groups: number) => GROUPS_WIDTH[groups] ?? "max-w-[2442px]";

function Notice({ back, children }: { back: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-zinc-300">{children}</p>
      <Link to={PAGES.night} search={{ id: back }} className={secondaryClass}>
        {T.back}
      </Link>
    </div>
  );
}

type Step = { sheet: Sheet; label: string };
type Pick = { key: string; at?: At } | null;
/** `retry`: a save to offer again with more raids (Publish both); `unlock`: a locked-in raid to offer Unlock for. */
type Banner = { tone: "problem" | "done" | "info"; words: string; theirs?: boolean; over?: number; retry?: SaveMode; unlock?: string; who?: SavedTo; undoLock?: string; mode?: SaveMode; quiet?: boolean } | null;

/** A raid's name as the phone's tabs write it: "Barrow 1" for "Barrow Deeps 1". */
const shortRaid = (name: string, cardShort: string) => name.replace(/^[^ ]+ [^ ]+ /, `${cardShort.split(" ")[0]} `);

/** The first locked-in raid whose spots differ between two sheets, if any. */
function touchedLocked(from: Sheet, to: Sheet, final: readonly string[]): string | undefined {
  const key = (x: Sheet, id: string) => spotsKey(x.spots.filter((s) => s.raidId === id));
  return final.find((id) => key(from, id) !== key(to, id));
}
/** Fill skips locked-in raids: their spots stay as they are. */
function keepLocked(from: Sheet, change: Change, final: readonly string[]): Change {
  const held = new Set(final);
  return { ...change, sheet: { ...change.sheet, spots: [...change.sheet.spots.filter((s) => !held.has(s.raidId)), ...from.spots.filter((s) => held.has(s.raidId))] } };
}

const saved = (d: SheetData): Sheet => ({ spots: d.spots.filter((s) => !d.carried.includes(s.raidId)), order: orderOf(d.cards) });
const working = (d: SheetData): Sheet => ({ spots: d.spots, order: orderOf(d.cards) });

/**
 * Unsaved work is kept in this tab's session storage, with who made it, so
 * being signed out (or a reload) never loses it. It comes back only for the
 * same officer and over the same save it started from; over someone's newer
 * save it would quietly undo theirs. Raids that have come since it was kept
 * open with what's stored for them, and raids that left drop out, so a
 * restored sheet never empties a raid it didn't know.
 */
type Kept = { person: string; version: number; sheet: Sheet; from: Spot[] };
const spotsKey = (spots: readonly Spot[]) => spots.map((x) => `${x.raidId}:${x.group}:${x.slot}:${x.key}:${x.spec}`).sort().join("|");
// One key a person, so a leader's kept work and a test person's (View as) never touch.
const unsavedKey = (night: string, me: string) => `lineup-unsaved:${night}:${me}`;
function readUnsaved(d: SheetData, me: string): { sheet: Sheet | null; dropped: boolean; changed: string[] } {
  try {
    const raw = sessionStorage.getItem(unsavedKey(d.night.id, me));
    if (!raw) return { sheet: null, dropped: false, changed: [] };
    const kept = JSON.parse(raw) as Kept;
    if (kept.person !== me || !Array.isArray(kept.sheet?.spots) || !Array.isArray(kept.sheet?.order)) {
      sessionStorage.removeItem(unsavedKey(d.night.id, me));
      return { sheet: null, dropped: false, changed: [] };
    }
    if (kept.version !== d.version) {
      sessionStorage.removeItem(unsavedKey(d.night.id, me));
      return { sheet: null, dropped: true, changed: [] };
    }
    const now = new Set(d.raids.map((r) => r.id));
    const knew = new Set(kept.sheet.order);
    const people = new Set(d.people.map((p) => p.key));
    // A raid whose stored lineup changed since the work was kept (moved away,
    // saved elsewhere and moved back) opens with what's stored now.
    const stored = working(d).spots;
    const from = Array.isArray(kept.from) ? kept.from : [];
    const changed = d.raids.filter((r) => knew.has(r.id) && spotsKey(from.filter((x) => x.raidId === r.id)) !== spotsKey(stored.filter((x) => x.raidId === r.id)));
    const fresh = new Set([...d.raids.filter((r) => !knew.has(r.id)).map((r) => r.id), ...changed.map((r) => r.id)]);
    const spots = [
      ...kept.sheet.spots.filter((x) => now.has(x.raidId) && !fresh.has(x.raidId) && people.has(x.key)),
      ...stored.filter((x) => fresh.has(x.raidId)),
    ];
    const order = [...kept.sheet.order.filter((id) => now.has(id)), ...orderOf(d.cards).filter((id) => !knew.has(id))];
    return { sheet: { spots, order }, dropped: false, changed: changed.map((r) => r.name) };
  } catch {
    return { sheet: null, dropped: false, changed: [] };
  }
}
function keepUnsaved(night: string, me: string, version: number, sheet: Sheet | null, from: Spot[] = []) {
  try {
    if (sheet) sessionStorage.setItem(unsavedKey(night, me), JSON.stringify({ person: me, version, sheet, from } satisfies Kept));
    else sessionStorage.removeItem(unsavedKey(night, me));
  } catch {
    // Storage full or off: the sheet still works, it just isn't kept.
  }
}

function Builder({ first, refetch, control, me }: { first: SheetData; refetch: Refetch; control: GateControl; me: string }) {
  const [restored] = useState(() => readUnsaved(first, me));
  const [data, setData] = useState(first);
  const [base, setBase] = useState(() => saved(first));
  const [sheet, setSheet] = useState(() => restored.sheet ?? working(first));
  const [history, setHistory] = useState<Step[]>([]);
  const [version, setVersion] = useState(first.version);
  const [lineupState, setLineupState] = useState(first.state);
  const [cardKey, setCardKey] = useState(() => orderedCards(first.cards, (restored.sheet ?? working(first)).order)[0]?.key ?? "");
  const [pick, setPick] = useState<Pick>(null);
  // The Bench's filter and the page's one highlight (highlight.ts): a Bench pill sets both, anything else lit replaces only the light.
  const [benchPick, setBenchPick] = useState<BenchPick>({ filter: "ALL", cls: null });
  const { filter, cls } = benchPick;
  const [light, setLight] = useState<Light | null>(null);
  const [classColors, setClassColors] = useState(() => typeof localStorage !== "undefined" && localStorage.getItem(COLORS_KEY) === "1");
  const [reorder, setReorder] = useState(false);
  const [saving, setSaving] = useState<"draft" | "publish" | "raid" | null>(null);
  const [banner, setBanner] = useState<Banner>(() => (restored.sheet ? { tone: "info", words: restored.changed.length ? `${T.restored} ${T.restoredChanged(listNames(restored.changed))}` : T.restored } : restored.dropped ? { tone: "info", words: T.restoreDropped } : null));
  const [announce, setAnnounce] = useState("");
  const highlight = useMemo(
    () => ({
      light,
      bench: benchPick,
      toggle: (l: LightOf) => setLight((was) => (sameLight(was, l) ? null : { ...l, n: Date.now() })),
      count: (id: string) => (data ? data.people.filter((p) => p.state === "IN" && canGive(id, p.wowClass, [p.spec, p.offSpec])).length : 0),
    }),
    [light, benchPick, data],
  );
  const pressBenchPill = (press: { filter: BenchFilter } | { cls: string }) => {
    const next = pressBench(light, benchPick, press, Date.now());
    setBenchPick(next.bench);
    setLight(next.light);
  };
  const [dragging, setDragging] = useState<{ key: string; at?: At } | null>(null);
  const desktop = useMedia("(min-width: 820px)");

  const cards = useMemo(() => orderedCards(data.cards, sheet.order), [data.cards, sheet.order]);
  const card = cards.find((c) => c.key === cardKey) ?? cards[0];
  // The buffs strip: the raid picked in it, and whether its panel is up (the fluid layout, the owner). Leaving the tab drops the pick.
  const [dockRaid, setDockRaid] = useState<string | null>(null);
  const [dockOpen, setDockOpen] = useState(false);
  useEffect(() => setDockRaid(null), [card?.key]);
  const dock: Dock = useMemo(() => ({ raidId: dockRaid, open: dockOpen, pick: setDockRaid, setOpen: setDockOpen }), [dockRaid, dockOpen]);
  // Escape goes to the strip first while it has a raid picked or its panel up (it steps back one thing at a time).
  const dockBusy = useRef(false);
  dockBusy.current = dockRaid !== null || dockOpen;
  const dirty = !sameSheet(sheet, base);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  // What the work started from: the saved sheet, plus any copied raid as it was copied.
  const from = useMemo(() => [...base.spots, ...data.spots.filter((x) => data.carried.includes(x.raidId) && !base.spots.some((b) => b.raidId === x.raidId))], [base, data.spots, data.carried]);
  useEffect(() => keepUnsaved(data.night.id, me, version, dirty ? sheet : null, from), [data.night.id, me, version, dirty, sheet, from]);
  const ctx = useMemo(() => ({ cards: data.cards, raids: data.raids, people: data.people }), [data]);
  const personOf = useCallback((key: string) => data.people.find((p) => p.key === key), [data.people]);

  // Someone else's save arrives with live updates: taken in quietly unless this sheet has changes of its own.
  const live = useLiveGuild(data.guildId);
  const draggingRef = useRef(dragging);
  draggingRef.current = dragging;
  // Live updates skip our own save's echo for a moment, so a save of someone
  // else's right after ours would wait for the next change: look once more.
  const [recheck, setRecheck] = useState(0);
  useEffect(() => {
    if (recheck === 0) return;
    const t = setTimeout(() => setLook((n) => n + 1), 3000);
    return () => clearTimeout(t);
  }, [recheck]);
  const [look, setLook] = useState(0);
  useEffect(() => {
    if (live.revision === 0 && look === 0) return;
    void refetch().then((next) => {
      if (!next) return;
      if (next.version === version) return takeRaids(next);
      if (!dirty && !draggingRef.current) adopt(next);
      else {
        takeRaids(next);
        setBanner({ tone: "info", words: T.theirsNewer(next.savedBy), theirs: true, over: next.version });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.revision, look]);

  /**
   * The night's raids changed under the sheet (a raid closed, cancelled, moved
   * away or here): spots of raids gone leave the sheet, its saved copy and
   * every Undo step; a raid that arrived brings its stored spots. The rest of
   * the work stays, and saving then sends the night's raids as they are now.
   * Their stored rows aren't touched, so a reopened raid brings them back.
   */
  function takeRaids(next: SheetData) {
    // Only over the same save: a newer save of someone else's is theirs to offer, not to take in.
    const sameSave = next.version === version;
    const now = new Set(next.raids.map((r) => r.id));
    const was = new Set(data.raids.map((r) => r.id));
    const gone = data.raids.filter((r) => !now.has(r.id));
    const came = next.raids.filter((r) => !was.has(r.id));
    // A raid still here whose stored lineup changed without this sheet (saved
    // on another night it visited, while this page was away) takes what's stored.
    const stale = next.raids.filter((r) => sameSave && was.has(r.id) && spotsKey(next.spots.filter((x) => x.raidId === r.id)) !== spotsKey(data.spots.filter((x) => x.raidId === r.id)));
    const fresh = new Set([...came.map((r) => r.id), ...stale.map((r) => r.id)]);
    const arrived = next.spots.filter((s) => fresh.has(s.raidId));
    setData((d) => ({ ...next, spots: [...d.spots.filter((x) => now.has(x.raidId) && !fresh.has(x.raidId)), ...arrived] }));
    if (gone.length === 0 && fresh.size === 0) return;
    const fitWith = (add: Spot[]) => (x: Sheet): Sheet => ({ spots: [...x.spots.filter((s) => now.has(s.raidId) && !fresh.has(s.raidId)), ...add], order: [...x.order.filter((id) => now.has(id)), ...came.map((r) => r.id)] });
    const fit = fitWith(arrived);
    setSheet(fit);
    // A copied lineup isn't saved yet, so it counts as a change.
    setBase(fitWith(arrived.filter((s) => !next.carried.includes(s.raidId))));
    setHistory((h) => h.map((step) => ({ ...step, sheet: fit(step.sheet) })));
    setPick((p) => (p?.at && !now.has(p.at.raidId) ? null : p));
    const renamed = next.raids.some((r) => was.has(r.id) && data.raids.find((x) => x.id === r.id)?.name !== r.name);
    const words = [gone.length ? T.raidsGone(listNames(gone.map((r) => r.name))) : "", came.length ? T.raidsCame(listNames(came.map((r) => r.name))) : "", stale.length ? T.restoredChanged(listNames(stale.map((r) => r.name))) : "", renamed ? T.renumbered : ""].filter(Boolean).join(" ");
    setBanner({ tone: "info", words });
  }

  function adopt(next: SheetData) {
    setData(next);
    setBase(saved(next));
    setSheet(working(next));
    setVersion(next.version);
    setLineupState(next.state);
    setHistory([]);
    setPick(null);
    setBanner(null);
  }

  const [lockedHit, setLockedHit] = useState<string | null>(null);
  // The player card's space (desktop): a locked raid's line takes it at the height the picked person's card had, so nothing moves (UX).
  const cardSpace = useRef<HTMLDivElement>(null);
  // On a short screen the Bench's column scrolls under a tall card; letting go puts it back, so the Bench returns where it was.
  const benchColumn = useRef<HTMLDivElement>(null);
  const anyPick = !!pick;
  useLayoutEffect(() => {
    if (!anyPick && benchColumn.current) benchColumn.current.scrollTop = 0;
  }, [anyPick]);
  const keptHeight = useRef(0);
  useLayoutEffect(() => {
    const el = cardSpace.current;
    if (!el) return;
    const keep = () => {
      if (el.querySelector("[data-selection]") && !el.querySelector("[data-locked-note]")) keptHeight.current = el.getBoundingClientRect().height;
    };
    const seen = new ResizeObserver(keep);
    seen.observe(el);
    keep();
    return () => seen.disconnect();
  });
  useLayoutEffect(() => {
    const el = cardSpace.current;
    if (!el) return;
    const picked = !!el.querySelector("[data-selection]");
    const locked = !!el.querySelector("[data-locked-note]");
    if (locked && !picked && keptHeight.current) el.style.setProperty("height", `${keptHeight.current}px`);
    else {
      el.style.removeProperty("height");
      if (!picked) keptHeight.current = 0;
    }
  });
  const finalRef = useRef(data.final);
  finalRef.current = data.final;
  const apply = useCallback(
    (change: Change) => {
      // Someone saved to another copy of that raid can't go in it: say so, and nothing moves.
      if (change.blocked && !data.night.cancelled) {
        setAnnounce(change.blocked);
        setBanner({ tone: "problem", words: change.blocked, ...(change.savedTo ? { who: change.savedTo } : {}) });
        return;
      }
      // A cancelled night's lineup can't change, so nothing on the sheet moves.
      if (!change.label || data.night.cancelled) return;
      // Nor does a locked-in raid's: one line says so, with Unlock (UX).
      const hit = touchedLocked(sheet, change.sheet, data.final);
      if (hit) {
        // In the picked person's space (desktop) or over the Publish bar (phone), never a banner that moves the sheet (UX).
        setLockedHit(hit);
        setAnnounce(T.lockedNote(data.raids.find((r) => r.id === hit)?.name ?? ""));
        return;
      }
      setLockedHit(null);
      setHistory((h) => [...h, { sheet, label: change.label }]);
      setSheet(change.sheet);
      setAnnounce(change.label);
      setBanner((b) => (b?.tone === "done" ? null : b));
    },
    [sheet, data.night.cancelled, data.final, data.raids],
  );
  const undo = useCallback(() => {
    setHistory((h) => {
      const last = h.at(-1);
      if (!last) return h;
      // Undo never gets past Lock in: a raid locked in since keeps its spots, other raids' steps still undo (QA 39).
      setSheet((now) => keepLocked(now, { sheet: last.sheet, label: last.label }, finalRef.current).sheet);
      setAnnounce(T.undoTitle(last.label));
      setPick(null);
      return h.slice(0, -1);
    });
  }, []);

  // Lets go of everything picked or lit: the person, the buff, token or role pill, and the Bench's filter (the owner). The lineup itself never changes.
  const letGo = useCallback(() => {
    setPick(null);
    setLight(null);
    setBenchPick({ filter: "ALL", cls: null });
  }, []);

  // Ctrl/Cmd+Z undoes; Escape lets go of everything picked or lit.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.isContentEditable);
      if (typing || document.querySelector("dialog[open], [role=dialog], [role=menu]")) return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo();
      } else if (e.key === "Escape" && !dockBusy.current) letGo();
    };
    // Capture, so a menu or panel that Escape closes is still open when this looks (engineering review).
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [undo, letGo]);

  // A click on empty space lets go too (the owner): anywhere that isn't a control, a person, a spot
  // or an open panel, and never at the end of a drag, a scroll or a text selection.
  useEffect(() => {
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      down = { x: e.clientX, y: e.clientY };
    };
    const onClick = (e: MouseEvent) => {
      const from = down;
      down = null;
      if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 6) return;
      if (e.button !== 0 || String(window.getSelection() ?? "").length > 0) return;
      const at = e.target instanceof Element ? e.target : null;
      if (!at || at.closest(NOT_EMPTY)) return;
      if (document.querySelector("dialog[open], [role=dialog], [role=menu]")) return;
      letGo();
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("click", onClick);
    };
  }, [letGo]);

  // Leaving with unsaved changes asks first: closing the tab by the browser's
  // own question, a link on the site by ours (Save draft, Leave, Stay).
  const leaving = useBlocker({ shouldBlockFn: () => dirtyRef.current, enableBeforeUnload: () => dirtyRef.current, withResolver: true });
  const backRef = useRef<HTMLAnchorElement>(null);
  // Staying puts focus back where they left from.
  function stay() {
    leaving.reset?.();
    requestAnimationFrame(() => backRef.current?.focus());
  }


  const zone = data.timezone;
  const when = (iso: string | null) => (iso ? `${shortDate(iso, zone)}, ${clockOf(iso, zone)} ${zoneName(zone)}` : null);

  const raidName = (id: string) => data.raids.find((r) => r.id === id)?.name ?? "";
  const locked = useMemo(() => new Set(data.final), [data.final]);

  /** Save draft (no mode), Publish night, one raid's Publish, Lock in or Unlock: each saves the whole draft too. */
  async function save(mode: SaveMode = {}, over?: number): Promise<boolean> {
    const publishing = mode.publish || (mode.publishRaids?.length ?? 0) > 0;
    setSaving(mode.publish ? "publish" : publishing || mode.finalOn || mode.finalOff ? "raid" : "draft");
    const answer = await saveSheet(data.night.id, data.guildId, { version: over ?? version, order: orderOf(cards), spots: sheet.spots, ...mode });
    setSaving(null);
    if (answer.status === "ok") {
      const r = answer.data;
      setVersion(r.version);
      setLineupState(r.state);
      setBase(sheet);
      setHistory([]);
      setData((d) => ({ ...d, spots: sheet.spots, carried: [], savedAt: r.savedAt, publishedAt: r.publishedAt ?? d.publishedAt, raidStatus: r.raidStatus, final: r.final }));
      dirtyRef.current = false;
      setRecheck((n) => n + 1);
      // The state chip says it; a banner would push the sheet down.
      setBanner(null);
      const names = (ids: readonly string[]) => listNames(ids.map(raidName).filter(Boolean));
      if (mode.publish) {
        // Publish night names what it published and what it left out (UX).
        const left = data.raids.map((x) => x.id).filter((id) => !r.final.includes(id) && !(mode.publishRaids ?? []).includes(id));
        const words = r.published.length ? T.publishedNight(names(r.published), names(left)) : T.nothingNew;
        setBanner({ tone: "done", words, quiet: true });
        setAnnounce(words);
      } else if (mode.finalOn?.length && r.published.some((id) => mode.finalOn!.includes(id))) {
        // The lock publishes (the owner): say so, what's open, when Discord gets it, with an Undo that really undoes (UX).
        const done = mode.finalOn.filter((id) => r.published.includes(id));
        const open = done.reduce((n, id) => n + openSpots(id), 0);
        const postAt = data.postAt && new Date(data.postAt).getTime() > Date.now() ? T.lockedDiscordAt(when(data.postAt) ?? "") : T.lockedDiscordSoon;
        const words = T.lockedPublished(names(done), data.raidersSee, open, postAt);
        setBanner({ tone: "done", words, quiet: true, ...(done.length === 1 ? { undoLock: done[0]! } : {}) });
        setAnnounce(words);
      } else if (publishing) setAnnounce(r.published.length === 1 ? T.publishedRaid(raidName(r.published[0]!)) : data.raidersSee ? T.publishedToast : T.publishedToastOff);
      else if (mode.finalOn?.length) setAnnounce(T.lockedToast(names(mode.finalOn)));
      else if (mode.finalOff?.length) setAnnounce(T.unlockedToast(names(mode.finalOff)));
      else setAnnounce(T.savedToast);
      return true;
    }
    if (answer.status === "signedOut") {
      control.signedOut();
      return false;
    }
    if (answer.status === "closed") {
      control.reload();
      return false;
    }
    if (answer.status !== "refused") {
      setBanner({ tone: "problem", words: T.refusal.other });
      return false;
    }
    if (answer.code === "raids_changed") {
      const next = await refetch();
      if (next) takeRaids(next);
      setBanner({ tone: "problem", words: T.refusal.raids_changed });
      return false;
    }
    if (answer.code === "final") {
      // Someone locked a raid in since: its spots go back to how it's locked in, the rest of the work stays (QA 40).
      const next = await refetch();
      if (next) {
        const gone = new Set(answer.raidIds ?? next.final);
        const back = (x: Sheet): Sheet => ({ ...x, spots: [...x.spots.filter((s) => !gone.has(s.raidId)), ...next.spots.filter((s) => gone.has(s.raidId))] });
        setSheet(back);
        setHistory((h) => h.map((step) => ({ ...step, sheet: back(step.sheet) })));
        setData((d) => ({ ...d, final: next.final, finalBy: next.finalBy, raidStatus: next.raidStatus }));
        setPick(null);
        // After "Save mine over it" they've chosen theirs over the newer save, so the next save goes over it too (QA review 7).
        if (over !== undefined) setVersion(next.version);
        setBanner({ tone: "problem", words: T.refusal.final(listNames((answer.raidIds ?? []).map(raidName))), ...(over === undefined && next.version !== version ? { theirs: true, over: next.version } : {}) });
      } else setBanner({ tone: "problem", words: T.refusal.other });
      return false;
    }
    if (answer.code === "published_clash") {
      const more = answer.raidIds ?? [];
      setBanner({ tone: "problem", words: T.refusal.published_clash(listNames(answer.names ?? []), listNames(more.map(raidName))), retry: mode.finalOn?.length ? { ...mode, finalOn: [...mode.finalOn, ...more.filter((x) => !mode.finalOn!.includes(x))] } : { ...mode, publishRaids: [...(mode.publishRaids ?? []), ...more] }, ...(over !== undefined ? { over } : {}) });
      return false;
    }
    const names = listNames(answer.names ?? []);
    const R = T.refusal;
    const words =
      answer.code === "stale"
        ? R.stale(answer.savedBy ?? null, when(answer.savedAt ?? null))
        : answer.code === "not_in"
          ? R.not_in(names)
          : answer.code === "twice"
            ? R.twice(names)
            : answer.code === "no_os"
              ? R.no_os(names)
              : answer.code === "none_final"
                ? R.none_final(!desktop)
                : answer.code === "saved_elsewhere"
                  ? R.saved_elsewhere(names, (answer.names ?? []).length > 1, answer.savedTo?.length ? listNames(answer.savedTo.map((w) => w.raidName)) : null)
                : answer.code in R && typeof R[answer.code as keyof typeof R] === "string"
                  ? (R[answer.code as keyof typeof R] as string)
                  : R.other;
    setBanner({ tone: "problem", words, ...(answer.code === "stale" ? { theirs: true, over: answer.version, mode } : {}), ...(answer.code === "saved_elsewhere" && answer.savedTo?.length === 1 ? { who: answer.savedTo[0]! } : {}) });
    return false;
  }

  /** A raid's own controls: the lock (which publishes), and its ··· menu's Lock in and post now, or Post to Discord now once locked. */
  const raidAction = (raidId: string, what: "lockPost" | "post" | "lock" | "unlock") => {
    setLockedHit(null);
    const saved = what === "post" ? Promise.resolve(true) : save(what === "unlock" ? { finalOff: [raidId] } : { finalOn: [raidId] });
    void saved.then(async (ok) => {
      // Lock in and post now: once it's locked in (so published), it goes to Discord.
      if (!ok || what === "lock" || what === "unlock") return;
      const sent = await postNow(data.night.id, raidId);
      if (sent.ok) setAnnounce(T.postingNow(raidName(raidId)));
      else setBanner({ tone: "problem", words: T.postNowRefusal[sent.error] ?? T.postNowRefusal.other! });
      setRecheck((n) => n + 1);
    });
  };

  /** Back to the raid's lock, where Undo's press came from, rather than the page's body (QA). The redraws after an
   * Undo can replace the lock's button, so for a moment after each one focus that lands on the body goes back to it. */
  const focusLock = useRef<{ raidId: string; until: number } | null>(null);
  const putFocus = () => {
    const want = focusLock.current;
    if (!want || Date.now() > want.until) return void (focusLock.current = null);
    if (document.activeElement && document.activeElement !== document.body) return;
    // The one on screen: a phone may hold another copy out of sight.
    const locks: HTMLElement[] = Array.from(document.querySelectorAll(`[data-lock-raid="${CSS.escape(want.raidId)}"]`));
    locks.find((el) => el.getClientRects().length > 0)?.focus();
  };
  useEffect(() => {
    requestAnimationFrame(putFocus);
  });
  function lockFocus(raidId: string) {
    if (document.activeElement && document.activeElement !== document.body && !document.activeElement.closest("[data-banner]")) return;
    focusLock.current = { raidId, until: Date.now() + 1500 };
    (document.activeElement as HTMLElement | null)?.blur();
    requestAnimationFrame(putFocus);
  }

  /** Undo a lock-in: raiders see what they saw before it, and the raid is unlocked with its draft as it is (UX). */
  async function undoLock(raidId: string) {
    setSaving("raid");
    const answer = await undoLockSheet(data.night.id, data.guildId, { version, raidId });
    setSaving(null);
    if (answer.status === "ok") {
      const r = answer.data;
      setVersion(r.version);
      setLineupState(r.state);
      setData((d) => ({ ...d, raidStatus: r.raidStatus, final: r.final, publishedAt: r.publishedAt }));
      setRecheck((n) => n + 1);
      const words = T.undoneLock(raidName(raidId));
      setBanner({ tone: "info", words, quiet: true });
      setAnnounce(words);
      lockFocus(raidId);
      return;
    }
    if (answer.status === "signedOut") return control.signedOut();
    if (answer.status === "closed") return control.reload();
    lockFocus(raidId);
    setBanner({ tone: "problem", words: answer.status === "refused" && answer.code === "undo_gone" ? T.refusal.undo_gone : answer.status === "refused" && answer.code === "undo_clash" ? T.refusal.undo_clash(listNames(answer.names ?? []), listNames((answer.raidIds ?? []).map(raidName))) : answer.status === "refused" && answer.code === "stale" ? T.refusal.stale(answer.savedBy ?? null, when(answer.savedAt ?? null)) : T.refusal.other, ...(answer.status === "refused" && answer.code === "stale" ? { theirs: true } : {}) });
  }

  /** Empty spots a raid has now (subs aside), for the lock's message. */
  function openSpots(raidId: string) {
    const raid = data.raids.find((x) => x.id === raidId);
    if (!raid) return 0;
    return raid.groups * 5 - sheet.spots.filter((x) => x.raidId === raidId && !isSub(x)).length;
  }

  async function seeTheirs() {
    const next = await refetch();
    if (next) adopt(next);
  }

  // Picking and placing (click, then click).
  function pickPerson(key: string, at?: At) {
    if (pick && pick.key === key && ((!pick.at && !at) || (pick.at && at && same(pick.at, at)))) return setPick(null);
    if (pick && at && pick.key !== key) return placeAt(at);
    setPick({ key, at });
  }
  function placeAt(at: At, key = pick?.key) {
    if (!key) return;
    const p = personOf(key);
    if (!p) return;
    const fromBench = !pick?.at;
    const index = benchIndex(key);
    apply(place(sheet, ctx, key, at));
    setPick(null);
    // From the Bench, focus goes back there for the next person; a moved plate keeps it.
    if (fromBench) focusBench(index);
    else focusSpot(at);
  }
  /** Enter on a benched person: the first open spot on this card. */
  function placeFirstOpen(key: string) {
    for (const raidId of card?.raidIds ?? []) {
      // A locked-in raid is skipped: the first open spot is in one that can change (QA 37).
      if (data.final.includes(raidId)) continue;
      const raid = data.raids.find((r) => r.id === raidId);
      // So is another copy of a raid they're saved to: their own copy may have room.
      if (savedElsewhere(personOf(key), raid)) continue;
      for (let g = 1; raid && g <= raid.groups; g++) {
        const slot = openSlot(sheet, raidId, g);
        if (slot !== undefined) {
          const index = benchIndex(key);
          apply(place(sheet, ctx, key, { raidId, group: g, slot }));
          setPick(null);
          focusBench(index);
          return;
        }
      }
    }
    setBanner({ tone: "info", words: T.cardFull });
  }
  function drop(e: DragEndEvent) {
    const from = dragging;
    setDragging(null);
    if (!from || !e.over) return;
    const target = String(e.over.id);
    if (target === "bench") {
      if (from.at) {
        const s = spotAt(sheet, from.at);
        if (s) apply(takeOut(sheet, ctx, s));
      }
      return;
    }
    const [, raidId, group, slot] = target.split(":");
    if (!raidId) return;
    apply(place(sheet, ctx, from.key, { raidId, group: Number(group), slot: Number(slot) }));
    setPick(null);
  }
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  // Some raids published and none changed since reads "1/4 published", not "newer draft" (QA review 7).
  const raidIds = data.raids.map((r) => r.id);
  const partly = lineupState === "PUBLISHED_DRAFT" && raidIds.every((id) => data.raidStatus[id] !== "CHANGED");
  // The chip is the draft's alone; the publish line beside the buttons says what raiders see (the lock publishes).
  const stateWords = saving ? T.state.saving : dirty ? T.state.unsaved : lineupState === "NEW" ? T.state.nothing : T.state.saved;
  const stateTone = dirty ? "bg-[#3d331a] text-[#ffe08a]" : "bg-zinc-800 text-zinc-300";
  const published = lineupState === "PUBLISHED" || lineupState === "PUBLISHED_DRAFT";
  const inCount = data.people.filter((p) => p.state === "IN").length;
  const outPeople = data.people.filter((p) => p.state === "OUT");
  const endsAt = new Date(new Date(data.night.startsAt).getTime() + data.night.lengthMinutes * 60_000).toISOString();
  const title = T.title(dayOf(data.night.startsAt, zone), `${rangeOf(data.night.startsAt, endsAt, zone)} ${zoneName(zone)}`);
  const lastStep = history.at(-1);
  const copiedNote = data.carried.length > 0 && !data.night.cancelled;

  if (data.raids.length === 0) return <Notice back={data.night.id}>{T.noRaids}</Notice>;

  const stateChip = (
    <span className={`${chip} ${stateTone}`} role="status">
      {stateWords}
    </span>
  );
  // No Publish button: the lock publishes (the owner, 2027-01-01). On a phone one muted line says how far it's got; a desktop's raid tabs say it (UX).
  const publishLine = (
    <span className="ml-auto text-sm whitespace-nowrap text-muted" data-publish-line>
      {T.publishLine(raidIds.filter((id) => data.raidStatus[id] && data.raidStatus[id] !== "NONE").length, raidIds.length)}
    </span>
  );
  const buttons = (
    <>
      <button type="button" className={`${btn} lg:max-[1279px]:px-2.5`} onClick={undo} disabled={!lastStep} title={lastStep ? T.undoTitle(lastStep.label) : T.undoNone}>
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
        </svg>
        <span className="lg:max-[1279px]:sr-only">{T.undo}</span>
      </button>
      <button type="button" className={`${btn} lg:max-[1279px]:px-2.5`} onClick={() => void save()} disabled={saving !== null || data.night.cancelled}>
        {T.saveDraft}
      </button>
    </>
  );

  // It floats over the page and takes no space, so nothing moves from under the press that raised it (UX): bottom centre on a computer, just above the bottom bar on a phone.
  // "Lock in both?" is a question, not an error, so it's amber, and it stays until it's answered.
  const bannerTone = banner?.retry ? "border-amber-500 bg-[#2a2212] text-amber-100" : banner?.tone === "problem" ? "border-red-500 bg-[#2a1515]" : banner?.tone === "done" ? "border-green-800 bg-[#0f2e1a] text-green-200" : "border-accent-line bg-[#1b1d3a]";
  const bannerLine = banner && (
    <div role={banner.quiet ? undefined : banner.tone === "problem" && !banner.retry ? "alert" : "status"} data-banner className={`z-40 flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-sm shadow-[0_8px_28px_rgba(0,0,0,0.55)] ${desktop ? "fixed bottom-[calc(var(--dock-space,0px)+1.5rem)] left-1/2 z-50 w-max max-w-[min(880px,calc(100vw-2rem))] -translate-x-1/2" : `absolute inset-x-3 bottom-full ${light ? "mb-[calc(var(--dock-space,0px)+3.75rem)]" : "mb-[calc(var(--dock-space,0px)+0.5rem)]"}`} ${bannerTone}`}>
      <span className="grow">{banner.words}</span>
      {banner.who && <WhoLink saved={banner.who} />}
      {banner.undoLock && (
        <button type="button" className={btnSm} onClick={() => void undoLock(banner.undoLock!)} disabled={saving !== null} aria-label={T.undoLockLabel(raidName(banner.undoLock))}>
          {T.undoLock}
        </button>
      )}
      {banner.theirs && (
        <>
          <button type="button" className={btnSm} onClick={() => void seeTheirs()}>
            {T.seeTheirs}
          </button>
          {banner.over !== undefined && (
            <button type="button" className={btnSm} onClick={() => void save(banner.mode ?? {}, banner.over)}>
              {T.saveMineOver}
            </button>
          )}
        </>
      )}
      {banner.retry && (
        <>
          <button type="button" className={btnSm} onClick={() => void save(banner.retry, banner.over)}>
            {T.publishBoth}
          </button>
          <button type="button" className={btnSm} onClick={() => setBanner(null)}>
            {T.cancel}
          </button>
        </>
      )}
      {banner.unlock && (
        <button type="button" className={btnSm} onClick={() => raidAction(banner.unlock!, "unlock")}>
          {T.unlock}
        </button>
      )}
      {!banner.retry && (
        <button type="button" className={btnSm} onClick={() => setBanner(null)}>
          {text.close}
        </button>
      )}
    </div>
  );

  const sup = supply(data.people);
  const headWords = data.night.kind === "MANDATORY" ? (
    <>
      {T.headIn(inCount)}
      <span className="hidden min-[1600px]:inline">{` · ${T.headTank(sup.canTank)} · ${T.headHeal(sup.canHeal)}`}</span>
      {outPeople.length > 0 ? ` · ${T.headOut(outPeople.length)}` : ""}
    </>
  ) : (
    T.summaryOff(inCount)
  );
  // One line (layout B, the owner): the night on the left; Saved, Undo, Save draft and the short status on the right.
  const header = desktop ? (
    <div className="flex min-w-0 items-center gap-3" data-title-bar>
      <Link ref={backRef} to={PAGES.night} search={{ id: data.night.id }} aria-label={T.backLabel} className="inline-flex min-h-6 shrink-0 items-center text-sm text-indigo-300 hover:underline">
        {T.backShort}
      </Link>
      {/* Where room is short, the team goes first (the top bar has it) and a long one is cut with its full name on hover; then the count, and Undo keeps only its icon. The time always shows (UX). Nothing here may push the status past the window (engineering). */}
      <h2 className="shrink-0 text-[19px] font-bold whitespace-nowrap" title={title}>{title}</h2>
      <span className="min-w-0 truncate text-xs font-semibold tracking-[0.06em] whitespace-nowrap text-indigo-300 uppercase max-[1279px]:hidden" title={data.teamName}>{data.teamName}</span>
      <span className="min-w-0 shrink-0 text-[13px] whitespace-nowrap text-muted max-[1279px]:hidden" title={T.supply(sup)}>
        {headWords}
      </span>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {stateChip}
        {buttons}
        {!data.night.cancelled && (
          <>
            <span className="mx-1 h-8 w-px bg-line-strong max-[1000px]:hidden" aria-hidden="true" />
            <StatusLines data={data} published={published} postWhen={when(data.postAt)} />
          </>
        )}
      </div>
    </div>
  ) : (
    <div className="flex flex-wrap items-end justify-between gap-2.5">
      <div className="flex min-w-0 flex-col gap-0.5">
        <Link ref={backRef} to={PAGES.night} search={{ id: data.night.id }} className="mb-1 inline-flex min-h-6 items-center self-start text-sm text-indigo-300 pointer-coarse:min-h-11 hover:underline">
          {T.back}
        </Link>
        <span className="text-xs font-semibold tracking-[0.06em] text-indigo-300 uppercase">{T.eyebrow(data.teamName)}</span>
        <h2 className="text-xl font-bold lg:text-[22px]">{title}</h2>
        <span className="text-[13px] text-muted">{data.night.kind === "MANDATORY" ? T.summary(inCount, outPeople.length) : T.summaryOff(inCount)}</span>
      </div>
    </div>
  );

  const pickedPerson = pick ? personOf(pick.key) : undefined;
  const lockedName = lockedHit ? raidName(lockedHit) : "";
  const lockedLine = lockedHit && (
    <div role="status" data-locked-note className="flex items-center gap-2 rounded-xl border border-indigo-400 bg-indigo-950 px-3 py-1.5 text-sm">
      <span className="grow">{T.lockedNote(lockedName)}</span>
      <button type="button" className={btnSm} onClick={() => raidAction(lockedHit, "unlock")}>
        {T.unlock}
      </button>
      <button type="button" className={btnSm} onClick={() => setLockedHit(null)}>
        {text.close}
      </button>
    </div>
  );
  const shared = { data, sheet, cards, card: card!, ctx, pick, setPick, pickPerson, placeAt, placeFirstOpen, apply, personOf, classColors, dragging, say: (words: string) => setBanner({ tone: "info", words }), base, busy: saving !== null, raidAction, when, phone: !desktop, hitLocked: (raidId: string) => { setLockedHit(raidId); setAnnounce(T.lockedNote(data.raids.find((r) => r.id === raidId)?.name ?? "")); } };
  // The player card above the Bench (layout B, the owner): the locked-in line, the picked person, or a dashed
  // box saying what to do. Its space is always there, at a fixed height, so picking never moves the Bench.
  const nobodyCard = (
    <p className="flex h-full items-center justify-center rounded-xl border border-dashed border-line-strong px-3 text-center text-[13px] text-muted" data-player-card-empty>
      {T.pickHint}
    </p>
  );
  const lockedCard = <div className="flex h-full items-center [&>*]:w-full">{lockedLine}</div>;
  const dockRaids: DockRaid[] = card!.raidIds.flatMap((id) => {
    const r = data.raids.find((x) => x.id === id);
    return r ? [{ id: r.id, label: r.label, short: card!.raidIds.length > 1 ? shortRaid(r.name, card!.short) : card!.short, buffs: buffsOf(sheet, data.people, r) }] : [];
  });
  const pickedCard = pickedPerson ? <SelectionBox {...shared} person={pickedPerson} when={when} /> : nobodyCard;
  const playerCard = lockedLine ? lockedCard : pickedCard;

  return (
    <HighlightContext.Provider value={highlight}>
    <DockContext.Provider value={dock}>
    <div className={`flex flex-col gap-3 ${desktop ? "-mt-3 lg:-mt-7 -mb-10 h-[calc(100dvh-5.75rem)] min-h-[560px]" : "pb-[calc(5.5rem+var(--dock-space,0px)+env(safe-area-inset-bottom))]"} ${classColors ? "class-plates" : ""} ${light ? "focusing" : ""}`}>
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
      {header}
      {desktop && bannerLine}
      {leaving.status === "blocked" && <LeaveDialog T={T} btn={btn} primary={primary} onSave={() => void save().then((ok) => (ok ? leaving.proceed() : stay()))} onLeave={() => { keepUnsaved(data.night.id, me, version, null); leaving.proceed(); }} onStay={stay} />}
      {copiedNote && (
        <p role="note" className="rounded-xl border border-accent-line bg-accent-soft px-3 py-2 text-sm">
          {(() => {
            const carried = data.carried.map((id) => data.raids.find((r) => r.id === id)?.name ?? "").filter(Boolean);
            return T.copied(listNames(carried), carried.length);
          })()}
        </p>
      )}
      {data.night.cancelled && <p role="note" className="rounded-xl border border-line-strong bg-surface px-3 py-2 text-sm text-zinc-300">{T.cancelled}</p>}
      {desktop ? (
        <DndContext
          sensors={sensors}
          autoScroll
          onDragStart={(e: DragStartEvent) => {
            const d = e.active.data.current as { key: string; at?: At } | undefined;
            if (d) setDragging(d);
          }}
          onDragCancel={() => setDragging(null)}
          onDragEnd={drop}
        >
          <Cards cards={cards} current={card!.key} onPick={(k) => { setCardKey(k); setPick(null); setBenchPick({ filter: "ALL", cls: null }); setLight((l) => (l?.kind === "bench" ? null : l)); }} reorder={reorder} setReorder={setReorder} onMove={(k, by) => apply(moveCard(sheet, data.cards, k, by))} sheet={sheet} ctx={ctx}
            statusFor={(id) => statusOf({ data, sheet, base }, id)}
            classColors={classColors} setClassColors={(on) => { setClassColors(on); localStorage.setItem(COLORS_KEY, on ? "1" : "0"); }} />
          <div className="grid min-h-0 flex-1 grid-cols-[267px_minmax(0,1fr)] items-stretch gap-3 min-[1800px]:grid-cols-[511px_minmax(0,1fr)] min-[3000px]:grid-cols-[755px_minmax(0,1fr)]">
            <div ref={benchColumn} className="@container flex min-h-0 flex-col gap-3 overflow-y-auto" data-bench-column>
              {/* Nobody picked, a fixed height; someone picked, as tall as their card, pushing the Bench down (the owner, 2027-01-02). */}
              {/* A locked raid's line shows over a picked person's card, in its space, so nothing moves (UX). The card is
                  never cut (QA): on a short screen the column scrolls, and the Bench keeps room for four people. */}
              <div ref={cardSpace} className={pickedPerson ? "relative shrink-0" : "h-[98px] shrink-0 @[420px]:h-[68px]"} data-player-card>
                {pickedPerson && lockedLine ? (
                  <>
                    <div className="invisible" aria-hidden="true">{pickedCard}</div>
                    <div className="absolute inset-0">{lockedCard}</div>
                  </>
                ) : (
                  playerCard
                )}
              </div>
              <BenchPanel {...shared} filter={filter} cls={cls} press={pressBenchPill} outPeople={outPeople} when={when} />
            </div>
            <CardArea {...shared} />
          </div>
          <DragOverlay dropAnimation={null}>{dragging ? <Ghost person={personOf(dragging.key)} spec={dragging.at ? (spotAt(sheet, dragging.at)?.spec ?? "MAIN") : "MAIN"} /> : null}</DragOverlay>
        </DndContext>
      ) : (
        <PhoneSheet {...shared} setCardKey={(k) => { setCardKey(k); setPick(null); }} setClassColors={(on) => { setClassColors(on); localStorage.setItem(COLORS_KEY, on ? "1" : "0"); }} onMove={(k, by) => apply(moveCard(sheet, data.cards, k, by))} reorder={reorder} setReorder={setReorder} />
      )}
      {!desktop && (
        <div data-phone-bar className="fixed inset-x-0 bottom-0 z-30 flex flex-col gap-1.5 border-t border-line bg-ground px-4 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
          {/* 8 px above the buffs strip, or above the floating class chip when it shows (UX). */}
          {bannerLine}
          {lockedLine}
          <div className="flex items-center gap-2 text-xs">
            {stateChip}
            {lastStep && <span className="min-w-0 truncate text-muted">{lastStep.label}</span>}
            {publishLine}
          </div>
          <div className="flex items-center gap-2 [&>button]:min-h-11 [&>button]:grow">{buttons}</div>
        </div>
      )}
      {!desktop && !data.night.cancelled && <PublishHint data={data} published={published} when={when(data.publishedAt)} postWhen={when(data.postAt)} />}
      <BuffDock raids={dockRaids} bench={benchOf(sheet, data.people, card!)} phone={!desktop} dragging={!!dragging} />
    </div>
    </DockContext.Provider>
    </HighlightContext.Provider>
  );
}

/**
 * By Publish night, always: whether raiders can see it on the site (at once, once published) and when
 * it posts in Discord (POST_BEFORE_MS before the night, or at once if that has passed; never a draft).
 */
function PublishHint({ data, published, when, postWhen }: { data: SheetData; published: boolean; when: string | null; postWhen: string | null }) {
  const posted = Date.parse(data.postAt) <= Date.now();
  return (
    <div className="flex flex-col text-right text-[13px] text-muted max-lg:text-left" role="note">
      <p>
        {published && when ? `${T.publishedBy(data.publishedBy, when)} ` : ""}
        {data.raidersSee ? (
          published ? T.siteNow : T.publishHintOn
        ) : (
          <>
            {T.publishHintOff}{" "}
            <Link to={PAGES.settings} search={{ guild: data.guildId }} className="text-indigo-300 underline">
              {T.publishHintSettings}
            </Link>
          </>
        )}
      </p>
      <p data-discord-hint>{published ? (posted ? T.discordPosted : T.discordAt(postWhen ?? "")) : posted ? T.discordSoon : T.discordWhen(postWhen ?? "")}</p>
    </div>
  );
}

/**
 * The title bar's status, two short right-aligned lines (layout B): whether raiders can see it, and
 * when the Discord post goes up. The full words are on hover and for screen readers.
 */
function StatusLines({ data, published, postWhen }: { data: SheetData; published: boolean; postWhen: string | null }) {
  const posted = Date.parse(data.postAt) <= Date.now();
  const siteFull = data.raidersSee ? (published ? T.siteNow : T.publishHintOn) : T.publishHintOff;
  const discordFull = published ? (posted ? T.discordPosted : T.discordAt(postWhen ?? "")) : posted ? T.discordSoon : T.discordWhen(postWhen ?? "");
  const discordShort = published && posted ? T.statusDiscord.posted : posted ? T.statusDiscord.soon : T.statusDiscord.at(postWhen ?? "");
  return (
    <div className="flex flex-col items-end text-right text-xs leading-[1.35] max-[1000px]:hidden whitespace-nowrap text-muted" role="note" data-status-lines>
      <p title={siteFull}>
        <span aria-hidden="true">{data.raidersSee ? (published ? T.statusSite.now : T.statusSite.on) : T.statusSite.off}</span>
        <span className="sr-only">{siteFull}</span>
        {!data.raidersSee && (
          <>
            <span aria-hidden="true">{" · "}</span>
            <Link to={PAGES.settings} search={{ guild: data.guildId }} className="text-indigo-300 underline">
              {T.publishHintSettings}
            </Link>
          </>
        )}
      </p>
      <p title={discordFull} data-discord-hint>
        <span aria-hidden="true">{discordShort}</span>
        <span className="sr-only">{discordFull}</span>
      </p>
    </div>
  );
}

/** A button to give focus back to, or a row to keep in sight. */
type ElRef = RefObject<HTMLElement | null>;

type Shared = {
  data: SheetData;
  sheet: Sheet;
  cards: LineupCard[];
  card: LineupCard;
  ctx: { cards: readonly LineupCard[]; raids: readonly LineupRaid[]; people: readonly LineupPerson[] };
  pick: Pick;
  setPick: (p: Pick) => void;
  pickPerson: (key: string, at?: At) => void;
  placeAt: (at: At, key?: string) => void;
  placeFirstOpen: (key: string) => void;
  apply: (c: Change) => void;
  personOf: (key: string) => LineupPerson | undefined;
  classColors: boolean;
  dragging: { key: string; at?: At } | null;
  /** A short note above the sheet, such as "Group 2 is full". */
  say: (words: string) => void;
  /** The sheet as last saved, to tell a published raid with unsaved changes. */
  base: Sheet;
  busy: boolean;
  raidAction: (raidId: string, what: "lockPost" | "post" | "lock" | "unlock") => void;
  /** The phone's layout: 44 px controls. */
  phone: boolean;
  when: (iso: string | null) => string | null;
  /** A locked-in raid was pressed: one line says so, with Unlock. */
  hitLocked: (raidId: string) => void;
};

/** A raid's status as the officer sees it: the server's, or Changed where this sheet has unsaved changes to a published raid. */
function statusOf(p: Pick2, raidId: string): RaidPublishState {
  const server = p.data.raidStatus[raidId] ?? "NONE";
  if (server !== "PUBLISHED") return server;
  const key = (x: Sheet) => x.spots.filter((s) => s.raidId === raidId).map((s) => `${s.group}:${s.slot}:${s.key}:${s.spec}`).sort().join("|");
  return key(p.sheet) === key(p.base) ? "PUBLISHED" : "CHANGED";
}
type Pick2 = { data: SheetData; sheet: Sheet; base: Sheet };

/** "Warden ✕" always floats just above the bottom bar on a phone, so it never covers a group tab (QA M1; the owner liked it floating). */
/** 8 px above the buffs strip, which sits on the Undo / Save bar (their heights set by BuffDock, --phone-bar and --dock-space). */
const FLOAT_CHIP = "fixed right-3 bottom-[calc(var(--phone-bar,6rem)+var(--dock-space,0px)+8px)] z-30 shadow-lg";
/** What isn't empty space: a click on any of these never lets go of what's picked. */
const NOT_EMPTY = "button, a, input, select, textarea, label, summary, [role=button], [role=dialog], [role=menu], [role=tab], [role=option], .plate, [data-spot], [data-bench-row], [data-selection], [data-locked-note], header, nav";

/** The phone heading's status, in words with no pill (the owner's v3). */
const STATUS_WORD_TONE: Record<RaidPublishState, string> = { PUBLISHED: "text-[#86efac]", CHANGED: "text-[#ffe08a]", NONE: "text-[#a1a1aa]" };
const STATUS_TONE: Record<RaidPublishState, string> = {
  NONE: "bg-zinc-800 text-zinc-300",
  PUBLISHED: "bg-[#1f3a2c] text-[#b7f0cf]",
  CHANGED: "bg-[#3d331a] text-[#ffe08a]",
};

/** After a phone panel closes, focus goes back to what opened it, or, once that's gone (they moved), the group's tab, never the page (QA). */
function focusBack(back: { current: HTMLElement | null }) {
  requestAnimationFrame(() => {
    if (back.current?.isConnected) return back.current.focus();
    document.querySelector<HTMLElement>('[data-group-tab][aria-pressed="true"]')?.focus();
  });
}

/** In a locked-in raid, someone who called out leaves a gap, said in one amber line (UX). */
function LockedLines(props: Shared & { raid: LineupRaid }) {
  const { raid, data, sheet } = props;
  if (!data.final.includes(raid.id)) return null;
  const gone = sheet.spots.filter((s) => s.raidId === raid.id && !isSub(s)).map((s) => props.personOf(s.key)).filter((p): p is LineupPerson => !!p && p.state !== "IN");
  if (!gone.length) return null;
  return (
    <p role="note" className="rounded-lg border border-[#6b5518] bg-[#2a2210] px-2 py-1 text-[13px] text-[#ffe08a]">
      {gone.every((p) => p.state === "OUT") ? T.lockedGap(listNames(gone.map((p) => p.name ?? T.noName)), raid.name) : T.lockedGapGone(listNames(gone.map((p) => p.name ?? T.noName)), raid.name)}
    </p>
  );
}

/** One raid's status, Locked in and its ··· menu: one tidy set per raid (UX). */
/** The raid's status, Locked in, then anything passed (its count), with ··· always furthest right (the owner). */
function RaidControls(props: Shared & { raid: LineupRaid; before?: ReactNode; noStatus?: boolean }) {
  const { raid, data } = props;
  const status = statusOf(props, raid.id);
  const isLocked = data.final.includes(raid.id);
  const stamp = data.finalBy[raid.id];
  const upToDate = status === "PUBLISHED";
  const post = data.discord?.raids.find((r) => r.raidId === raid.id)?.state;
  const posted = !data.discord || post === "up" || post === "due";
  const off = props.busy || data.night.cancelled;
  return (
    <span className="flex items-center gap-1.5" data-raid-controls={raid.id}>
      {!props.noStatus && (status !== "NONE" || props.phone) && (
        <span className={`${chip} whitespace-nowrap ${STATUS_TONE[status]}`} title={T.raidStatusTitle[status]} data-raid-status={status}>
          {T.raidStatus[status]}
        </span>
      )}
      {props.before}
      <Menu
        small={!props.phone}
        label={T.raidMenu(raid.name)}
        items={[
          // Nothing but the lock publishes (UX): unlocked, Lock in and post now; locked, Post to Discord now, unless it's up.
          isLocked
            ? { label: T.postToDiscord, sub: posted && post === "up" ? T.postToDiscordUp : T.postToDiscordSub, disabled: off || post === "up", onPick: () => props.raidAction(raid.id, "post") }
            : { label: T.lockAndPost, sub: T.lockAndPostSub, disabled: off, onPick: () => props.raidAction(raid.id, "lockPost") },
        ]}
      />
      {/* The lock is last in the heading, after the ···: gray and open, or gold and closed; one press locks or unlocks, and nothing moves (the owner's L1). */}
      <button
        type="button"
        aria-pressed={isLocked}
        aria-label={T.lockTab(raid.name)}
        title={T.lockTabTitle(isLocked, stamp?.by ?? null, raid.name)}
        disabled={off}
        onClick={() => props.raidAction(raid.id, isLocked ? "unlock" : "lock")}
        data-lock-tab
        data-lock-raid={raid.id}
        data-locked-in={isLocked ? "" : undefined}
        className={`grid shrink-0 place-items-center rounded-md hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-60 ${props.phone ? "size-11" : "size-[30px] pointer-coarse:size-11"} ${isLocked ? "text-[#fbbf24]" : "text-zinc-400"}`}
      >
        <svg viewBox="0 0 20 20" width={props.phone ? 22 : 18} height={props.phone ? 22 : 18} fill={isLocked ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="4" y="9" width="12" height="9" rx="2" />
          <path d={isLocked ? "M7 9V6.5a3 3 0 0 1 6 0V9" : "M7 9V6.5a3 3 0 0 1 5.8-1.1"} fill="none" />
        </svg>
      </button>
    </span>
  );
}

const SizeTile = ({ size }: { size: number }) => (
  <span aria-hidden="true" className={`inline-grid h-[22px] min-w-[26px] place-items-center rounded-md px-1 text-xs font-bold ${sizeTile(size)}`}>
    {size}
  </span>
);

/** A card's tone: every raid published as it stands is green, any changed or partly published amber, none grey. */
function cardStatus(card: LineupCard, statusFor: (raidId: string) => RaidPublishState): RaidPublishState {
  const all = card.raidIds.map(statusFor);
  return all.every((x) => x === "PUBLISHED") ? "PUBLISHED" : all.every((x) => x === "NONE") ? "NONE" : "CHANGED";
}

function cardSize(card: LineupCard, raids: readonly LineupRaid[]) {
  return raids.find((r) => r.id === card.raidIds[0])?.size ?? 40;
}

function Cards({ cards, current, onPick, reorder, setReorder, onMove, sheet, ctx, statusFor, classColors, setClassColors }: { statusFor: (raidId: string) => RaidPublishState; classColors: boolean; setClassColors: (on: boolean) => void; cards: LineupCard[]; current: string; onPick: (k: string) => void; reorder: boolean; setReorder: (on: boolean) => void; onMove: (k: string, by: -1 | 1) => void; sheet: Sheet; ctx: Shared["ctx"] }) {
  // Class colors keeps its words wherever there's room, and folds to its icon only where the raid tabs would otherwise have to scroll (the owner).
  const row = useRef<HTMLDivElement>(null);
  const [fold, setFold] = useState(false);
  const wordsWidth = useRef(0);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const check = () => {
      const colors = el.querySelector<HTMLElement>("[data-colors-button]");
      const order = el.querySelector<HTMLElement>("[data-change-order]");
      if (!colors) return;
      if (colors.getAttribute("data-folded") === null) wordsWidth.current = colors.getBoundingClientRect().width;
      const need = cards.length * TAB_MIN + (cards.length - 1) * 8;
      const room = el.clientWidth - (order ? order.getBoundingClientRect().width + 8 : 0) - (wordsWidth.current || 140) - 16;
      setFold(need > room);
    };
    check();
    const seen = new ResizeObserver(check);
    seen.observe(el);
    return () => seen.disconnect();
  }, [cards.length]);
  return (
    <>
      {reorder && <Reorder cards={cards} ctx={ctx} onMove={onMove} done={() => setReorder(false)} />}
      {/* Cards keep their own width and sit at the left, however wide the window (the owner). */}
      {/* The raid tabs, Change order right beside the last one, then the view buttons at the far right (layout B, the owner).
          The tabs narrow before they reach the buttons, then scroll sideways in their own part. */}
      <div ref={row} className="flex h-[68px] items-stretch gap-2 overflow-hidden">
      <div role="group" aria-label={T.cardsLabel} className="grid h-full min-w-0 flex-initial auto-cols-[minmax(216px,380px)] grid-rows-[100%] grid-flow-col gap-2 overflow-x-auto">
        {cards.map((c) => {
          const f = cardFill(sheet, ctx, c);
          const on = c.key === current;
          return (
            <button key={c.key} type="button" aria-pressed={on} title={f.off > 0 ? T.offSpec(f.off) : undefined} onClick={() => onPick(c.key)} className={`@container flex min-w-0 flex-col items-start gap-1 rounded-xl px-3 py-2 text-left text-sm ${on ? "border-2 border-indigo-400 bg-indigo-950" : "border border-line bg-surface hover:border-line-strong"}`}>
              <span className="flex max-w-full min-w-0 items-center gap-2 font-bold whitespace-nowrap">
                <SizeTile size={cardSize(c, ctx.raids)} />
                <span className="truncate" data-card-name>{c.name}</span>
                {c.raidIds.length > 1 && <span className="hidden shrink-0 font-normal text-zinc-300 @[300px]:inline">{T.cardRaids(c.raidIds.length)}</span>}
              </span>
              <span className="flex gap-1.5 whitespace-nowrap">
                <span className={`${chip} ${f.placed >= f.size ? "bg-[#1f3a2c] text-[#b7f0cf]" : f.placed === 0 ? "bg-zinc-800 text-zinc-300" : "bg-[#3d331a] text-[#ffe08a]"}`}>
                  {T.placed(f.placed, f.size)}
                </span>
                {/* Each card's publish state takes the bench count's place; the Bench's own heading counts it (UX). */}
                <span className={`${chip} ${STATUS_TONE[cardStatus(c, statusFor)]}`} data-card-status>
                  {c.raidIds.length > 1 ? T.cardPublished(c.raidIds.filter((id) => statusFor(id) !== "NONE").length, c.raidIds.length) : T.raidStatus[statusFor(c.raidIds[0]!)]}
                </span>
                {/* Kept to one line (UX): short, and only where the card has room; the full words are on hover and for screen readers. */}
                {f.off > 0 && (
                  <>
                    <span className={`${chip} hidden bg-zinc-800 @[300px]:inline-flex`} aria-hidden="true">
                      {T.offSpecShort(f.off)}
                    </span>
                    <span className="sr-only">{T.offSpec(f.off)}</span>
                  </>
                )}
              </span>
            </button>
          );
        })}
      </div>
      {cards.length > 1 && (
        <button type="button" className={`${btnSm} shrink-0 self-center`} aria-expanded={reorder} onClick={() => setReorder(!reorder)} data-change-order>
          {T.changeOrder}
        </button>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-2 pl-2">
        <ColorsButton classColors={classColors} setClassColors={setClassColors} compact={fold} />
      </div>
      </div>
    </>
  );
}

function Reorder({ cards, ctx, onMove, done }: { cards: LineupCard[]; ctx: Shared["ctx"]; onMove: (k: string, by: -1 | 1) => void; done: () => void }) {
  return (
    <div role="group" aria-label={T.orderLabel} className="flex max-w-[520px] flex-col gap-1.5 rounded-xl border border-accent bg-surface p-2.5 text-sm">
      {cards.map((c, i) => (
        <div key={c.key} className="flex min-h-11 items-center gap-2 border-b border-line px-1">
          <SizeTile size={cardSize(c, ctx.raids)} />
          <span className="min-w-0 flex-1">{c.name}</span>
          <button type="button" className="h-10 w-11 rounded-lg border border-line-strong text-base disabled:opacity-35" disabled={i === 0} onClick={() => onMove(c.key, -1)} aria-label={T.moveUp(c.short)}>
            ↑
          </button>
          <button type="button" className="h-10 w-11 rounded-lg border border-line-strong text-base disabled:opacity-35" disabled={i === cards.length - 1} onClick={() => onMove(c.key, 1)} aria-label={T.moveDown(c.short)}>
            ↓
          </button>
        </div>
      ))}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] text-muted">{T.orderNote}</span>
        <button type="button" className={`${primary} min-h-8 text-[13px]`} onClick={done}>
          {T.done}
        </button>
      </div>
    </div>
  );
}

function Ghost({ person, spec }: { person: LineupPerson | undefined; spec: SpotSpec }) {
  if (!person) return null;
  return (
    <div className={`${plateClass({ person, spec })} w-[200px] border-indigo-400 shadow-[0_6px_18px_rgba(0,0,0,.55)]`} aria-hidden="true">
      <PlateBody person={person} spec={spec} />
    </div>
  );
}

/** A person on the Bench: drag them, or click them, then a spot. */
/** Whether someone could bring the selected buff pill's effect, by either of their specs (the owner). */
function useLit(person: LineupPerson) {
  const h = useHighlight();
  return { lit: !!h && lights(h.light, h.bench, person, benchPlays(person)), ringed: h ? badgeLit(h.light, h.bench, person, "MAIN") : null };
}
/** Every spec someone on the Bench can play, for buffs; a lit role goes by their MS, and their OS badge rings (UX). */
const benchPlays = (p: LineupPerson) => ({ specs: [p.spec, p.offSpec], roles: [p.role] });
/** The spec and role a placed person plays in their spot. */
const spotPlays = (p: LineupPerson, spot: { spec: Spot["spec"] }) => ({ specs: [specIn(p, spot)], roles: [roleIn(p, spot)] });

function BenchRow({ person, shared }: { person: LineupPerson; shared: Shared }) {
  const { attributes: _a, listeners, setNodeRef, isDragging } = useDraggable({ id: `bench:${person.key}`, data: { key: person.key } });
  const picked = shared.pick?.key === person.key && !shared.pick.at;
  const { lit, ringed } = useLit(person);
  return (
    <button
      ref={setNodeRef}
      type="button"
      {...listeners}
      onClick={() => shared.pickPerson(person.key)}
      onKeyDown={(e) => {
        // Enter places them at once; Space picks them, as a click does.
        if (e.key !== "Enter" || e.repeat) return;
        e.preventDefault();
        shared.placeFirstOpen(person.key);
      }}
      data-bench-row={person.key}
      aria-pressed={picked}
      className={plateClass({ person, spec: "MAIN", picked, lifted: isDragging, lit, badgeLit: !!ringed })}
    >
      <PlateBody person={person} spec="MAIN" ringed={ringed} />
    </button>
  );
}

function BenchPanel(props: Shared & { filter: BenchFilter; cls: string | null; press: (p: { filter: BenchFilter } | { cls: string }) => void; outPeople: LineupPerson[]; when: (iso: string | null) => string | null }) {
  const { data, sheet, card, filter, cls, press, outPeople } = props;
  // A filled pill keeps its fill while the Bench is filtered; the white ring says it is also the page's light (UX).
  const benchLit = useHighlight()?.light?.kind === "bench";
  const list = bench(sheet, data.people, card, filter, cls);
  const classes = [...list.classCounts.keys()].sort((a, b) => (CLASS_WORD[a] ?? a).localeCompare(CLASS_WORD[b] ?? b, "en"));
  const { setNodeRef, isOver } = useDroppable({ id: "bench" });
  const emptyCard = !sheet.spots.some((s) => card.raidIds.includes(s.raidId));
  const fit = useCardFitValue();
  return (
    // The column takes drops all the way down; the Bench itself is only as tall as what's on it, up to the column, then scrolls (the owner).
    // Its plates choose last names together, like a raid card's (nameFit.ts).
    <CardFitContext.Provider value={fit}>
    <div ref={setNodeRef} data-bench-drop className={`flex flex-1 flex-col ${props.phone ? "min-h-0" : "min-h-[420px]"}`}>
    <section aria-label={T.benchLabel(card.short)} className={`flex max-h-full min-h-0 flex-col gap-2.5 overflow-hidden rounded-[14px] border border-line bg-surface p-2 ${isOver && props.dragging?.at ? "bench-over" : ""}`}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[15px] font-bold">{T.bench}</h3>
        <span className="text-[13px] text-muted">{list.total}</span>
      </div>
      <div className="flex shrink-0 flex-wrap gap-1" role="group" aria-label={T.benchFilters}>
        {(["ALL", ...ROLES] as BenchFilter[]).map((f) => (
          <button key={f} type="button" aria-pressed={filter === f} onClick={() => press({ filter: f })} className={`min-h-8 rounded-full border px-[7px] @max-[419px]:flex-1 text-xs font-semibold ${filter === f ? "border-indigo-400 bg-indigo-900 text-white" : `border-line-strong ${f === "ALL" ? "text-zinc-300" : ROLE_FILTER_TEXT[f]}`} ${filter === f && f !== "ALL" && benchLit ? "buff-on" : ""}`}>
            {f === "ALL" ? `${T.filter[f]} ${list.counts[f]}` : <span className="inline-flex items-center gap-1"><span className="@[420px]:hidden"><RoleGlyph role={f as never} size={13} /></span><span className="sr-only @[420px]:not-sr-only">{`${T.filter[f]} `}</span>{list.counts[f]}</span>}
          </button>
        ))}
      </div>
      {classes.length > 1 && (
        <div className="-mr-3 flex shrink-0 gap-1 overflow-x-auto pr-3 pb-0.5 [mask-image:linear-gradient(to_right,black_88%,transparent)] min-[2200px]:flex-wrap min-[2200px]:[mask-image:none]" role="group" aria-label={T.classFilters}>
          {classes.map((c) => {
            const on = cls === c;
            return (
              <button key={c} type="button" aria-pressed={on} onClick={() => press({ cls: c })} className={`inline-flex min-h-6 shrink-0 items-center gap-1 rounded-full border px-1.5 text-[11px] font-semibold whitespace-nowrap ${on ? "border-indigo-400 bg-indigo-900" : "border-line-strong hover:bg-zinc-900"} ${on && benchLit ? "buff-on" : ""}`}>
                <span aria-hidden="true" className={`size-2 rounded-full ${classBg(c)}`} />
                <span className={classText(c)}>{CLASS_WORD[c] ?? c}</span>
                <span className="text-muted">{list.classCounts.get(c)}</span>
              </button>
            );
          })}
        </div>
      )}
      {emptyCard && <p className="text-xs leading-normal text-muted [@media(max-height:820px)]:hidden">{T.howTo}</p>}
      <p className="flex items-center gap-2 text-xs text-muted">
        <span className="os-ring inline-block size-4 shrink-0 rounded-[5px] bg-zinc-800" aria-hidden="true" />
        <span>
          <strong className="text-[#facc15]">{T.goldRing}</strong> {T.goldRingNote}
        </span>
      </p>
      {data.waiting > 0 && (
        <p className="text-xs text-sky-300">
          {T.waiting(data.waiting)}{" "}
          <Link to={PAGES.night} search={{ id: data.night.id }} className="underline">
            {T.waitingLink}
          </Link>
        </p>
      )}
      {/* Its own scroll, so the raids never move while picking (the canvas's full-height board). */}
      <div tabIndex={0} aria-label={T.benchScroll} className="relative flex min-h-0 flex-initial flex-col gap-1.5 overflow-y-auto overscroll-contain p-[3px] pr-1">
        {list.groups.map((g) => (
          <div key={`${g.role}${g.os}`} className="flex flex-col gap-[3px]">
            <h4 className="mt-1.5 mb-0.5 text-[11px] font-semibold tracking-[0.06em] text-zinc-400 uppercase">{g.os ? T.benchOs(T.roleWord[g.role], g.people.length) : T.benchMs(T.filter[g.role], g.people.length)}</h4>
            {/* A wide bench gets more columns of plates, never wider plates. */}
            <div className="grid gap-[3px] [grid-template-columns:repeat(auto-fill,minmax(235px,1fr))]">
              {g.people.map((p) => (
                <BenchRow key={p.key} person={p} shared={props} />
              ))}
            </div>
          </div>
        ))}
        {list.total === 0 && <p className="text-xs text-muted">{data.night.kind !== "MANDATORY" && !data.people.some((p) => p.state === "IN") ? T.benchNobody : T.benchEmpty(card.short)}</p>}
        <SavedFold people={list.saved} card={card} />
      </div>
      <CalledOutList outPeople={outPeople} optional={data.night.kind !== "MANDATORY"} />
    </section>
    </div>
    </CardFitContext.Provider>
  );
}

/**
 * Who's already saved (owner, 2027-01-01): people saved to another copy of
 * every raid on this card this lockout, folded at the bottom of the Bench.
 * The game wouldn't let them in, so they can't be dragged or added; each says
 * where they're saved.
 */
function SavedFold({ people, card, large = false }: { people: LineupPerson[]; card: LineupCard; large?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  if (people.length === 0) return null;
  const savedOf = (p: LineupPerson) => p.saved.find((s) => s.instance === card.instance);
  const where = [...new Set(people.map((p) => savedOf(p)?.raidName ?? ""))];
  return (
    <details className="group mt-2 border-t border-line pt-2" data-saved-fold>
      <summary className={`flex cursor-pointer list-none items-center gap-2 text-[11px] font-semibold tracking-[0.06em] text-amber-300 uppercase [&::-webkit-details-marker]:hidden ${large ? "min-h-11" : "min-h-8"}`}>
        <span className="grow">{where.length === 1 ? T.savedFold(where[0]!, people.length) : T.savedFoldMany(people.length)}</span>
        <span aria-hidden="true" className="text-sm font-normal transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <ul className="mt-1 flex flex-col gap-[3px]">
        {people.map((p) => {
          const saved = savedOf(p);
          const shown = open === p.key;
          return (
            <li key={p.key} className="flex flex-col gap-1">
              <button type="button" aria-expanded={shown} onClick={() => setOpen(shown ? null : p.key)} className={`${plateClass({ person: p, spec: "MAIN", large, stale: true })} cursor-pointer opacity-70 hover:opacity-100`} data-saved-row={p.key}>
                <PlateBody person={p} spec="MAIN" large={large} extra={
                  <span className={`shrink-0 text-zinc-400 ${large ? "text-[13px]" : "text-[11px]"}`}>
                    <span aria-hidden="true">🔒 </span>
                    {where.length === 1 ? T.cantJoin : T.savedTo(saved?.raidName ?? "")}
                  </span>
                } />
              </button>
              {shown && saved && (
                <p className={`flex flex-wrap items-center gap-x-2 px-1 text-zinc-300 ${large ? "text-sm" : "text-xs"}`}>
                  {T.savedWhere(firstName(p), saved.raidName)}
                  <WhoLink saved={saved} />
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/** The link to the Who was in that saved someone: the quick way back from a wrong save (UX). */
function WhoLink({ saved }: { saved: SavedTo }) {
  return (
    <Link to={PAGES.night} search={{ id: saved.raidNightId, raid: saved.raidId, who: 1 }} aria-label={T.fixWhoLabel(saved.raidName)} className="inline-flex min-h-6 items-center font-medium text-indigo-300 underline pointer-coarse:min-h-11 hover:text-indigo-200">
      {T.fixWho}
    </Link>
  );
}

/** Who called out: tanks, then healers, then damage, each name in its class colour with its role's badge (the owner). */
/** Always there on a raid night, empty or not, so the Bench looks the same every night (the owner). Optional nights have no call-outs. */
function CalledOutList({ outPeople, optional }: { outPeople: LineupPerson[]; optional: boolean }) {
  return (
    <>
      {!optional && outPeople.length === 0 && (
        <div className="flex flex-col gap-0.5 border-t border-line pt-2" data-called-out>
          <h4 className="text-[11px] font-semibold tracking-[0.06em] text-zinc-400 uppercase">{T.calledOut(0)}</h4>
          <span className="text-xs text-muted">{T.calledOutNone}</span>
        </div>
      )}
      {outPeople.length > 0 && (
        <div className="flex flex-col gap-0.5 border-t border-line pt-2" data-called-out>
          <h4 className="text-[11px] font-semibold tracking-[0.06em] text-zinc-400 uppercase">{T.calledOut(outPeople.length)}</h4>
          {/* Tanks, then healers, then damage, each name in its class colour with its role's badge, so what's missing shows at a glance (the owner). */}
          <ul className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[13px]" aria-label={T.calledOutList}>
            {[...outPeople].sort((a, b) => ROLE_RANK[a.role] - ROLE_RANK[b.role] || firstName(a).localeCompare(firstName(b))).map((p) => (
              <li key={p.key} className="inline-flex items-center gap-1">
                <span className={`inline-grid size-4 place-items-center rounded ${ROLE_CHIP[p.role]}`} title={T.roleWord[p.role]}>
                  <RoleGlyph role={p.role} size={10} />
                </span>
                <span className={`font-semibold ${classText(p.wowClass)}`}>{firstName(p)}</span>
                <span className="sr-only">{T.roleWord[p.role]}</span>
              </li>
            ))}
          </ul>
          <span className="text-xs text-muted">{T.calledOutNote}</span>
        </div>
      )}
    </>
  );
}

function SelectionBox({ data, sheet, card, person, pick, setPick, apply, ctx, when }: Shared & { person: LineupPerson; when: (iso: string | null) => string | null }) {
  const at = pick?.at ?? spotOn(sheet, card, person.key);
  const spot = at ? spotAt(sheet, at) : undefined;
  const raid = spot ? data.raids.find((r) => r.id === spot.raidId) : undefined;
  const others = elsewhere(sheet, data.raids, data.cards, person.key, card);
  // Short, for the card's one line: "also Onyxia, Hyjal 2" (UX); the full words are its tooltip.
  const alsoShort = orderedCards(data.cards, sheet.order).filter((c) => c.key !== card.key).flatMap((c) => {
    const s = spotOn(sheet, c, person.key);
    const r = s && data.raids.find((x) => x.id === s.raidId);
    return r ? [c.raidIds.length > 1 ? shortRaid(r.name, c.short) : c.short] : [];
  });
  // Saved to another copy of the raid they're in: the full line the plate shortens.
  const keptOut = raid ? savedElsewhere(person, raid) : undefined;
  return (
    // The player card above the Bench (layout B): the name in class color, never squeezed away; where the
    // column is narrow, where they are goes on its own line. This also fixes QA's 0 px name at 1100 and 1280.
    <div className="flex flex-col gap-1 overflow-hidden rounded-xl border border-accent bg-surface px-3 py-2 text-[13px]" data-selection>
      <h2 className="text-[10.5px] font-bold tracking-[0.06em] text-indigo-300 uppercase">{T.playerCard.heading}</h2>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 @[420px]:flex-nowrap">
        <strong className={`min-w-[5rem] shrink truncate @[420px]:max-w-[50%] @[420px]:shrink-0 ${classText(person.wowClass)}`} data-selection-name>
          {person.name ?? T.noName}
        </strong>
        <span className="order-last min-w-0 basis-full truncate text-zinc-300 @[420px]:order-none @[420px]:shrink-[3] @[420px]:basis-auto" title={[spot && raid ? T.where(raid.name, spot.group) : T.benchWord, others.length ? T.elsewhere(listNames(others)) : "", keptOut ? T.savedTo(keptOut.raidName) : ""].filter(Boolean).join(" ")} data-selection-where>
          {spot && raid ? T.where(raid.name, spot.group) : T.benchWord}
          {alsoShort.length ? ` · ${T.alsoIn(alsoShort.join(", "))}` : ""}
          {keptOut && <span className="text-red-300">{`. ${T.savedTo(keptOut.raidName)}`}</span>}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {spot && (
            <button type="button" className={btnSm} aria-label={T.takeOut(card.short)} onClick={() => { apply(takeOut(sheet, ctx, spot)); setPick(null); }}>
              {T.takeOutShort}
            </button>
          )}
          <button type="button" className={btnSm} onClick={() => setPick(null)}>
            {T.done}
          </button>
        </span>
      </div>
      {/* The player card (the owner, 2027-01-02): attendance, saves and the officer note, from the player page's answer. */}
      <PlayerCardBody person={person} teamId={data.teamId} raids={data.raids} zone={data.timezone} />
      {void when}
    </div>
  );
}

function CardArea(props: Shared) {
  const { data, sheet, cards, card, ctx, apply } = props;
  const i = cards.findIndex((c) => c.key === card.key);
  const above = i > 0 ? cards[i - 1] : undefined;
  const empty = !sheet.spots.some((s) => card.raidIds.includes(s.raidId));
  const raids = card.raidIds.map((id) => data.raids.find((r) => r.id === id)!).filter(Boolean);
  const area = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const groups = raids[0]?.groups ?? 2;
  const per = cardsPerRow(raids.length, groups, width);
  const cols = groupCols(groups, cardWidth(width, per), per);
  return (
    // Room at the foot for the buffs strip or its open panel, so the last row can always be scrolled up out from under it (--dock-space, set by BuffDock).
    <section aria-label={card.name} className="relative flex min-h-0 min-w-0 flex-col gap-2.5 overflow-y-auto overscroll-contain pr-1 pb-[calc(var(--dock-space,0px)+16px)]" data-card-scroll>
      {above && empty && fillOffered(data.raids, above, card) && (
        <div className="flex justify-end px-1">
          <button type="button" className={btn} title={T.fillTitle} onClick={() => apply(keepLocked(sheet, fill(sheet, ctx, above, card), data.final))}>
            {T.fillFrom(above.short)}
          </button>
        </div>
      )}
      {/* Every card the same width, together filling the row (the owner, 2027-01-02; cardLayout.ts). */}
      <div ref={area} className={`grid content-start items-start gap-2.5 ${ROW_COLS[per] ?? ROW_COLS[1]}`} data-raid-cards data-per-row={per}>
        {raids.map((raid) => (
          <RaidCard key={raid.id} raid={raid} cols={cols} {...props} />
        ))}
      </div>
    </section>
  );
}

/** A raid tab's narrowest before the tabs scroll: wide enough for its two chips whole (UX: a chip is never cut). */
const TAB_MIN = 216;

export function ColorsButton({ classColors, setClassColors, compact = false }: { classColors: boolean; setClassColors: (on: boolean) => void; compact?: boolean }) {
  // Never shown as pressed: it says what it switches to (the canvas).
  return (
    <button type="button" className={`${btnSm} ${compact ? "min-w-9 justify-center px-2" : ""}`} title={compact ? `${classColors ? T.roleColors : T.classColors}. ${T.colorsTitle}` : T.colorsTitle} onClick={() => setClassColors(!classColors)} data-colors-button data-folded={compact ? "" : undefined}>
      <svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10 2.5a7.5 7.5 0 1 0 0 15c1 0 1.6-.7 1.6-1.5 0-1.2-1-1.4-1-2.4 0-.8.6-1.4 1.5-1.4h1.6a3.8 3.8 0 0 0 3.8-3.8C17.5 5.3 14.2 2.5 10 2.5z" />
        <circle cx="6.5" cy="9" r=".9" />
        <circle cx="9" cy="6" r=".9" />
        <circle cx="12.8" cy="6.6" r=".9" />
      </svg>
      <span className={compact ? "sr-only" : ""}>{classColors ? T.roleColors : T.classColors}</span>
    </button>
  );
}

/** Cards per row, and group columns inside a card, as classes (the security policy allows no style attributes). */
const ROW_COLS: Record<number, string> = { 1: "grid-cols-1", 2: "grid-cols-2", 3: "grid-cols-3", 4: "grid-cols-4", 5: "grid-cols-5", 6: "grid-cols-6", 7: "grid-cols-7", 8: "grid-cols-8" };
const GROUP_COLS: Record<number, string> = { 1: "grid-cols-1", 2: "grid-cols-2", 4: "grid-cols-4", 8: "grid-cols-8" };

/** The small role symbol before a raid card's role count: UX recommends it, the owner's pick is pending. Flip to true to show it. */
const ROLE_SYMBOL_ON_COUNTS = false;

/** A raid's role counts, colour and number only (the owner, 2027-01-01): each lights that role's people everywhere, as they play tonight, the same pill lit on every card (UX). */
export function RoleCounts({ raid, sheet, people, large = false }: { raid: LineupRaid; sheet: Sheet; people: readonly LineupPerson[]; large?: boolean }) {
  const counts = roleCounts(sheet.spots.filter((s) => s.raidId === raid.id), people, [raid]);
  const h = useHighlight();
  return (
    <>
      {ROLES.map((role) => {
        const on = sameLight(h?.light ?? null, { kind: "role", role });
        const label = T.roleCountLabel[role](counts[role]);
        return (
          <button key={role} type="button" title={label} aria-label={label} aria-pressed={on} onClick={() => h?.toggle({ kind: "role", role })} className={`inline-flex shrink-0 cursor-pointer items-center justify-center gap-1 rounded-full border border-transparent font-semibold whitespace-nowrap hover:border-current ${large ? "h-11 min-w-11 px-3 text-sm" : "h-6 min-w-6 px-1.5 text-xs"} ${ROLE_CHIP[role]} ${on ? "buff-on" : ""}`}>
            {ROLE_SYMBOL_ON_COUNTS && <RoleGlyph role={role} size={large ? 14 : 11} />}
            {counts[role]}
          </button>
        );
      })}
    </>
  );
}

/** A raid's tier tokens: its slots, and each group's count among those placed in it and in tonight. */
function tokensOf(sheet: Sheet, people: readonly LineupPerson[], raid: LineupRaid) {
  const classes = sheet.spots.filter((s) => s.raidId === raid.id).map((s) => counted(people, s, [raid])).filter((p) => p !== undefined).map((p) => p.wowClass);
  return { slots: tokenSlots(raid.instance), counts: tokenCounts(classes) };
}

/** How many characters are saved to a raid that carries on, and how many of them aren't in tonight: the spots left need people not saved to it (who's already saved). */
export function SavedChip({ raid, data }: { raid: LineupRaid; data: SheetData }) {
  const s = data.raidSaved[raid.id];
  if (!s) return null;
  return (
    <span className={`${chip} whitespace-nowrap bg-[#3d331a] text-[#ffe08a]`} title={T.savedChipTitle} data-saved-chip>
      {T.savedChip(s.saved, s.out)}
    </span>
  );
}

/** The red "Take out 1" chip: people placed in a raid who are saved to another copy of it, taken out in one press (who's already saved). */
function TakeOutSavedChip({ raid, sheet, data, apply, large = false }: { sheet: Sheet; data: SheetData; apply: (change: Change) => void; raid: LineupRaid; large?: boolean }) {
  const n = keptOutSpots(sheet, data.people, raid).length;
  if (n === 0) return null;
  return (
    <button type="button" className={`${chip} cursor-pointer whitespace-nowrap bg-[#3a1616] text-[#ff9a9a] hover:outline hover:outline-1 hover:outline-red-400 ${large ? "min-h-11 px-3 text-sm" : ""}`} title={T.takeOutSavedTitle} aria-label={T.takeOutSavedLabel(n, raid.name)} onClick={() => apply(takeOutSaved(sheet, data.people, raid))} data-take-out-saved>
      {T.takeOutSaved(n)}
    </button>
  );
}

/** Placed spots in a raid that count: in tonight, not subs, not saved to another copy of it. */
const countedIn = (sheet: Sheet, people: readonly LineupPerson[], raid: LineupRaid) => sheet.spots.filter((s) => s.raidId === raid.id && counted(people, s, [raid])).length;

function RaidCard(props: Shared & { raid: LineupRaid; cols: number }) {
  const { raid, sheet, data, cols } = props;
  const count = countedIn(sheet, data.people, raid);
  const buffs = buffsOf(sheet, data.people, raid);
  const twice = clashes(sheet, data.cards, props.card);
  const fit = useCardFitValue();
  const picked = useDock()?.raidId === raid.id;
  const me = useRef<HTMLElement>(null);
  // Picked in the buffs strip: scrolled to the top of the cards, two soft pulses, then an outline while it's picked (the owner). No smooth scroll under Reduce Motion.
  useEffect(() => {
    if (!picked) return;
    me.current?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [picked]);
  return (
    // As wide as its place in the row: everything else takes the card's width (w-0 min-w-full), so a long line wraps or is cut, never widening it.
    <CardFitContext.Provider value={fit}>
    <section ref={me} aria-label={raid.label} className={`flex min-w-0 flex-col gap-1.5 rounded-[14px] border border-line bg-surface px-2.5 py-2 ${picked ? "buffs-picked" : ""}`} data-raid-card={raid.id} data-cols={cols} data-picked={picked ? "" : undefined}>
      {/* The title row: name, then the role counts and x/20, then ··· and the lock (moved up from the token row, the owner, 2027-01-02). */}
      <div className="flex w-0 min-w-full flex-wrap items-center justify-between gap-1.5">
        <h3 className="text-[15px] font-bold">{raid.label}</h3>
        <span className="ml-auto flex items-center gap-1.5">
          <RaidControls
            {...props}
            before={
              <>
                <SavedChip raid={raid} data={data} />
                <TakeOutSavedChip raid={raid} sheet={sheet} data={data} apply={props.apply} />
                <RoleCounts raid={raid} sheet={sheet} people={data.people} />
                <span className={`${chip} ${count >= raid.size ? "bg-[#1f3a2c] text-[#b7f0cf]" : "bg-[#3d331a] text-[#ffe08a]"}`} data-raid-count>
                  {T.of(count, raid.size)}
                </span>
              </>
            }
          />
        </span>
      </div>
      <div className="w-0 min-w-full">
        <LockedLines {...props} />
      </div>
      <div className="w-0 min-w-full">
        <RaidHeadRow roles={null} {...tokensOf(sheet, data.people, raid)} />
      </div>
      {/* Groups read across, then down (1 to 4, then 5 to 8). No boxes round them (calmer, the owner). */}
      <div data-groups className={`grid gap-1.5 ${GROUP_COLS[cols] ?? GROUP_COLS[2]}`}>
        {Array.from({ length: raid.groups }, (_, g) => (
          <div key={g} className="flex min-w-0 flex-col gap-[3px]" data-group={g + 1}>
            <h4 className="mb-px text-[10px] font-semibold tracking-[0.06em] text-zinc-400 uppercase">{T.group(g + 1)}</h4>
            {[1, 2, 3, 4, 5].map((slot) => (
              <Slot key={slot} {...props} at={{ raidId: raid.id, group: g + 1, slot }} raid={raid} clash={twice} />
            ))}
          </div>
        ))}
      </div>
      {raid.subs && (
        <div className="w-0 min-w-full">
          <SubsStrip {...props} clash={twice} />
        </div>
      )}
      <div className="w-0 min-w-full">
        <BuffsLine raidId={raid.id} label={raid.label} buffs={buffs} />
      </div>
    </section>
    </CardFitContext.Provider>
  );
}

/** Who's in tonight and on none of this card's raids: the Bench, as All buffs names it on the phone. */
const benchOf = (sheet: Sheet, people: readonly LineupPerson[], card: LineupCard) => people.filter((p) => p.state === "IN" && !spotOn(sheet, card, p.key));

/**
 * A raid's Subs under its groups (owner, 2027-01-01): people left over who may
 * swap in on bosses. Each is a spot in group 0, so dragging works as for any
 * spot: onto an open spot places them, onto someone placed swaps the two.
 * The last box takes the next sub. They never count.
 */
function SubsStrip(props: Shared & { raid: LineupRaid; clash: Set<string>; cols: number }) {
  const { raid, sheet } = props;
  const subs = subsOf(sheet, raid.id);
  const next = nextSubSlot(sheet, raid.id);
  const heading = (
    <h4 className="mr-1 shrink-0 text-[10px] font-semibold tracking-[0.06em] text-zinc-400 uppercase" title={T.subsNote}>
      {subs.length ? `${T.subs} · ${subs.length}` : T.subs}
      <span className="sr-only">{`, ${T.subsNote}`}</span>
    </h4>
  );
  const nextBox = next !== undefined && <Slot {...props} at={{ raidId: raid.id, group: SUB_GROUP, slot: next }} raid={raid} clash={props.clash} />;
  // With nobody on it, one line: the label, then the next one's box. With subs, they line up under the groups' columns (the fluid layout); what subs don't count is the label's tooltip.
  if (!subs.length)
    return (
      <div role="group" aria-label={T.subsStrip(raid.name, 0)} className="flex items-center gap-1.5 border-t border-line pt-2" data-subs={raid.id}>
        {heading}
        <div className="min-w-0 flex-1">{nextBox}</div>
      </div>
    );
  return (
    <div role="group" aria-label={T.subsStrip(raid.name, subs.length)} className="flex flex-col gap-[3px] border-t border-line pt-2" data-subs={raid.id}>
      {heading}
      <div className={`grid gap-x-1.5 gap-y-[3px] ${GROUP_COLS[props.cols] ?? GROUP_COLS[2]}`}>
        {subs.map((s) => (
          <div key={s.slot} className="min-w-0">
            <Slot {...props} at={{ raidId: raid.id, group: SUB_GROUP, slot: s.slot }} raid={raid} clash={props.clash} />
          </div>
        ))}
        {nextBox && <div className="min-w-0">{nextBox}</div>}
      </div>
    </div>
  );
}

const spotKey = (at: At) => `${at.raidId}:${at.group}:${at.slot}`;

// Focus moves after placing only for someone using the keyboard: a mouse or a
// tap never has the page scroll away from where they're working.
let byKeyboard = false;
if (typeof document !== "undefined") {
  document.addEventListener("keydown", () => (byKeyboard = true), true);
  document.addEventListener("pointerdown", () => (byKeyboard = false), true);
}

const findEl = (selector: string) => document.querySelector(selector) as HTMLElement | null;

/** The Bench row a person is on now, counted from the top, to focus its neighbour after placing them. */
function benchIndex(key: string) {
  return [...document.querySelectorAll("[data-bench-row]")].findIndex((el) => el.getAttribute("data-bench-row") === key);
}
/** After placing from the Bench by keyboard, focus goes to the next person there. */
function focusBench(index: number) {
  if (!byKeyboard) return;
  requestAnimationFrame(() => {
    const rows = [...document.querySelectorAll("[data-bench-row]")] as HTMLElement[];
    rows[Math.max(0, Math.min(index, rows.length - 1))]?.focus();
  });
}

/** After placing someone, keyboard focus goes to their plate, not the page's top. */
function focusSpot(at: At) {
  if (!byKeyboard) return;
  const go = (tries: number) =>
    requestAnimationFrame(() => {
      const el = findEl(`[data-spot="${spotKey(at)}"]`);
      if (el) el.focus();
      else if (tries > 0) go(tries - 1);
    });
  go(3);
}

/** The phone's ··· menu: what the desktop shows as buttons beside the raids. */
function PhoneMenu({ items }: { items: { label: string; run: () => void }[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative flex shrink-0 justify-end">
      <button type="button" className={`${btn} min-h-11 min-w-11`} aria-expanded={open} aria-label={T.moreLabel} onClick={() => setOpen(!open)}>
        {T.moreMenu}
      </button>
      {open && (
        <div className="absolute top-12 right-0 z-20 flex min-w-52 flex-col rounded-xl border border-line-strong bg-surface p-1 shadow-lg">
          {items.map((i) => (
            <button key={i.label} type="button" className="min-h-11 rounded-lg px-3 text-left text-sm hover:bg-bar" onClick={() => { setOpen(false); i.run(); }}>
              {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Slot(props: Shared & { at: At; raid: LineupRaid; clash: Set<string> }) {
  const { at, sheet, pick, personOf, raid, apply, data } = props;
  const spot = spotAt(sheet, at);
  const id = `spot:${at.raidId}:${at.group}:${at.slot}`;
  const drop = useDroppable({ id });
  const drag = useDraggable({ id: `plate:${at.raidId}:${at.group}:${at.slot}`, data: spot ? { key: spot.key, at } : undefined, disabled: !spot || props.data.final.includes(at.raidId) });
  const person = spot ? personOf(spot.key) : undefined;
  const picked = pick ? personOf(pick.key) : undefined;
  const ref = (el: HTMLDivElement | null) => {
    drop.setNodeRef(el);
    drag.setNodeRef(el);
  };
  const h = useHighlight();
  const lit = !!h && !!spot && !!person && lights(h.light, h.bench, person, spotPlays(person, spot));
  const ringed = h && spot && person ? badgeLit(h.light, h.bench, person, spot.spec) : null;
  // A locked-in raid's open spots stay "Open", never "Place Ansel"; pressing one says it's locked in (UX).
  const held = props.data.final.includes(at.raidId);
  // A sub picked isn't offered their own raid's Subs again (UX).
  const offer = !!picked && !held && !(isSub(at) && !!pick?.at && isSub(pick.at) && pick.at.raidId === at.raidId);
  if (!spot || !person) {
    return (
      <button
        ref={drop.setNodeRef}
        type="button"
        onClick={() => pick && props.placeAt(at)}
        aria-label={isSub(at) ? (offer ? T.addSubHere(firstName(picked)) : T.addSubLabel(raid.name)) : offer ? T.placeHere(firstName(picked)) : T.openSpot(raid.name, at.group, at.slot)}
        className={`flex min-h-[34px] w-full items-center rounded-[5px] border border-dashed px-2 text-left text-xs ${offer ? "border-indigo-400 text-indigo-200" : "border-zinc-700 text-zinc-400"} ${drop.isOver && !held ? "drop-over" : ""}`}
      >
        {isSub(at) ? (offer ? T.addSubHere(firstName(picked)) : T.addSub) : offer ? T.placeHere(firstName(picked)) : T.open}
      </button>
    );
  }
  // Saved to another copy of this raid since they were placed: marked in red until taken out (Publish and Lock in refuse it).
  const keptOut = savedElsewhere(person, raid);
  const stale = person.state !== "IN" || props.clash.has(person.key) || !!keptOut;
  const isPicked = !!pick?.at && same(pick.at, at);
  // A plain box that drags: one button to pick them, and the MS and OS badges as
  // their own buttons beside it, never a button inside a button.
  return (
    <div
      ref={ref}
      {...drag.listeners}
      data-saved-elsewhere={keptOut ? "" : undefined}
      title={keptOut ? T.savedTo(keptOut.raidName) : undefined}
      className={`relative ${plateClass({ person, spec: spot.spec, stale, picked: isPicked, lifted: drag.isDragging, lit, badgeLit: !!ringed })} ${isSub(at) ? "border-dashed" : ""} ${keptOut ? "outline-2 -outline-offset-2 outline-red-500" : ""} ${drop.isOver && !drag.isDragging ? "drop-over" : ""}`}
    >
      <button type="button" onClick={() => props.pickPerson(spot.key, at)} aria-pressed={isPicked} aria-label={T.selectPlate(person.name ?? T.noName)} data-spot={spotKey(at)} className="absolute inset-0 rounded-[5px]" />
      <PlateBody person={person} spec={spot.spec} ringed={ringed} stale={stale} clash={keptOut && person.state === "IN" ? T.savedShort(savedShortName(keptOut, data.cards)) : props.clash.has(person.key) && person.state === "IN" ? alsoIn(sheet, data.raids, data.cards, props.at, person.key) : undefined} onSpec={(spec) => apply(setSpec(sheet, data.people, spot, spec))} />
    </div>
  );
}

// ---------------------------------------------------------------- the phone: one group at a time

/** The whole raid's tanks, healers and damage, as plain coloured numbers that always show on the phone (the owner). */
function RoleTotals({ raid, sheet, people, wide = false }: { raid: LineupRaid; sheet: Sheet; people: readonly LineupPerson[]; wide?: boolean }) {
  const c = roleCounts(sheet.spots.filter((s) => s.raidId === raid.id), people, [raid]);
  return (
    <span className={`inline-flex items-baseline font-bold ${wide ? "gap-2.5 text-base" : "gap-1.5 text-[15px]"}`} data-role-totals>
      <span aria-hidden="true" className="text-[#fca5a5]">{c.TANK}</span>
      <span aria-hidden="true" className="text-[#86efac]">{c.HEALER}</span>
      <span aria-hidden="true" className="text-[#93c5fd]">{c.DAMAGE}</span>
      <span className="sr-only">{T.roleTotals(c.TANK, c.HEALER, c.DAMAGE)}</span>
    </span>
  );
}

type PanelProps = Shared & { raid: LineupRaid; g: number; back: ElRef; top: ElRef; close: () => void };

/** The phone's Bench for one spot: the group's five spots, the role filters, then everyone to pick from (the owner). */
function PhoneBenchPanel(props: PanelProps & { panel: { slot: number; swap?: boolean } | null; setSlot: (slot: number) => void; openPerson: (slot: number) => void; filter: BenchFilter; setFilter: (f: BenchFilter) => void; cls: string | null; setCls: (c: string | null) => void; add: (key: string, spec?: SpotSpec) => void; outPeople: LineupPerson[]; said: string; blocked: { words: string; who?: SavedTo } | null }) {
  const { data, sheet, card, raid, g, panel, filter, cls, personOf, outPeople } = props;
  const h = useHighlight();
  const list = bench(sheet, data.people, card, filter, cls);
  const classes = [...list.classCounts.keys()].sort((a, b) => (CLASS_WORD[a] ?? a).localeCompare(CLASS_WORD[b] ?? b, "en"));
  const swapping = panel?.swap ? spotAt(sheet, { raidId: raid.id, group: g, slot: panel.slot }) : undefined;
  const swapPerson = swapping ? personOf(swapping.key) : undefined;
  // All four on one line, down to 360 px (UX).
  const filters = (
    <div className="flex gap-1.5 max-[379px]:gap-1" role="group" aria-label={T.benchFilters}>
      {(["ALL", ...ROLES] as BenchFilter[]).map((f) => (
        <button key={f} type="button" aria-pressed={filter === f} onClick={() => props.setFilter(filter === f && f !== "ALL" ? "ALL" : f)} className={`min-h-11 min-w-11 shrink-0 rounded-full border px-3 text-sm font-semibold whitespace-nowrap max-[379px]:px-2 max-[379px]:text-[13px] ${filter === f ? "border-indigo-400 bg-indigo-900 text-white" : `border-line-strong ${f === "ALL" ? "text-zinc-300" : ROLE_FILTER_TEXT[f]}`}`}>
          {`${T.filter[f]} ${list.counts[f]}`}
        </button>
      ))}
    </div>
  );
  return (
    <BottomSheet
      open={!!panel}
      title={swapPerson ? T.swapWho(firstName(swapPerson)) : T.bench}
      sub={swapPerson ? undefined : g === SUB_GROUP ? T.subs : T.group(g)}
      onClose={props.close}
      back={props.back}
      top={props.top}
      pinned={
        panel && (
          <>
            {/* A swap has no spot to fill, so no spots (UX). */}
            {g === SUB_GROUP ? (
              // The raid's subs so far, then the one being added; the panel stays open until Done (UX).
              <div role="group" aria-label={T.subs} ref={(el) => { if (el) el.scrollLeft = el.scrollWidth; }} className="flex flex-nowrap gap-1 overflow-x-auto">
                {subsOf(sheet, raid.id).map((x) => {
                  const p = personOf(x.key);
                  return (
                    <span key={x.slot} className="relative inline-flex min-h-11 max-w-28 shrink-0 items-center overflow-hidden rounded-lg border border-dashed border-line-strong bg-zinc-800 px-2.5 text-xs font-semibold">
                      <span className="truncate">{firstName(p)}</span>
                      <i aria-hidden="true" className={`absolute inset-x-1.5 bottom-0.5 block h-[3px] rounded plate-bar cc-${p?.wowClass ?? ""}`} />
                    </span>
                  );
                })}
                <span aria-current="true" className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-indigo-400 bg-indigo-800 px-2.5 text-xs font-semibold text-white">
                  {`+ ${T.subWord}`}
                </span>
              </div>
            ) : (
              !swapPerson && (
          <div role="group" aria-label={T.groupSpots(g)} className="grid grid-cols-5 gap-1">
            {[1, 2, 3, 4, 5].map((slot) => {
              const spot = spotAt(sheet, { raidId: raid.id, group: g, slot });
              const p = spot ? personOf(spot.key) : undefined;
              const on = panel.slot === slot;
              if (!p) {
                return (
                  <button key={slot} type="button" aria-pressed={on} aria-label={T.openSpot(raid.name, g, slot)} onClick={() => props.setSlot(slot)} className={`min-h-11 rounded-lg border px-1 text-xs font-semibold ${on ? "border-indigo-400 bg-indigo-800 text-white" : "border-dashed border-zinc-600 text-zinc-300"}`}>
                    {T.open}
                  </button>
                );
              }
              return (
                <button key={slot} type="button" aria-pressed={on} aria-label={T.selectPlate(p.name ?? T.noName)} onClick={() => props.openPerson(slot)} className={`relative min-h-11 min-w-0 overflow-hidden rounded-lg border px-1 text-xs font-semibold ${on ? "border-indigo-400 bg-indigo-800" : "border-line-strong bg-zinc-800"}`}>
                  <span className="block truncate">{firstName(p)}</span>
                  <i aria-hidden="true" className={`absolute inset-x-1.5 bottom-0.5 block h-[3px] rounded plate-bar cc-${p.wowClass ?? ""}`} />
                </button>
              );
            })}
          </div>
              )
            )}
            {/* On a short phone the filters scroll with the people; the title, Done and the spots stay. */}
            {list.total > 0 && <div className="[@media(max-height:700px)]:hidden">{filters}</div>}
          </>
        )
      }
    >
      <p role="status" className="sr-only">
        {props.said}
      </p>
      {panel && props.blocked && (
        <p className="flex flex-wrap items-center gap-x-2 rounded-lg border border-red-500 bg-[#2a1515] px-3 py-2 text-sm" data-panel-blocked>
          <span>{props.blocked.words}</span>
          {props.blocked.who && <WhoLink saved={props.blocked.who} />}
        </p>
      )}
      {panel && (
        <>
          {list.total > 0 && <div className="hidden [@media(max-height:700px)]:block">{filters}</div>}
          <div className="flex flex-col gap-1.5 pr-0.5">
            {list.groups.map((grp) => (
              <div key={`${grp.role}${grp.os}`} className="flex flex-col gap-1">
                <h4 className="mt-1 text-[11px] font-semibold tracking-[0.06em] text-zinc-400 uppercase">{grp.os ? T.benchOs(T.roleWord[grp.role], grp.people.length) : T.benchMs(T.filter[grp.role], grp.people.length)}</h4>
                {grp.people.map((p) => (
                  <div key={p.key} className={`relative ${plateClass({ person: p, spec: grp.os ? "OFF" : "MAIN", large: true, lit: !!h && lights(h.light, h.bench, p, benchPlays(p)), badgeLit: grp.os || (!!h && !!badgeLit(h.light, h.bench, p, "MAIN")) })}`}>
                    <button type="button" aria-label={g === SUB_GROUP ? T.addAsSub(p.name ?? T.noName) : `${swapPerson ? T.inFor(firstName(swapPerson)) : T.addToGroup(g)}: ${p.name ?? T.noName}`} onClick={() => props.add(p.key, grp.os ? "OFF" : "MAIN")} className="absolute inset-0 rounded-[5px]" />
                    <PlateBody person={p} spec={grp.os ? "OFF" : "MAIN"} ringed={grp.os ? "OFF" : h ? badgeLit(h.light, h.bench, p, "MAIN") : null} large onSpec={(s) => props.add(p.key, s)} />
                  </div>
                ))}
              </div>
            ))}
            {list.total === 0 && <p className="text-[13px] text-muted">{data.night.kind !== "MANDATORY" && !data.people.some((p) => p.state === "IN") ? T.benchNobody : T.benchEmpty(card.short)}</p>}
            <SavedFold people={list.saved} card={card} large />
          </div>
          {/* Kept within reach at the end: the class filter, Freelancers waiting and Called out. */}
          {classes.length > 1 && (
            <div className="flex flex-wrap gap-1.5 border-t border-line pt-2" role="group" aria-label={T.classFilters}>
              {classes.map((c) => {
                const on = cls === c;
                return (
                  <button key={c} type="button" aria-pressed={on} onClick={() => props.setCls(on ? null : c)} className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-sm font-semibold ${on ? "border-indigo-400 bg-indigo-900" : "border-line-strong"}`}>
                    <span aria-hidden="true" className={`size-2 rounded-full ${classBg(c)}`} />
                    <span className={classText(c)}>{CLASS_WORD[c] ?? c}</span>
                    <span className="text-muted">{list.classCounts.get(c)}</span>
                  </button>
                );
              })}
            </div>
          )}
          {data.waiting > 0 && (
            <p className="text-sm text-sky-300">
              {T.waiting(data.waiting)}{" "}
              <Link to={PAGES.night} search={{ id: data.night.id }} className="underline">
                {T.waitingLink}
              </Link>
            </p>
          )}
          <CalledOutList outPeople={outPeople} optional={data.night.kind !== "MANDATORY"} />
        </>
      )}
    </BottomSheet>
  );
}

/** One placed person's choices on the phone: MS or OS, Swap with someone, Move to another group, Take out (the owner). */
function PhonePersonPanel(props: PanelProps & { slot: number | null; swap: (slot: number) => void; swapIn: (slot: number) => void; toSubs: (slot: number) => void; moving: boolean; setMoving: (on: boolean) => void; moveTo: (n: number) => void; full: string | null }) {
  const { data, sheet, ctx, raid, g, slot, personOf, apply, card } = props;
  const spot = slot === null ? undefined : spotAt(sheet, { raidId: raid.id, group: g, slot });
  const p = spot ? personOf(spot.key) : undefined;
  const row = "flex min-h-12 w-full items-center justify-between gap-2 border-t border-line text-left";
  return (
    <BottomSheet open={!!spot && !!p} title={p?.name ?? T.noName} sub={g === SUB_GROUP ? T.subWord : T.group(g)} onClose={props.close} back={props.back} top={props.top}>
      {spot && p && (
        <>
          {/* The player card at the top of their sheet (the owner, 2027-01-02), as on a computer. */}
          <section aria-labelledby={`pc-${p.key}`} className="flex flex-col gap-1 rounded-xl border border-line-strong bg-ground px-3 py-2.5" data-pc-sheet>
            <h3 id={`pc-${p.key}`} className="text-[10.5px] font-bold tracking-[0.06em] text-indigo-300 uppercase">{T.playerCard.heading}</h3>
            <PlayerCardBody person={p} teamId={props.data.teamId} raids={props.data.raids} zone={props.data.timezone} />
          </section>
          <div role="radiogroup" aria-label={T.playsHereAs} className="grid grid-cols-2 gap-1.5">
            {(["MAIN", "OFF"] as SpotSpec[]).filter((s) => s === "MAIN" || p.offSpec).map((s) => {
              const on = spot.spec === s;
              const role = s === "OFF" ? p.offRole! : p.role;
              return (
                <button key={s} type="button" role="radio" aria-checked={on} onClick={() => apply(setSpec(sheet, data.people, spot, s))} className={`inline-flex min-h-12 items-center justify-center gap-1.5 rounded-lg border px-2 text-sm font-semibold ${on ? "border-indigo-400 bg-indigo-800" : "border-line-strong bg-ground"}`}>
                  <span className={ROLE_FILTER_TEXT[role]}>
                    <RoleGlyph role={role} size={14} />
                  </span>
                  {`${(s === "OFF" ? p.offSpec : p.spec) ?? T.noSpec} (${s === "OFF" ? "OS" : "MS"})`}
                </button>
              );
            })}
          </div>
          {!p.offSpec && <span className="text-sm text-muted">{T.noOs}</span>}
          {g === SUB_GROUP ? (
            <SubChoices {...props} spot={spot} row={row} />
          ) : (
          <div className="flex flex-col">
            <button type="button" className={row} onClick={() => props.swap(spot.slot)}>
              <span className="font-semibold">{T.swapWith}</span>
              <span className="text-sm text-muted">{T.opensBench}</span>
            </button>
            {raid.groups > 1 && (
              <button type="button" className={row} aria-expanded={props.moving} onClick={() => props.setMoving(!props.moving)}>
                <span className="font-semibold">{T.moveToGroup}</span>
                <span className="text-sm text-muted">{props.moving ? "" : T.pickAGroup}</span>
              </button>
            )}
            {props.moving && (
              <div role="group" aria-label={T.moveToGroup} className="flex flex-wrap gap-1.5 pb-2">
                {Array.from({ length: raid.groups }, (_, i) => i + 1).filter((n) => n !== g).map((n) => {
                  const free = [1, 2, 3, 4, 5].filter((k) => !spotAt(sheet, { raidId: raid.id, group: n, slot: k })).length;
                  return (
                    <button key={n} type="button" disabled={free === 0} onClick={() => props.moveTo(n)} className={`${btn} min-h-11 disabled:opacity-50`}>
                      {T.groupOpen(n, free)}
                    </button>
                  );
                })}
              </div>
            )}
            {raid.subs && (
              <button type="button" className={`${row} disabled:opacity-50`} disabled={nextSubSlot(sheet, raid.id) === undefined} onClick={() => props.toSubs(spot.slot)}>
                <span className="font-semibold">{T.moveToSubs}</span>
                <span className="text-sm text-muted">{nextSubSlot(sheet, raid.id) === undefined ? T.subsFullShort : ""}</span>
              </button>
            )}
            {props.full && <p role="status" className="pb-2 text-sm text-amber-200">{props.full}</p>}
            {/* Focus goes back to their spot, never the page's top (QA). */}
            <button type="button" className={row} onClick={() => { apply(takeOut(sheet, ctx, spot)); props.close(); focusBack(props.back); }}>
              <span className="font-semibold text-[#fca5a5]">{T.takeOut(card.raidIds.length > 1 ? shortRaid(raid.name, card.short) : card.short)}</span>
              <span className="text-sm text-muted">{T.backToBench}</span>
            </button>
          </div>
          )}
        </>
      )}
    </BottomSheet>
  );
}

/** A sub's choices on the phone (UX): Swap in for someone, Put in a group (only with a spot open), Take out of subs. */
function SubChoices(props: PanelProps & { spot: Spot; row: string; swapIn: (slot: number) => void; moving: boolean; setMoving: (on: boolean) => void; moveTo: (n: number) => void; full: string | null }) {
  const { sheet, ctx, raid, spot, row, apply } = props;
  const groups = Array.from({ length: raid.groups }, (_, i) => i + 1).map((n) => ({ n, free: [1, 2, 3, 4, 5].filter((k) => !spotAt(sheet, { raidId: raid.id, group: n, slot: k })).length }));
  const open = groups.filter((x) => x.free > 0);
  const anyPlaced = sheet.spots.some((x) => x.raidId === raid.id && !isSub(x));
  return (
    <div className="flex flex-col">
      {anyPlaced && (
        <button type="button" className={row} onClick={() => props.swapIn(spot.slot)}>
          <span className="font-semibold">{T.swapIn}</span>
          <span className="text-sm text-muted">{T.pickWhoSitsOut}</span>
        </button>
      )}
      {open.length > 0 && (
        <button type="button" className={row} aria-expanded={props.moving} onClick={() => (open.length === 1 ? props.moveTo(open[0]!.n) : props.setMoving(!props.moving))}>
          <span className="font-semibold">{T.putInGroup}</span>
          <span className="text-sm text-muted">{props.moving || open.length === 1 ? "" : T.pickAGroup}</span>
        </button>
      )}
      {props.moving && (
        <div role="group" aria-label={T.putInGroup} className="flex flex-wrap gap-1.5 pb-2">
          {open.map(({ n, free }) => (
            <button key={n} type="button" onClick={() => props.moveTo(n)} className={`${btn} min-h-11`}>
              {T.groupOpen(n, free)}
            </button>
          ))}
        </div>
      )}
      {props.full && <p role="status" className="pb-2 text-sm text-amber-200">{props.full}</p>}
      <button type="button" className={row} onClick={() => { apply(takeOut(sheet, ctx, spot)); props.close(); focusBack(props.back); }}>
        <span className="font-semibold text-[#fca5a5]">{T.takeOutOfSubs}</span>
        <span className="text-sm text-muted">{T.backToBench}</span>
      </button>
    </div>
  );
}

/** Swap in a sub on the phone: the raid's players by group, in the same panel; tapping one puts the sub in their spot and makes them the sub. */
function PhoneSwapInPanel(props: PanelProps & { slot: number | null; pickOut: (at: At) => void }) {
  const { sheet, raid, personOf, slot } = props;
  const sub = slot === null ? undefined : spotAt(sheet, { raidId: raid.id, group: SUB_GROUP, slot });
  const who = sub ? personOf(sub.key) : undefined;
  return (
    <BottomSheet open={!!sub && !!who} title={T.swapInTitle(firstName(who))} sub={T.pickWhoSitsOut} onClose={props.close} back={props.back} top={props.top}>
      {sub && who && (
        <div className="flex flex-col gap-1.5">
          {Array.from({ length: raid.groups }, (_, i) => i + 1).map((n) => {
            const placed = [1, 2, 3, 4, 5].flatMap((k) => {
              const x = spotAt(sheet, { raidId: raid.id, group: n, slot: k });
              const p = x ? personOf(x.key) : undefined;
              return x && p ? [{ x, p }] : [];
            });
            if (!placed.length) return null;
            return (
              <div key={n} role="group" aria-label={T.group(n)} className="flex flex-col gap-1">
                <h4 className="mt-1 text-[11px] font-semibold tracking-[0.06em] text-zinc-400 uppercase">{T.group(n)}</h4>
                {placed.map(({ x, p }) => (
                  <div key={x.slot} className={`relative ${plateClass({ person: p, spec: x.spec, large: true, stale: p.state !== "IN" })}`}>
                    <button type="button" aria-label={`${T.swapInFor(firstName(who))} ${p.name ?? T.noName}`} onClick={() => props.pickOut(x)} className="absolute inset-0 rounded-[5px]" />
                    <PlateBody person={p} spec={x.spec} large stale={p.state !== "IN"} />
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </BottomSheet>
  );
}

/** What's lit, in words: a buff, a token group or a role (the phone's chip beside Details). */
function lightName(l: Light): string {
  if (l.kind === "buff") return BUFFS.find((b) => b.id === l.id)?.name ?? l.id;
  if (l.kind === "token") return T.tokenGroup[l.group];
  if (l.kind === "role") return T.filter[l.role];
  return "";
}

/**
 * A panel from the bottom of the phone, with Done (the owner's Version 3: Details; next, the
 * Bench). It holds focus while open, closes on Done, Escape or a tap outside, and gives focus
 * back to the button that opened it. With closeOnLight, lighting something in it closes it, so
 * the players it lights show.
 */
export function BottomSheet({ open, title, sub, aside, pinned, onClose, back, top, closeOnLight = false, children }: { open: boolean; title: string; sub?: string; aside?: ReactNode; pinned?: ReactNode; onClose: () => void; back: ElRef; top?: ElRef; closeOnLight?: boolean; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  // The card's top row (name, status, totals) stays in sight above the panel, undimmed and only for
  // reading: it's brought under the site's top bar if it's off screen, the panel never covers it, and
  // the page goes back where it was on close (the owner).
  const [edge, setEdge] = useState(0);
  const scrolled = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!open || !top?.current) return;
    const row = top.current;
    const r = row.getBoundingClientRect();
    if (r.top < 56 || r.bottom > window.innerHeight * 0.45) {
      scrolled.current = window.scrollY;
      const card = row.closest("section") ?? row;
      window.scrollTo({ top: card.getBoundingClientRect().top + window.scrollY - 60, behavior: "instant" });
    }
    setEdge(Math.round(row.getBoundingClientRect().bottom) + 6);
    return () => {
      if (scrolled.current !== null) window.scrollTo({ top: scrolled.current, behavior: "instant" });
      scrolled.current = null;
    };
  }, [open, top]);
  const id = useId();
  const light = useHighlight()?.light;
  const lit = useRef(light?.n);
  const close = useCallback(() => {
    onClose();
    focusBack(back);
  }, [onClose, back]);
  useEffect(() => {
    if (open) lit.current = light?.n;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (open && closeOnLight && light && light.n !== lit.current) close();
  }, [open, closeOnLight, light, close]);
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>("[data-sheet-done]")?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      } else if (e.key === "Tab" && panel.current) {
        const all = [...panel.current.querySelectorAll<HTMLElement>("button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex='-1'])")];
        const first = all[0];
        const last = all[all.length - 1];
        if (!first || !last) return;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open, close]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      {/* Above the card's top row: a clear layer, so the row shows as it is and a tap there closes, like a tap outside. */}
      <button type="button" tabIndex={-1} aria-hidden="true" className="sheet-top absolute inset-x-0 top-0" onClick={close} ref={(el) => el?.style.setProperty("--edge", `${edge}px`)} />
      <button type="button" tabIndex={-1} aria-hidden="true" className="sheet-dim absolute inset-x-0 bottom-0 bg-black/60" onClick={close} ref={(el) => el?.style.setProperty("--edge", `${edge}px`)} />
      <div ref={(el) => { panel.current = el; el?.style.setProperty("--edge", `${edge}px`); }} role="dialog" aria-modal="true" aria-labelledby={id} className="sheet-panel relative flex flex-col gap-2 rounded-t-2xl border-t border-line-strong bg-surface pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        {/* The title, Done and anything pinned stay put; only what's below scrolls (UX). */}
        <div className="flex shrink-0 items-center justify-between gap-2 px-4">
          <h2 id={id} className="min-w-0 truncate text-base font-bold">
            {title}
            {sub && <span className="ml-2 text-sm font-normal text-muted">{sub}</span>}
          </h2>
          <span className="flex shrink-0 items-center gap-3">
            {aside}
            <button type="button" data-sheet-done onClick={close} className="min-h-11 min-w-11 px-1 text-sm font-semibold text-indigo-300">
              {T.done}
            </button>
          </span>
        </div>
        {pinned && <div className="flex shrink-0 flex-col gap-2 px-4">{pinned}</div>}
        <div tabIndex={-1} className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-4" data-sheet-scroll>
          {children}
        </div>
      </div>
    </div>
  );
}

function PhoneSheet(props: Shared & { setCardKey: (k: string) => void; setClassColors: (on: boolean) => void; onMove: (k: string, by: -1 | 1) => void; reorder: boolean; setReorder: (on: boolean) => void }) {
  const groupFit = useCardFitValue();
  const { data, sheet, cards, card, ctx, pick, setPick, apply, personOf, classColors, setClassColors } = props;
  const raids = card.raidIds.map((id) => data.raids.find((r) => r.id === id)!).filter(Boolean);
  const [raidId, setRaidId] = useState(raids[0]?.id ?? "");
  const raid = raids.find((r) => r.id === raidId) ?? raids[0]!;
  const [group, setGroup] = useState(1);
  // A raid tab on another card switches the card, then this raid.
  const wanted = useRef<string | null>(null);
  useEffect(() => {
    setRaidId(wanted.current && raids.some((r) => r.id === wanted.current) ? wanted.current : (raids[0]?.id ?? ""));
    wanted.current = null;
    setGroup(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.key]);
  const [details, setDetails] = useState(false);
  const detailsButton = useRef<HTMLButtonElement>(null);
  const topRow = useRef<HTMLDivElement>(null);
  // The S tab (owner): the raid's subs, where group 0 is shown; a raid with one boss has none.
  const subView = group === SUB_GROUP && raid.subs;
  const g = subView ? SUB_GROUP : Math.min(Math.max(group, 1), raid.groups);
  const spots = subView ? subsOf(sheet, raid.id).map((x) => ({ slot: x.slot, spot: x as Spot | undefined })) : [1, 2, 3, 4, 5].map((slot) => ({ slot, spot: spotAt(sheet, { raidId: raid.id, group: g, slot }) }));
  const nextSub = raid.subs ? nextSubSlot(sheet, raid.id) : undefined;
  const filled = spots.filter((s) => s.spot).length;
  const buffs = buffsOf(sheet, data.people, raid);
  const nextOpen = Array.from({ length: raid.groups }, (_, i) => i + 1).find((n) => n !== g && openSlot(sheet, raid.id, n) !== undefined);
  const h = useHighlight();
  const twice = clashes(sheet, data.cards, card);
  const [full, setFull] = useState<string | null>(null);
  // The phone's panels (the owner's Version 3): the Bench for one spot of this group, or one placed person's choices.
  const [panel, setPanel] = useState<{ kind: "bench"; slot: number; swap?: boolean } | { kind: "person"; slot: number } | { kind: "swapin"; slot: number } | null>(null);
  const [filter, setFilter] = useState<BenchFilter>("ALL");
  const [cls, setCls] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [said, setSaid] = useState("");
  const [blocked, setBlocked] = useState<{ words: string; who?: SavedTo } | null>(null);
  useEffect(() => setBlocked(null), [panel?.kind, raid.id, g]);
  const opener = useRef<HTMLElement | null>(null);
  const held = data.final.includes(raid.id);
  const outPeople = data.people.filter((p) => p.state === "OUT");
  const open = (next: NonNullable<typeof panel>, from: HTMLElement | null) => {
    setFull(null);
    setMoving(false);
    if (from) opener.current = from;
    // A locked-in raid opens no choices, for the Bench or a person: one line says so, with Unlock (QA).
    if (held) return props.hitLocked(raid.id);
    setPanel(next);
  };
  /** Puts someone in the Bench panel's spot, then moves on to the group's next open spot, or closes when it's full. */
  function add(key: string, spec: SpotSpec = "MAIN") {
    if (panel?.kind !== "bench") return;
    const at = { raidId: raid.id, group: g, slot: panel.slot };
    const c = place(sheet, ctx, key, at);
    // Saved to another copy: nothing moves, and the panel says why, where it's read (engineering).
    if (c.blocked) {
      setBlocked({ words: c.blocked, ...(c.savedTo ? { who: c.savedTo } : {}) });
      setSaid(c.blocked);
      return;
    }
    setBlocked(null);
    const spot = spotAt(c.sheet, at);
    const next = spec === "OFF" && spot ? setSpec(c.sheet, data.people, spot, "OFF").sheet : c.sheet;
    apply({ sheet: next, label: c.label });
    // Said inside the panel, as the page's own announcements sit behind it: who went in, then the new totals.
    const t = roleCounts(next.spots.filter((x) => x.raidId === raid.id), data.people, [raid]);
    setSaid(`${T.placedWho(firstName(personOf(key)))} ${T.roleTotals(t.TANK, t.HEALER, t.DAMAGE)}.`);
    const slot = panel.swap ? undefined : g === SUB_GROUP ? nextSubSlot(next, raid.id) : openSlot(next, raid.id, g);
    setPanel(slot === undefined ? null : { kind: "bench", slot });
    if (slot === undefined) focusBack(opener);
  }
  function moveTo(n: number) {
    if (panel?.kind !== "person") return;
    const spot = spotAt(sheet, { raidId: raid.id, group: g, slot: panel.slot });
    const slot = openSlot(sheet, raid.id, n);
    if (!spot) return;
    if (slot === undefined) return setFull(T.groupFull(n));
    apply(place(sheet, ctx, spot.key, { raidId: raid.id, group: n, slot }));
    setPanel(null);
    setGroup(n);
    focusBack(opener);
  }
  /** A sub in for someone placed: the panel closes, the S tab stays, and it's said (UX). */
  function swapIn(at: At) {
    if (panel?.kind !== "swapin") return;
    const sub = spotAt(sheet, { raidId: raid.id, group: SUB_GROUP, slot: panel.slot });
    if (!sub) return;
    // The page says the change ("Fenna in for Brakka. Brakka is a sub."), as for every change.
    apply(place(sheet, ctx, sub.key, at));
    setPanel(null);
    focusBack(opener);
  }
  /** Someone placed moves to this raid's subs. */
  function toSubs(slot: number) {
    const spot = spotAt(sheet, { raidId: raid.id, group: g, slot });
    const free = nextSubSlot(sheet, raid.id);
    if (!spot || free === undefined) return;
    apply(place(sheet, ctx, spot.key, { raidId: raid.id, group: SUB_GROUP, slot: free }));
    setPanel(null);
    focusBack(opener);
  }
  function tile(n: number) {
    setFull(null);
    setPanel(null);
    setGroup(n);
  }
  const tab = (on: boolean) => `min-h-11 shrink-0 rounded-full border px-3 text-sm font-semibold whitespace-nowrap ${on ? "border-indigo-400 bg-indigo-900" : "border-line bg-surface"}`;
  const pickRaid = (c: LineupCard, r: LineupRaid) => {
    setPick(null);
    setFull(null);
    if (c.key !== card.key) {
      wanted.current = r.id;
      props.setCardKey(c.key);
    } else {
      setRaidId(r.id);
      setGroup(1);
    }
  };
  // The floating chip shows only while the buffs strip is folded: open, the strip's own stepper and ✕ say it (UX).
  const stripOpen = !!useDock()?.open;
  const lit = h?.light && h.light.kind !== "bench" && !stripOpen ? lightName(h.light) : null;
  const many = raid.groups > 4;
  return (
    <div className="flex flex-col gap-3">
      {/* Version 3 (the owner): one row of raid tabs, one per raid, with the night's ··· at the right. */}
      <div className="flex items-start gap-1.5">
        <div role="tablist" aria-label={T.raidTabs} className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto">
          {cards.flatMap((c) => {
            const rs = c.raidIds.map((id) => data.raids.find((r) => r.id === id)!).filter(Boolean);
            return rs.map((r) => {
              const on = r.id === raid.id && c.key === card.key;
              const n = countedIn(sheet, data.people, r);
              return (
                <button key={r.id} type="button" role="tab" aria-selected={on} aria-label={T.raidTab(rs.length > 1 ? shortRaid(r.name, c.short) : c.short, n, r.size)} className={tab(on)} onClick={() => pickRaid(c, r)}>
                  {rs.length > 1 ? shortRaid(r.name, c.short) : c.short}
                </button>
              );
            });
          })}
        </div>
        <PhoneMenu
          items={[
            ...(cards.length > 1 ? [{ label: T.changeOrder, run: () => props.setReorder(!props.reorder) }] : []),
            { label: classColors ? T.roleColors : T.classColors, run: () => setClassColors(!classColors) },
          ]}
        />
      </div>
      {props.reorder && <Reorder cards={cards} ctx={ctx} onMove={props.onMove} done={() => props.setReorder(false)} />}
      <LockedLines {...props} raid={raid} />
      <BottomSheet open={details} title={raid.label} onClose={() => setDetails(false)} back={detailsButton} top={topRow} closeOnLight>
        {keptOutSpots(sheet, data.people, raid).length > 0 && (
          <div className="flex items-center justify-between gap-2 border-b border-line pb-2" data-details-kept-out>
            <span className="text-sm font-semibold">{T.savedElsewhereLabel}</span>
            <TakeOutSavedChip raid={raid} sheet={sheet} data={data} apply={apply} large />
          </div>
        )}
        {data.raidSaved[raid.id] && (
          <div className="flex items-center justify-between gap-2 border-b border-line pb-2" data-details-saved>
            <span className="text-sm font-semibold">{T.savedDetailLabel}</span>
            <span className="flex items-center gap-1.5">
              <span className={`${chip} bg-[#3d331a] text-[#ffe08a]`} title={T.savedChipTitle}>
                {T.savedDetail(data.raidSaved[raid.id]!.saved, data.raidSaved[raid.id]!.out)}
              </span>
            </span>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 border-b border-line pb-2">
          <span className="text-sm font-semibold">{T.roles}</span>
          <span className="flex items-center gap-1.5">
            <RoleCounts raid={raid} sheet={sheet} people={data.people} large />
          </span>
        </div>
        <div>
          <TokenHeaders {...tokensOf(sheet, data.people, raid)} large />
        </div>
      </BottomSheet>
      <p role="status" className={full ? "text-sm text-amber-200" : "sr-only"}>
        {full ?? ""}
      </p>
      <section className="flex flex-col gap-2 rounded-[14px] border border-line bg-surface p-3" aria-label={subView ? T.subsStrip(raid.name, filled) : T.phoneStrip(raid.name, g, filled)}>
        {/* Under the Publish bar (z-30) as the page scrolls; raised above it only while its menu is open, so the menu's sheet covers the bar (UX). */}
        <div className="sticky top-14 z-10 has-[button[aria-expanded=true]]:z-[35] -mx-3 -mt-3 flex flex-col gap-0.5 rounded-t-[14px] bg-surface px-3 pt-3 pb-1">
          {/* The raid's own heading carries its status, Locked in and its options, apart from the night's ··· (UX). */}
          {/* The name stays whole on one line; the controls drop below it when both don't fit. */}
          {/* The name with its status in words under it; the totals, ··· and the lock on the right (the owner's v3). */}
          <div ref={topRow} className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-col">
              <h3 className="truncate text-lg leading-tight font-bold">{raids.length > 1 ? shortRaid(raid.name, card.short) : card.short}</h3>
              <span className={`text-xs ${STATUS_WORD_TONE[statusOf(props, raid.id)]}`} title={T.raidStatusTitle[statusOf(props, raid.id)]} data-raid-status={statusOf(props, raid.id)}>
                {T.raidStatus[statusOf(props, raid.id)]}
              </span>
            </div>
            <RaidControls {...props} raid={raid} noStatus before={<span className="mr-1"><RoleTotals raid={raid} sheet={sheet} people={data.people} wide /></span>} />
          </div>
          {/* Groups as number tabs (with someone selected, a tab moves them there), then what's lit and Details (the owner's Version 3). */}
          <div className="flex items-center gap-1">
            <div role="group" aria-label={T.groupTiles} className={`flex min-w-0 flex-1 items-center overflow-x-auto ${many ? "" : "gap-0.5"}`}>
              {!many && <span className="pr-1 text-sm text-muted max-[379px]:hidden" aria-hidden="true">{T.groupWord}</span>}
              {Array.from({ length: raid.groups }, (_, i) => i + 1).map((n) => (
                <button key={n} type="button" data-group-tab aria-pressed={n === g} aria-label={T.group(n)} onClick={() => tile(n)} className={`min-h-11 shrink-0 border-b-2 text-base font-semibold ${many ? "w-8 max-[379px]:w-auto max-[379px]:min-w-6 max-[379px]:flex-1 max-[379px]:basis-0" : raid.subs ? "w-9" : "min-w-11 px-2"} ${n === g ? "border-indigo-400 text-zinc-100" : "border-transparent text-muted"}`}>
                  {n}
                </button>
              ))}
              {/* Subs after the groups, as "S" with no count; screen readers hear "Subs, 2" (owner, UX). */}
              {raid.subs && (
                <button type="button" data-group-tab data-subs-tab aria-pressed={subView} aria-label={T.subsTabLabel(subsOf(sheet, raid.id).length)} onClick={() => tile(SUB_GROUP)} className={`min-h-11 shrink-0 border-b-2 text-base font-semibold ${many ? "ml-1 w-8 max-[379px]:w-7" : "ml-2 w-9"} ${subView ? "border-indigo-400 text-zinc-100" : "border-transparent text-muted"}`}>
                  {T.subsTab}
                </button>
              )}
            </div>
            {lit && (
              <button type="button" onClick={() => h!.toggle(h!.light!)} aria-label={T.clearLight(lit)} className={`inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg bg-zinc-700 px-2.5 text-sm font-semibold ${FLOAT_CHIP}`}>
                {`${lit} ✕`}
              </button>
            )}
            <button ref={detailsButton} type="button" aria-haspopup="dialog" aria-expanded={details} onClick={() => setDetails(true)} className="min-h-11 shrink-0 text-sm font-semibold text-indigo-300">
              {T.details}
            </button>
          </div>
        </div>
        {/* The group on screen is one card for names (engineering). */}
        <CardFitContext.Provider value={groupFit}>
        {spots.map(({ slot, spot }) => {
          const p = spot ? personOf(spot.key) : undefined;
          if (!spot || !p) {
            // An open spot opens the Bench for it (the owner).
            return (
              <button key={slot} type="button" aria-haspopup="dialog" aria-label={T.openSpot(raid.name, g, slot)} onClick={(e) => open({ kind: "bench", slot }, e.currentTarget)} className="flex min-h-12 items-center gap-2 rounded-lg border border-dashed border-zinc-600 px-3 text-left text-sm text-zinc-300 hover:border-zinc-400">
                <span aria-hidden="true" className="text-base">+</span>
                {T.open}
              </button>
            );
          }
          const at = { raidId: raid.id, group: g, slot };
          const isPicked = panel?.kind === "person" && panel.slot === slot;
          // Saved to another copy of this raid since they were placed: marked as on the desktop (UX).
          const keptOut = savedElsewhere(p, raid);
          const stale = p.state !== "IN" || twice.has(p.key) || !!keptOut;
          // A plain box: one button for their choices, and the MS and OS badges as their own buttons.
          return (
            <div key={slot} data-saved-elsewhere={keptOut ? "" : undefined} className={`relative ${plateClass({ person: p, spec: spot.spec, stale, picked: isPicked, large: true, lit: !!h && lights(h.light, h.bench, p, spotPlays(p, spot)), badgeLit: !!h && !!badgeLit(h.light, h.bench, p, spot.spec) })} ${subView ? "border-dashed" : ""} ${keptOut ? "outline-2 -outline-offset-2 outline-red-500" : ""}`}>
              <button type="button" aria-haspopup="dialog" aria-label={keptOut ? `${T.selectPlate(p.name ?? T.noName)}, ${T.savedTo(keptOut.raidName)}` : T.selectPlate(p.name ?? T.noName)} onClick={(e) => open({ kind: "person", slot }, e.currentTarget)} data-spot={spotKey(at)} className="absolute inset-0 rounded-[5px]" />
              <PlateBody person={p} spec={spot.spec} ringed={h ? badgeLit(h.light, h.bench, p, spot.spec) : null} stale={stale} clash={keptOut && p.state === "IN" ? T.savedShort(savedShortName(keptOut, data.cards)) : twice.has(p.key) && p.state === "IN" ? alsoIn(sheet, data.raids, data.cards, spot, p.key) : undefined} large onSpec={(s) => apply(setSpec(sheet, data.people, spot, s))} />
            </div>
          );
        })}
        </CardFitContext.Provider>
        {subView && nextSub !== undefined && (
          <button type="button" aria-haspopup="dialog" aria-label={T.addSubLabel(raid.name)} onClick={(e) => open({ kind: "bench", slot: nextSub }, e.currentTarget)} className="flex min-h-12 items-center gap-2 rounded-lg border border-dashed border-zinc-600 px-3 text-left text-sm text-zinc-300 hover:border-zinc-400">
            {T.addSub}
          </button>
        )}
        {!subView && filled === 5 && nextOpen && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
            <span className="text-[13px] text-muted">{T.groupFull(g)}</span>
            <button type="button" className={`${btn} min-h-11`} onClick={() => setGroup(nextOpen)}>
              {T.goToGroup(nextOpen)}
            </button>
          </div>
        )}
        <PhoneBenchPanel {...props} raid={raid} g={g} panel={panel?.kind === "bench" ? panel : null} setSlot={(slot) => setPanel({ kind: "bench", slot })} openPerson={(slot) => setPanel({ kind: "person", slot })} close={() => setPanel(null)} back={opener} top={topRow} filter={filter} setFilter={setFilter} cls={cls} setCls={setCls} add={add} outPeople={outPeople} said={said} blocked={blocked} />
        <PhonePersonPanel {...props} raid={raid} g={g} slot={panel?.kind === "person" ? panel.slot : null} close={() => setPanel(null)} back={opener} top={topRow} swap={(slot) => setPanel({ kind: "bench", slot, swap: true })} swapIn={(slot) => setPanel({ kind: "swapin", slot })} toSubs={toSubs} moving={moving} setMoving={setMoving} moveTo={moveTo} full={full} />
        <PhoneSwapInPanel {...props} raid={raid} g={g} slot={panel?.kind === "swapin" ? panel.slot : null} close={() => setPanel(null)} back={opener} top={topRow} pickOut={swapIn} />
        {!subView && (
          <div className="border-t border-line pt-1">
            <BuffsLine phone raidId={raid.id} label={raid.label} buffs={buffs} />
          </div>
        )}
      </section>
    </div>
  );
}
