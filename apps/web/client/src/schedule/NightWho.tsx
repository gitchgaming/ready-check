import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { RosterPanels, type PanelSection } from "../components/RosterPanels.js";
import { useWidth } from "../components/useWidth.js";

/** The night page's groupings (Role to start). */
export const NIGHT_GROUPINGS = ["role", "class"] as const;
export type Grouping = (typeof NIGHT_GROUPINGS)[number];
import { buttonClass, secondaryClass } from "../App.js";
import { RankedName, RankGlyph, rankOf } from "../components/RankBadge.js";
import { Menu, type MenuItem } from "../components/Menu.js";
import { ROLE_STYLE, RoleBadge } from "../components/RoleBadge.js";
import { classText } from "../components/classColors.js";
import { text } from "../text.js";
import { addRaidCall, clockOf, localDate, localTime, mineCall, personCall, refusedCode, resultCall, rowKey, shortDate, zoneName, type NightData, type NightPerson, type PageRaid, type Sent, type Settle, type SpecRole } from "./api.js";
import { BossCount, RaidButtons, RaidName, RaidSub, ResultTag, type RaidControls } from "./Lockout.js";
import { WhoWasInDialog } from "./WhoWasIn.js";
import { RaidTile, raidLabel, raidTitle, sizeTile, Tag } from "./parts.js";

// The Night page's parts. Layout B (owner and UX, 2027-01-01,
// /mnt/project-files/reviews/ux-night-roster/build-spec.md): the roster comes
// first, as panels (components/RosterPanels.tsx) grouped by role or class,
// with who called out as one line above it. A name filter narrows every
// panel. Phones stack it: raids folded into one line, your own card, who's
// coming, then the panels, each folding from its heading (remembered per
// device and team), with a role bar that sticks under the top bar.

const N = text.night;
const S = text.schedule;
export const ROLES: SpecRole[] = ["TANK", "HEALER", "DAMAGE"];

/** Whether a media query matches, kept up to date. */
export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const change = () => setOn(list.matches);
    change();
    list.addEventListener("change", change);
    return () => list.removeEventListener("change", change);
  }, [query]);
  return on;
}

export const nameOf = (p: NightPerson) => p.name ?? N.noMain;
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** Whether a person's name holds what's typed, ignoring capitals and accents. */
export const matches = (p: NightPerson, q: string) => !q.trim() || fold(nameOf(p)).includes(fold(q.trim()));

/** The owner's order within a role: those with an off-spec first, then class, then name. */
export function byRoleOrder(a: NightPerson, b: NightPerson): number {
  return Number(!a.offRole) - Number(!b.offRole) || (a.wowClass ?? "~").localeCompare(b.wowClass ?? "~") || nameOf(a).localeCompare(nameOf(b)) || rowKey(a).localeCompare(rowKey(b));
}

/** The name with what's typed highlighted (the first match). */
function Highlight({ words, q }: { words: string; q: string }) {
  const t = q.trim();
  if (!t) return <>{words}</>;
  // Accents fold one letter to one, so an index in the folded name is an index in the name.
  const at = [...fold(words)].join("").indexOf(fold(t));
  if (at < 0 || fold(words).length !== words.length) return <>{words}</>;
  return (
    <>
      {words.slice(0, at)}
      <mark className="rounded-[3px] bg-[#4338ca] text-white">{words.slice(at, at + t.length)}</mark>
      {words.slice(at + t.length)}
    </>
  );
}

/** "Protection Paladin", or the class alone with no spec chosen. */
export const specClass = (p: NightPerson) => [p.spec, p.wowClass ? (N.classes[p.wowClass] ?? p.wowClass) : null].filter(Boolean).join(" ");

/**
 * In and Out as two native radios, 44 × 36 each. `mine` is your own card's, one size up
 * (56 × 40, 44 px tall, as wide as the card on phones), sent as your own. A sign-up is never
 * this switch but a button, Sign up or taking it back (owner, 2027-01-01).
 */
export function StateSwitch({ person, data, onSettle, mine = false, fill = false }: { person: NightPerson; data: NightData; onSettle: Settle; mine?: boolean; /** Yours, in the narrow rail: as wide as the card, as on phones. */ fill?: boolean }) {
  const name = useId();
  // No toast: a mis-tap is put right in place (UX, option B).
  const pick = (out: boolean) => void (mine ? mineCall(data.night.id, { out }) : personCall(data.night.id, person, { out })).then((r) => onSettle(r, ""));
  const options = [
    { out: false, label: N.states.in, on: "has-checked:bg-[#15803d] has-checked:text-white" },
    { out: true, label: N.states.out, on: "has-checked:bg-[#9a3412] has-checked:text-white" },
  ];
  return (
    <fieldset className={`flex shrink-0 overflow-hidden rounded-[10px] border border-line-strong ${fill ? "grid w-full grid-cols-2" : ""}`}>
      <legend className="sr-only">{mine ? N.mine.stateLabel : N.stateLabel(nameOf(person))}</legend>
      {options.map((o) => (
        <label
          key={o.label}
          className={`relative flex cursor-pointer items-center justify-center font-semibold ${mine ? "h-11 min-w-14 px-3 text-sm lg:h-9" : "h-9 min-w-11 px-2.5 text-[13px] pointer-coarse:h-11 pointer-coarse:min-w-11 xl:max-[1439px]:min-w-[42px] xl:max-[1439px]:px-1.5"} text-muted not-first:border-l not-first:border-line-strong has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-indigo-300 ${o.on}`}
        >
          <input
            type="radio"
            name={name}
            className="absolute inset-0 m-0 size-full cursor-pointer appearance-none opacity-0"
            checked={person.out === o.out}
            onChange={() => pick(o.out)}
          />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}

/**
 * A person's row: their words, then what you can press. The words never get narrower than the name's longest word,
 * so a name only ever wraps between its words: where one doesn't fit beside the control, the control goes under it.
 */
const NAME_ROW = "flex flex-wrap items-center content-center [&>button]:ml-auto [&>fieldset]:ml-auto";
const NAME_WORDS = "flex flex-[1_1_0] flex-col";

/** One person: role badge, name in class colour with the rank mark, a 12 px line, and the switch for officers. */
export function PersonLine({ person, data, expects, onSettle, q, out }: { person: NightPerson; data: NightData; expects: boolean; onSettle: Settle; q: string; out: boolean }) {
  const off = data.night.kind === "OFF_NIGHT";
  const zone = data.timezone;
  const when = (iso: string) => `${shortDate(iso, zone)}, ${clockOf(iso, zone)} ${zoneName(zone)}`;
  // The Not signed up card's title and the switch already say it on an Optional night.
  const state = out && !off;
  const title = out && !off && !person.outByMe && person.outAt ? N.calledOut(when(person.outAt)) : undefined;
  return (
    <div className={`h-full min-h-11 gap-2 ${NAME_ROW}`}>
      {/* Out: only the badge dims and the row takes Called out's tint, so names and switches keep AA contrast (QA). */}
      <span className={`origin-left scale-[0.82] ${out ? "opacity-50" : ""}`}>
        <RoleBadge role={person.role} off={person.offRole} />
      </span>
      <div className={`-ml-2 ${NAME_WORDS}`}>
        {/* A long name takes a second line rather than being cut. */}
        <span className="min-w-0 text-sm leading-[18px]">
          <RankedName rank={rankOf(person.type, person.lead)} className={`font-semibold ${classText(person.wowClass)}`}>
            <Highlight words={nameOf(person)} q={q} />
          </RankedName>
          {person.me && <span className="ml-1.5 inline-block rounded-full border border-indigo-400/60 px-1.5 text-[11px] leading-4 font-semibold text-indigo-200">{N.you}</span>}
        </span>
        <div className="@container">
          {/* Always one line, so a press never makes a card taller (UX): short of room, "by you" goes first, then the spec is cut. */}
          <span className="block truncate text-xs text-muted" title={title ?? specClass(person)}>
            {state && <span className="text-amber-300">{N.outShort}</span>}
            {state && person.outByMe && <span className="hidden text-amber-300 @min-[200px]:inline">{` · ${N.byYou}`}</span>}
            {specClass(person) && <span>{`${state ? " · " : ""}${specClass(person)}`}</span>}
          </span>
        </div>
      </div>
      {person.left && <span className="text-xs text-muted">{N.left}</span>}
      {!person.placeEnded && data.can.attendance && expects && <PersonControl person={person} data={data} onSettle={onSettle} />}
    </div>
  );
}

/**
 * What an officer changes on a row: one button saying what it does where pressing it moves the person, and the
 * In / Out switch only where they stay put, a Mandatory night's Raiders and Trials (owner, 2027-01-01).
 */
function PersonControl(row: { person: NightPerson; data: NightData; onSettle: Settle }) {
  if (row.data.night.kind === "OFF_NIGHT") return <SignUpButton {...row} />;
  if (row.person.broughtIn) return <MoveButton {...row} to="bench" />;
  return <StateSwitch {...row} />;
}

/** The name filter: "/" focuses it from anywhere on the page. */
export function SearchBox({ q, setQ, shown, of, wide }: { q: string; setQ: (q: string) => void; shown: number; of: number; wide: boolean }) {
  const box = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || target?.closest("input, textarea, select, [contenteditable=true]")) return;
      e.preventDefault();
      box.current?.focus();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  const typing = q.trim().length > 0;
  // The short box (below 1600 px, and beside Group by on a phone) says only "Find someone" (UX).
  const roomy = useMedia("(min-width: 1600px)");
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className={`relative flex h-10 items-center rounded-[10px] border bg-ground ${typing ? "border-indigo-400" : "border-line-strong"} ${wide ? "w-[170px] min-[1600px]:w-[280px] min-[2200px]:w-[320px]" : "w-full"} pointer-coarse:h-[46px]`}>
        <label htmlFor={id} className="sr-only">
          {N.search}
        </label>
        <input
          ref={box}
          id={id}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setQ("");
          }}
          placeholder={roomy ? N.search : N.searchShort}
          autoComplete="off"
          className="h-full min-w-0 grow rounded-[10px] bg-transparent pr-2 pl-3 text-sm outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
        />
        {typing ? (
          <button type="button" aria-label={N.clearSearch} onClick={() => setQ("")} className="mr-0.5 inline-flex size-9 items-center justify-center rounded-md text-zinc-300 hover:bg-zinc-800">
            <span aria-hidden="true">×</span>
          </button>
        ) : (
          <kbd aria-hidden="true" className="mr-2 max-lg:hidden pointer-coarse:hidden rounded border border-line-strong px-1.5 text-xs text-muted">
            {N.searchKey}
          </kbd>
        )}
      </div>
      {typing && (
        <p className="text-[13px] text-muted" role="status">
          {N.matches(shown, of)}
        </p>
      )}
    </div>
  );
}

/** Asks the role sections to show someone's row: unfold their role, scroll to it and ring it for 2 s. */
const SHOW_ROW = "rc-night-show-row";
const rowId = (p: NightPerson) => `night-row-${rowKey(p)}`;

/** One name in Called out: a plain button to their row on a raid night, the row itself on an off-night. */
function OutRow({ person: p, data, expects, onSettle, q, list }: { person: NightPerson; data: NightData; expects: boolean; onSettle: Settle; q: string; list: boolean }) {
  if (data.night.kind === "OFF_NIGHT")
    return (
      <li className={rowBox(list, p.memberId !== null)}>
        <PersonLine person={p} data={data} expects={expects} onSettle={onSettle} q={q} out />
      </li>
    );
  return (
    <li>
      <button
        type="button"
        onClick={() => window.dispatchEvent(new CustomEvent(SHOW_ROW, { detail: rowKey(p) }))}
        className="flex min-h-11 w-full items-center gap-2 rounded-lg bg-[#1c1407] px-2.5 text-left hover:bg-[#2a1d0a]"
      >
        <span className={`min-w-0 flex-1 py-1 text-sm leading-[18px] break-words font-semibold ${classText(p.wowClass)}`}>
          <Highlight words={nameOf(p)} q={q} />
        </span>
        {p.me && <span className="shrink-0 rounded-full border border-indigo-400/60 px-1.5 text-[11px] leading-4 font-semibold text-indigo-200">{N.you}</span>}
        <span className="shrink-0 text-xs text-muted">{p.wowClass ? (N.classes[p.wowClass] ?? p.wowClass) : ""}</span>
      </button>
    </li>
  );
}

/**
 * Who called out (or hasn't signed up): a card, always open. On a raid night it's a plain
 * list (option B): each name goes to their row, which stays in its role (owner, 2026-12-30).
 */
export function CalledOutCard({ people, data, expects, onSettle, q }: { people: NightPerson[]; data: NightData; expects: boolean; onSettle: Settle; q: string }) {
  const ruled = useRuledRows();
  const off = data.night.kind === "OFF_NIGHT";
  // Freelancers come after everyone on the team (owner, 2027-01-01).
  const shown = people.filter((p) => matches(p, q)).sort((a, b) => Number(a.memberId !== null) - Number(b.memberId !== null) || ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || byRoleOrder(a, b));
  let list: ReactNode;
  if (people.length === 0) list = <p className="px-4 pb-3.5 text-sm text-muted">{off ? N.everyoneUp : N.nobodyOut}</p>;
  else if (shown.length === 0) list = <p className="px-4 pb-3.5 text-sm text-muted">{N.noMatch}</p>;
  else
    list = (
      // On a raid night each whole row is the button, so those cards may fill the rail.
      <ul className={off ? `px-4 pb-3 ${ruled ? "flex flex-col" : PEOPLE_CARDS}` : "grid grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] gap-1 px-2 pb-2"}>
        {shown.map((p) => (
          <OutRow key={rowKey(p)} person={p} data={data} expects={expects} onSettle={onSettle} q={q} list={ruled} />
        ))}
      </ul>
    );
  return (
    <section aria-labelledby="out-title" className="flex flex-col rounded-[14px] border border-line bg-surface">
      <h3 id="out-title" className="flex items-baseline justify-between gap-2 px-4 pt-3.5 pb-2 text-base font-bold">
        {off ? N.notSignedUpTitle : N.calledOutTitle}
        <span className={`text-[13px] font-semibold ${off ? "text-muted" : "text-amber-300"}`}>{people.length}</span>
      </h3>
      {list}
    </section>
  );
}


/** Who a button just moved, until the row they move to appears: whichever refresh brings it, this page's or a live update's. */
let arriving: string | undefined;
async function moved(key: string, call: Promise<Sent>) {
  arriving = key;
  const sent = await call;
  if (refusedCode(sent)) arriving = undefined;
  return sent;
}

/** Focus follows a person to their new row's button, unless it has gone elsewhere meanwhile. */
function useFocusOnArrival(key: string) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (arriving !== key) return;
    arriving = undefined;
    if (document.activeElement === document.body) button.current?.focus({ preventScroll: true });
  }, [key]);
  return button;
}

/**
 * A Freelancer moves between the bench and the roles, so one button says where to (owner, 2027-01-01): Bring in
 * from the bench, and Bench back to it. Each undoes the other, and focus follows them to the other one.
 */
function MoveButton({ person: p, data, onSettle, to }: { person: NightPerson; data: NightData; onSettle: Settle; to: "in" | "bench" }) {
  const [busy, setBusy] = useState(false);
  const button = useFocusOnArrival(rowKey(p));
  const move = async () => {
    setBusy(true);
    await onSettle(await moved(rowKey(p), personCall(data.night.id, p, { out: to === "bench" })), (to === "in" ? N.bench.broughtInName : N.bench.benchedName)(nameOf(p)), undefined, true);
    setBusy(false);
  };
  return (
    <button
      ref={button}
      type="button"
      disabled={busy}
      aria-label={(to === "in" ? N.bench.bringInName : N.bench.benchName)(nameOf(p))}
      onClick={() => void move()}
      className="inline-flex h-9 shrink-0 items-center rounded-[10px] border border-[#0284c7] bg-[#0b2233] px-2.5 text-[13px] font-semibold text-sky-50 hover:bg-[#0c4a6e] pointer-coarse:h-11"
    >
      {to === "in" ? N.bench.bringIn : N.bench.title}
    </button>
  );
}

/** Someone else's Sign up or Remove: here, and on a Freelancer's player page. */
export const signUpClass =
  "inline-flex h-9 min-w-[76px] shrink-0 items-center justify-center rounded-[10px] border border-line-strong px-2.5 text-[13px] font-semibold text-zinc-100 hover:bg-zinc-800 pointer-coarse:h-11";

/**
 * An Optional night's row moves between its role and Not signed up, so each list has one button (owner, 2027-01-01):
 * Remove, or Sign up. Each undoes the other, and focus follows them to it. A short message names them, as their new
 * row may be far off screen and the next person's button is now under the finger.
 */
function SignUpButton({ person: p, data, onSettle }: { person: NightPerson; data: NightData; onSettle: Settle }) {
  const [busy, setBusy] = useState(false);
  const button = useFocusOnArrival(rowKey(p));
  const press = async () => {
    setBusy(true);
    await onSettle(await moved(rowKey(p), personCall(data.night.id, p, { signedUp: !p.signedUp })), (p.signedUp ? N.signUpRemoved : N.signUpAdded)(nameOf(p)), undefined, true);
    setBusy(false);
  };
  return (
    <button
      ref={button}
      type="button"
      disabled={busy}
      aria-label={(p.signedUp ? N.removeSignUpName : N.addSignUpName)(nameOf(p))}
      onClick={() => void press()}
      className={signUpClass}
    >
      {p.signedUp ? N.removeSignUp : N.addSignUp}
    </button>
  );
}

/**
 * Your own sign-up, on your card: Sign up, or Cancel sign-up once you have (owner, 2027-01-01). The card says which
 * beside it. On a Mandatory night a Freelancer's card is another one once they sign up, so focus follows to it.
 */
export function MySignUp({ data, signedUp, onSettle, fill }: { data: NightData; signedUp: boolean; onSettle: Settle; fill: boolean }) {
  const busy = useRef(false);
  const button = useFocusOnArrival("mine");
  const press = async () => {
    if (busy.current) return;
    busy.current = true;
    const call = mineCall(data.night.id, { signedUp: !signedUp });
    await onSettle(await (data.night.kind === "OFF_NIGHT" ? call : moved("mine", call)), "");
    busy.current = false;
  };
  return (
    <button ref={button} type="button" className={`${signedUp ? secondaryClass : buttonClass} ${fill ? "w-full" : "max-sm:w-full"}`} onClick={() => void press()}>
      {signedUp ? N.mine.cancelSignUp : N.mine.signUp}
    </button>
  );
}

/** A Freelancer waiting on the bench: who they are, and Bring in for officers (they become an ordinary row in their role). */
function BenchRow({ person: p, data, onSettle, q }: { person: NightPerson; data: NightData; onSettle: Settle; q: string }) {
  return (
    <li className={`min-h-[52px] gap-2 ${NAME_ROW} rounded-[10px] ${BENCH_EDGE} bg-[#0c4a6e]/20 px-2.5 py-1.5`}>
      <span className="origin-left scale-[0.82]">
        <RoleBadge role={p.role} off={p.offRole} />
      </span>
      <span className={`-ml-2 ${NAME_WORDS}`}>
        <span className="min-w-0 text-sm leading-[18px]">
          <RankedName rank={rankOf(p.type, p.lead)} className={`font-semibold ${classText(p.wowClass)}`}>
            <Highlight words={nameOf(p)} q={q} />
          </RankedName>
          {p.me && <span className="ml-1.5 inline-block rounded-full border border-indigo-400/60 px-1.5 text-[11px] leading-4 font-semibold text-indigo-200">{N.you}</span>}
        </span>
        <span className="text-xs break-words text-muted">
          {specClass(p)}
        </span>
      </span>
      {data.can.attendance && !data.night.cancelled && <MoveButton person={p} data={data} onSettle={onSettle} to="in" />}
    </li>
  );
}

/** A Freelancer's dashed edge: on the bench, once they're brought in, and on an Optional night (owner, 2027-01-01). */
const BENCH_EDGE = "border border-dashed border-[#0284c7]";

/**
 * People with a button each: cards never wider than 340 px, so the button stays beside the name however wide the
 * browser is, and more columns as there's room (owner, 2027-01-01).
 */
const PEOPLE_CARDS = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,288px),1fr))] gap-2 *:max-w-[340px]";

/** A phone's one column is narrow enough already, so it has ruled lines instead of cards. */
const useRuledRows = () => !useMedia("(min-width: 440px)");

/** One person's box: a card in columns, a ruled line on phones, and a dashed card at either for a Freelancer. */
function rowBox(list: boolean, freelancer: boolean): string {
  if (!list) return `rounded-[10px] px-2.5 py-1 ${freelancer ? BENCH_EDGE : "border border-line"}`;
  return freelancer ? `-mx-2 my-1 rounded-[10px] px-2 py-1 ${BENCH_EDGE}` : "border-t border-line py-1 first:border-t-0";
}

const foldKey = (teamId: string) => `rc-night-fold:${teamId}`;
function readFolded(teamId: string): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(foldKey(teamId)) ?? "[]");
    return Array.isArray(saved) ? saved.filter((r): r is string => typeof r === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Who goes last (owner, 2027-01-01): on a Mandatory night those out sit at the end of their section, as they were
 * when the page opened (or the grouping changed). A switch, or a live update, changes a row's look and the counts
 * but never its place; someone new takes their place as they are when they first appear.
 */
export function useOutLast(people: NightPerson[], on: boolean, reset: unknown): (p: NightPerson) => boolean {
  const seen = useRef(new Map<string, boolean>());
  const last = useRef(reset);
  if (last.current !== reset) {
    seen.current = new Map();
    last.current = reset;
  }
  for (const p of people) if (!seen.current.has(rowKey(p))) seen.current.set(rowKey(p), on && p.out);
  return (p) => seen.current.get(rowKey(p)) ?? false;
}

const classKey = (p: NightPerson) => p.wowClass ?? "~";
const className_ = (key: string) => (key === "~" ? N.noClass : (N.classGroup[key] ?? key));

/**
 * The roster (layout B, owner and UX, 2027-01-01): by role, Tanks, Healers and Damage side by side; by class, a
 * panel per class with anyone in it, A to Z, in two rows. Those out go last as the page opened (`outLast`). The
 * Bench is the last column while there's anyone on it. Phones stack the panels, each folding from its heading, with
 * a role bar that sticks under the top bar when grouped by role.
 */
export function NightRoster({
  people,
  data,
  expects,
  onSettle,
  q,
  grouping,
  outLast,
  phone,
  bench,
}: {
  people: NightPerson[];
  data: NightData;
  expects: boolean;
  onSettle: Settle;
  q: string;
  grouping: Grouping;
  outLast: (p: NightPerson) => boolean;
  phone: boolean;
  /** A Mandatory night's signed-up Freelancers who aren't brought in yet. */
  bench: NightPerson[] | undefined;
}) {
  const [folded, setFolded] = useState<string[]>(() => (phone ? readFolded(data.teamId) : []));
  const ruled = useRuledRows();
  const [current, setCurrent] = useState<SpecRole>("TANK");
  const off = data.night.kind === "OFF_NIGHT";
  const isIn = (p: NightPerson) => (off ? p.signedUp : !p.out);
  const id = useId();
  const keyOf = (p: NightPerson) => (grouping === "role" ? p.role : classKey(p));
  const setFold = (key: string, closed: boolean) => {
    const next = closed ? [...new Set([...folded, key])] : folded.filter((r) => r !== key);
    setFolded(next);
    try {
      localStorage.setItem(foldKey(data.teamId), JSON.stringify(next));
    } catch {
      // A private window without storage just forgets.
    }
  };
  // Called out's names: unfold the section and ring the row; the effect below scrolls and
  // focuses once React has drawn it. `n` makes a second tap on the same name run again (engineer).
  const [ring, setRing] = useState<{ id: string; n: number } | null>(null);
  const ringTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef({ people, folded, setFold, keyOf });
  latest.current = { people, folded, setFold, keyOf };
  useEffect(() => {
    const show = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      const { people: all, folded: closed, setFold: unfold, keyOf: key } = latest.current;
      const person = all.find((p) => rowKey(p) === id);
      if (!person) return;
      if (closed.includes(key(person))) unfold(key(person), false);
      setRing((r) => ({ id, n: (r?.n ?? 0) + 1 }));
      clearTimeout(ringTimer.current);
      ringTimer.current = setTimeout(() => setRing(null), 2000);
    };
    window.addEventListener(SHOW_ROW, show);
    return () => {
      window.removeEventListener(SHOW_ROW, show);
      clearTimeout(ringTimer.current);
    };
  }, []);
  useEffect(() => {
    if (!ring) return;
    const row = document.getElementById(`night-row-${ring.id}`);
    row?.scrollIntoView({ behavior: "smooth", block: "center" });
    // The checked radio (a selector list would take the first input, In, in document order).
    const target = (row?.querySelector("input:checked") ?? row?.querySelector("input")) as HTMLElement | null | undefined;
    target?.focus({ preventScroll: true });
  }, [ring?.id, ring?.n]);
  const ringed = ring?.id ?? null;
  const roleBar = phone && grouping === "role";
  useEffect(() => {
    if (!roleBar) return;
    const seen = new Map<SpecRole, boolean>();
    const watch = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set((e.target as HTMLElement).dataset.role as SpecRole, e.isIntersecting);
        const first = ROLES.find((r) => seen.get(r));
        if (first) setCurrent(first);
      },
      { rootMargin: "-112px 0px -40% 0px" },
    );
    for (const el of document.querySelectorAll<HTMLElement>("section[data-role]")) watch.observe(el);
    return () => watch.disconnect();
  }, [roleBar, people.length]);

  // Within a section: those out last (as the page opened), then by role where classes are grouped, then the owner's order.
  const order = (a: NightPerson, b: NightPerson) =>
    Number(outLast(a)) - Number(outLast(b)) || (grouping === "class" ? ROLES.indexOf(a.role) - ROLES.indexOf(b.role) : 0) || byRoleOrder(a, b);
  const keys = grouping === "role" ? ROLES.map(String) : [...new Set(people.map(classKey))].sort((a, b) => className_(a).localeCompare(className_(b)));
  const sections: PanelSection<NightPerson>[] = keys.map((key) => {
    const all = people.filter((p) => keyOf(p) === key).sort(order);
    const inCount = all.filter(isIn).length;
    const outCount = all.length - inCount;
    const role = grouping === "role" ? (key as SpecRole) : null;
    const title = role ? N.group[role] : className_(key);
    return {
      key,
      label: off ? N.roleSection(title, inCount) : N.roleSectionOut(title, inCount, outCount),
      heading: (
        <>
          <span className={`text-xs font-bold tracking-[0.05em] uppercase ${role ? ROLE_STYLE[role].words : classText(key === "~" ? null : key)}`}>{title}</span>
          <span className="text-xs text-muted">{off ? N.countIn(inCount) : N.countInOut(inCount, outCount)}</span>
        </>
      ),
      items: all.filter((p) => matches(p, q)),
      size: all.length,
      empty: all.length === 0 ? N.nobody : N.noMatch,
      ...(role ? { dataRole: role } : {}),
    };
  });
  const row = (p: NightPerson) => (
    <li
      key={rowKey(p)}
      id={rowId(p)}
      className={`scroll-mt-28 ${rowBox(ruled, p.memberId !== null)} ${isIn(p) ? "" : "bg-[#1c1407]"} ${ringed === rowKey(p) ? "rounded-[10px] ring-2 ring-indigo-400" : ""}`}
    >
      <PersonLine person={p} data={data} expects={expects} onSettle={onSettle} q={q} out={!isIn(p)} />
    </li>
  );
  const waiting = (bench ?? []).slice().sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || byRoleOrder(a, b));
  const benchShown = waiting.filter((p) => matches(p, q));
  // The bench goes away with its last person (owner, 2027-01-01).
  const side =
    waiting.length === 0
      ? undefined
      : {
          label: N.bench.label(waiting.length),
          node: (
            <>
              <h3 className="flex items-center gap-2 px-3 pt-3 pb-2 text-xs font-bold tracking-[0.05em] text-[#7dd3fc] uppercase">
                <RankGlyph rank="FREELANCER" size={14} />
                {N.bench.title}
                <span className="font-normal text-muted">{waiting.length}</span>
              </h3>
              <div className="px-3 pb-3">
                {benchShown.length === 0 ? (
                  <p className="text-sm text-muted">{N.noMatch}</p>
                ) : (
                  <ul className={PEOPLE_CARDS}>
                    {benchShown.map((p) => (
                      <BenchRow key={rowKey(p)} person={p} data={data} onSettle={onSettle} q={q} />
                    ))}
                  </ul>
                )}
              </div>
            </>
          ),
        };
  return (
    <>
      {roleBar && (
        <nav aria-label={N.roleBar} className="sticky top-14 z-10 -mx-1 bg-ground px-1 py-2">
          <div className="grid grid-cols-3 overflow-hidden rounded-[10px] border border-line-strong">
            {ROLES.map((r) => (
              <button
                key={r}
                type="button"
                aria-current={current === r ? "true" : undefined}
                onClick={() => {
                  setFold(r, false);
                  requestAnimationFrame(() => document.querySelector(`section[data-role="${r}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
                }}
                className={`flex h-11 items-center justify-center gap-1.5 text-[13px] font-semibold not-first:border-l not-first:border-line-strong ${current === r ? `bg-zinc-800 ${ROLE_STYLE[r].words}` : "text-muted"}`}
              >
                {N.group[r]}
              </button>
            ))}
          </div>
        </nav>
      )}
      <RosterPanels
        sections={sections}
        shape={grouping === "role" ? "row" : "rows"}
        item={row}
        stackedList={ruled ? "flex flex-col" : PEOPLE_CARDS}
        side={side}
        fold={phone ? { closed: folded, toggle: (key) => setFold(key, !folded.includes(key)), ids: id } : undefined}
      />
    </>
  );
}

/**
 * An Optional night (owner, 2027-01-01; the build spec's Optional part): Signed up, then Not signed up, each a box
 * with the roles (or classes) inside. By Role both boxes share one layout, worked out from everyone in both, so the
 * roles line up and a sign-up never changes the widths. By Class, Signed up is one list in class order and Not
 * signed up has its classes in two rows. Freelancers come last in their group. On a phone (`only`) one box shows,
 * picked by the tabs above it.
 */
export function OptionalRoster({
  signedUp,
  notUp,
  data,
  expects,
  onSettle,
  q,
  grouping,
  only,
}: {
  signedUp: NightPerson[];
  notUp: NightPerson[];
  data: NightData;
  expects: boolean;
  onSettle: Settle;
  q: string;
  grouping: Grouping;
  only?: "up" | "not" | undefined;
}) {
  const ruled = useRuledRows();
  const keyOf = (p: NightPerson) => (grouping === "role" ? p.role : classKey(p));
  const order = (a: NightPerson, b: NightPerson) =>
    Number(a.memberId !== null) - Number(b.memberId !== null) || (grouping === "class" ? ROLES.indexOf(a.role) - ROLES.indexOf(b.role) : 0) || byRoleOrder(a, b);
  const byClass = (a: NightPerson, b: NightPerson) => className_(classKey(a)).localeCompare(className_(classKey(b))) || order(a, b);
  const everyone = [...signedUp, ...notUp];
  const heading = (key: string, n: number) => {
    const role = grouping === "role" ? (key as SpecRole) : null;
    return (
      <>
        <span className={`text-xs font-bold tracking-[0.05em] uppercase ${role ? ROLE_STYLE[role].words : classText(key === "~" ? null : key)}`}>{role ? N.group[role] : className_(key)}</span>
        <span className="text-xs text-muted">{n}</span>
      </>
    );
  };
  const groups = (list: NightPerson[], shared: boolean): PanelSection<NightPerson>[] => {
    const keys = grouping === "role" ? ROLES.map(String) : [...new Set(list.map(classKey))].sort((a, b) => className_(a).localeCompare(className_(b)));
    return keys.map((key) => {
      const all = list.filter((p) => keyOf(p) === key).sort(order);
      const title = grouping === "role" ? N.group[key as SpecRole] : className_(key);
      return {
        key,
        label: N.roleSection(title, all.length),
        heading: heading(key, all.length),
        items: all.filter((p) => matches(p, q)),
        size: all.length,
        ...(shared ? { columnsBy: everyone.filter((p) => keyOf(p) === key).length } : {}),
        empty: null,
        ...(grouping === "role" ? { dataRole: key } : {}),
      };
    });
  };
  const row = (p: NightPerson) => (
    <li key={rowKey(p)} id={rowId(p)} className={rowBox(ruled, p.memberId !== null)}>
      <PersonLine person={p} data={data} expects={expects} onSettle={onSettle} q={q} out={!p.signedUp} />
    </li>
  );
  const panels = (list: NightPerson[], up: boolean) => {
    if (!list.some((p) => matches(p, q))) {
      return <p className="px-1 pb-1 text-sm text-muted">{N.noMatch}</p>;
    }
    // By Class, Signed up is one list in class order, with no headings.
    const flat = grouping === "class" && up;
    const sections: PanelSection<NightPerson>[] = flat
      ? [{ key: "up", label: N.signedUpTitle, heading: null, items: list.filter((p) => matches(p, q)).sort(byClass), size: list.length, empty: null }]
      : groups(list, grouping === "role");
    return <RosterPanels bare headClass="px-3 pt-2 pb-2" sections={sections} shape={grouping === "role" ? "row" : "rows"} item={row} stackedList={ruled ? "flex flex-col" : PEOPLE_CARDS} />;
  };
  const upBox = (
    <section aria-labelledby="up-title" className="flex flex-col rounded-[14px] border border-line-strong bg-surface px-1.5 pt-3 pb-1.5">
      {/* No count: the line above has it. */}
      <h3 id="up-title" className={`px-1.5 text-base font-bold ${only ? "sr-only" : ""}`}>
        {N.signedUpTitle}
      </h3>
      {signedUp.length === 0 ? <p className="px-1.5 pt-1 pb-1.5 text-sm text-muted">{N.nobodyUpYet}</p> : panels(signedUp, true)}
    </section>
  );
  const notBox = (
    <section aria-labelledby="out-title" className="flex flex-col rounded-[14px] border border-line bg-surface px-1.5 pt-3 pb-1.5">
      <h3 id="out-title" className={`px-1.5 text-base font-bold ${only ? "sr-only" : ""}`}>
        {N.notSignedUpTitle} <span className="text-[13px] font-normal text-muted">{notUp.length}</span>
      </h3>
      {notUp.length === 0 ? <p className="px-1.5 pt-1 pb-1.5 text-sm text-muted">{N.everyoneUp}</p> : panels(notUp, false)}
    </section>
  );
  if (only) return only === "up" ? upBox : notBox;
  return (
    <>
      {upBox}
      {/* Everyone signed up: the box goes. */}
      {notUp.length > 0 && notBox}
    </>
  );
}

/**
 * A raid night's Called out, always one line, so nothing below moves when someone is switched (layout B): first
 * names as chips in their class colour, each going to their row, as many as fit, then "+N more", which opens them
 * all. With nobody out it reads "Called out 0".
 */
/** `onShow` runs before a name shows its row, so a search that hides the person can clear first (QA). */
export function CalledOutLine({ people, onShow }: { people: NightPerson[]; onShow: (p: NightPerson) => void }) {
  const [box, width] = useWidth<HTMLDivElement>();
  const measure = useRef<HTMLUListElement>(null);
  const [fit, setFit] = useState(people.length);
  const [open, setOpen] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const moreWidth = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const shown = people.slice().sort((a, b) => Number(a.memberId !== null) - Number(b.memberId !== null) || ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || byRoleOrder(a, b));
  const names = shown.map((p) => rowKey(p)).join();
  useLayoutEffect(() => {
    const chips = [...(measure.current?.children ?? [])] as HTMLElement[];
    // Room for "+NN more" unless every name fits (its real width, measured beside the names).
    const MORE = (moreWidth.current?.offsetWidth ?? 76) + 6;
    let used = 0;
    let n = 0;
    for (let i = 0; i < chips.length; i++) {
      const w = chips[i]!.offsetWidth + 6;
      const rest = i === chips.length - 1 ? 0 : MORE;
      if (used + w + rest > width) break;
      used += w;
      n++;
    }
    setFit(n);
  }, [width, names]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!panel.current?.contains(e.target as Node) && !more.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      more.current?.focus();
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  useEffect(() => {
    if (shown.length <= fit) setOpen(false);
  }, [shown.length, fit]);
  const first = (p: NightPerson) => nameOf(p).split(" ")[0] ?? nameOf(p);
  const chip = (p: NightPerson, close: boolean) => (
    <li key={rowKey(p)}>
      <button
        type="button"
        aria-label={N.showRow(nameOf(p))}
        onClick={() => {
          if (close) setOpen(false);
          onShow(p);
          window.dispatchEvent(new CustomEvent(SHOW_ROW, { detail: rowKey(p) }));
        }}
        className={`inline-flex h-8 items-center rounded-md bg-[#1c1407] px-2 text-[13px] font-semibold whitespace-nowrap hover:bg-[#2a1d0a] pointer-coarse:h-11 ${classText(p.wowClass)}`}
      >
        {first(p)}
      </button>
    </li>
  );
  const hidden = shown.length - fit;
  return (
    <section aria-labelledby="out-title" className="relative flex min-h-8 min-w-0 flex-1 items-center gap-2.5 pointer-coarse:min-h-11">
      <h3 id="out-title" className="shrink-0 text-sm font-bold whitespace-nowrap">
        {N.calledOutTitle} <span className="text-amber-300">{people.length}</span>
      </h3>
      <div ref={box} className="relative flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
        <ul ref={measure} aria-hidden="true" className="pointer-events-none invisible absolute top-0 left-0 flex gap-1.5">
          {shown.map((p) => (
            <li key={rowKey(p)} className="inline-flex h-8 items-center rounded-md px-2 text-[13px] font-semibold whitespace-nowrap">
              {first(p)}
            </li>
          ))}
        </ul>
        <span ref={moreWidth} aria-hidden="true" className="pointer-events-none invisible absolute top-0 left-0 px-2 text-[13px] font-semibold whitespace-nowrap">
          {N.moreOut(people.length)}
        </span>
        <ul className="flex min-w-0 gap-1.5">{shown.slice(0, fit).map((p) => chip(p, false))}</ul>
        {hidden > 0 && (
          <button
            ref={more}
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className="inline-flex h-8 shrink-0 items-center rounded-md px-2 text-[13px] font-semibold whitespace-nowrap text-amber-200 hover:bg-[#2a1d0a] pointer-coarse:h-11"
          >
            {fit === 0 ? N.showOut(hidden) : N.moreOut(hidden)}
          </button>
        )}
      </div>
      {open && (
        <div ref={panel} role="group" aria-label={N.allOut} className="absolute top-full left-0 z-20 mt-1.5 w-[min(640px,calc(100vw-2rem))] rounded-[12px] border border-line-strong bg-surface p-2.5 shadow-xl">
          <ul className="flex flex-wrap gap-1.5">{shown.map((p) => chip(p, true))}</ul>
        </div>
      )}
    </section>
  );
}

/** "+ Add a raid": a menu of the raids, added to this night (core joins the night at its time). */
const canAddRaid = (data: NightData) => data.can.manage && !data.night.started && !data.night.cancelled;
function AddRaid({ data, settle, chip }: { data: NightData; settle: Settle; chip: boolean }) {
  const n = data.night;
  if (!canAddRaid(data)) return null;
  const date = localDate(n.startsAt, data.timezone);
  const { hour, minute } = localTime(n.startsAt, data.timezone);
  const items: MenuItem[] = data.instances.map((i) => ({
    label: N.addRaidItem(i.name, i.size),
    onPick: () => void addRaidCall(data.teamId, { kind: n.kind, date, hour, minute, lengthMinutes: n.lengthMinutes, instance: i.code }).then((r) => settle(r, N.raidAdded)),
  }));
  return (
    <Menu
      label={N.addRaidMenu}
      items={items}
      trigger={N.addRaid}
      triggerClass={
        chip
          ? "inline-flex h-11 items-center rounded-[10px] border border-dashed border-indigo-400/60 px-3 text-sm font-semibold text-indigo-300 hover:bg-indigo-950"
          : "inline-flex min-h-11 w-full items-center px-3 text-sm font-semibold text-indigo-300 hover:bg-indigo-950"
      }
    />
  );
}

/** Wide screens: slim chips that wrap, then "+ Add a raid" (layout B: no heading, the chips say it). */
export function RaidStrip({ data, settle, controls }: { data: NightData; settle: Settle; controls: RaidControls }) {
  const raids = data.night.raids;
  return (
    <section aria-label={N.raidsLabel} className="flex min-w-0 flex-col gap-2">
      {raids.length === 0 && <p className="text-muted">{N.noRaids}</p>}
      <ul className="flex flex-wrap gap-2">
        {raids.map((raid) => (
          <li key={raid.id} aria-label={raidLabel(raid)} className="flex h-11 items-center gap-2 rounded-[10px] border border-line bg-surface px-1.5">
            <span className={`inline-flex size-[30px] shrink-0 items-center justify-center rounded-[7px] text-xs font-bold ${sizeTile(raid.size, raid.cancelled)}`} aria-hidden="true">
              {raid.size}
            </span>
            <span className={`text-sm font-semibold whitespace-nowrap ${raid.cancelled ? "text-muted line-through" : ""}`}>
              {raidTitle(raid)}
              <span className="sr-only"> ({raid.size})</span>
            </span>
            {raid.before !== null && raid.bosses !== null && <span className="text-[13px] whitespace-nowrap text-muted">{S.result.bosses(raid.before, raid.bosses)}</span>}
            {raid.closed && <Tag tone="muted">{S.result.closed}</Tag>}
            <Menu small label={N.raidMenu(raidLabel(raid))} items={controls.more(raid, true)} />
          </li>
        ))}
        <li>
          <AddRaid data={data} settle={settle} chip />
        </li>
      </ul>
    </section>
  );
}

/** Phones (layout B): the raids folded into one line, "3 raids  Onyxia's Lair · Hyjal Summit 1", which opens the Raids card. */
export function RaidsFolded({ data, settle, controls }: { data: NightData; settle: Settle; controls: RaidControls }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const raids = data.night.raids;
  if (raids.length === 0 && !canAddRaid(data)) return <RaidList data={data} settle={settle} controls={controls} />;
  return (
    <section aria-label={N.raidsLabel} className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-12 items-center gap-2.5 rounded-[14px] border border-line bg-surface px-4 text-left"
      >
        <span className="shrink-0 text-sm font-bold">{N.raidsFolded(raids.length)}</span>
        <span className="min-w-0 flex-1 truncate text-sm text-muted">{raids.map((r) => raidTitle(r)).join(" · ")}</span>
        <span aria-hidden="true" className={`text-muted transition-transform ${open ? "rotate-180" : ""}`}>
          ▾
        </span>
      </button>
      <div id={id} hidden={!open}>
        {open && <RaidList data={data} settle={settle} controls={controls} inside />}
      </div>
    </section>
  );
}

/** Phones and the slim layout: a Raids card of 44 px rows, folded after 3 when there are 5 or more. */
export function RaidList({ data, settle, controls, inside = false }: { data: NightData; settle: Settle; controls: RaidControls; /** Inside the folded line's region, so not a region of its own. */ inside?: boolean }) {
  const raids = data.night.raids;
  const [all, setAll] = useState(false);
  const folds = raids.length >= 5;
  const shown = folds && !all ? raids.slice(0, 3) : raids;
  return (
    <section aria-label={inside ? undefined : N.raidsLabel} className={`flex flex-col rounded-[14px] border border-line bg-surface ${!folds && !canAddRaid(data) ? "pb-2" : ""}`}>
      <h3 className="px-4 pt-3 pb-1 text-xs font-bold tracking-[0.05em] text-muted uppercase">{N.raidCount(raids.length)}</h3>
      {raids.length === 0 && <p className="px-4 pb-3 text-muted">{N.noRaids}</p>}
      <ul className="flex flex-col">
        {shown.map((raid) => (
          <li key={raid.id} aria-label={raidLabel(raid)} className="flex min-h-11 items-center gap-3 border-t border-line px-4 py-1 first:border-t-0">
            <RaidTile raid={raid} quiet={raid.cancelled} />
            <span className={`min-w-0 flex-1 truncate text-sm font-semibold ${raid.cancelled ? "text-muted line-through" : ""}`}>
              {raidTitle(raid)}
              <span className="sr-only"> ({raid.size})</span>
              {raid.before !== null && raid.bosses !== null && <span className="ml-2 font-normal text-muted">{S.result.bosses(raid.before, raid.bosses)}</span>}
            </span>
            {raid.closed && <Tag tone="muted">{S.result.closed}</Tag>}
            <Menu label={N.raidMenu(raidLabel(raid))} items={controls.more(raid, true)} />
          </li>
        ))}
      </ul>
      {folds && (
        <button type="button" aria-expanded={all} onClick={() => setAll((a) => !a)} className="min-h-11 border-t border-line px-4 text-left text-sm font-semibold text-indigo-300">
          {all ? N.showFewerRaids : N.showAllRaids(raids.length)}
        </button>
      )}
      {(!folds || all) && canAddRaid(data) && (
        <div className="border-t border-line px-1">
          <AddRaid data={data} settle={settle} chip={false} />
        </div>
      )}
    </section>
  );
}

/**
 * Bosses down as picked, saved one at a time per raid: picks made while one
 * saves wait, and only the latest is sent (arrow keys go through every number).
 * The pick shows until the page has its answer.
 */
function useResultPicks(nightId: string, settle: Settle) {
  const [picked, setPicked] = useState<ReadonlyMap<string, number | null>>(new Map());
  const wanted = useRef(new Map<string, number | null>());
  const saving = useRef(new Set<string>());
  const pick = async (raidId: string, down: number | null) => {
    wanted.current.set(raidId, down);
    setPicked((p) => new Map(p).set(raidId, down));
    if (saving.current.has(raidId)) return;
    saving.current.add(raidId);
    while (wanted.current.has(raidId)) {
      const next = wanted.current.get(raidId)!;
      wanted.current.delete(raidId);
      const sent = await resultCall(raidId, nightId, next);
      if (!wanted.current.has(raidId)) await settle(sent, S.done.saved);
    }
    saving.current.delete(raidId);
    setPicked((p) => new Map([...p].filter(([id]) => id !== raidId)));
  };
  return { picked, pick: (raidId: string, down: number | null) => void pick(raidId, down) };
}

/**
 * Once the night has started: how each raid went. Officers pick the bosses
 * down, and each pick saves; everyone on the team sees the result. `at` is
 * the raid pressed on the Schedule page: shown, ringed for 2 s and its
 * dropdown focused, then `onAt`.
 */
export function Results({ data, settle, controls, at, openWho = false, onAt }: { data: NightData; settle: Settle; controls: RaidControls; at: string | undefined; openWho?: boolean; onAt: () => void }) {
  const n = data.night;
  const zone = data.timezone;
  const R = S.result;
  const manage = data.can.manage;
  const { picked, pick: save } = useResultPicks(n.id, settle);
  const list = useRef<HTMLUListElement>(null);
  const [ringed, setRinged] = useState<string>();
  const [whoOf, setWhoOf] = useState<PageRaid>();
  useEffect(() => {
    if (!at) return;
    const row = list.current?.querySelector<HTMLElement>(`[data-raid="${at}"]`);
    row?.scrollIntoView({ block: "center" });
    row?.querySelector("select")?.focus({ preventScroll: true });
    if (row) setRinged(at);
    // From the lineup sheet's saved line: straight into its Who was in.
    const raid = openWho && manage ? n.raids.find((r) => r.id === at) : undefined;
    if (raid && raid.down !== null) setWhoOf(raid);
    onAt();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at]);
  useEffect(() => {
    if (!ringed) return;
    const timer = setTimeout(() => setRinged(undefined), 2000);
    return () => clearTimeout(timer);
  }, [ringed]);
  // Once it has started the bosses are beside it, in the count or the dropdown's "/ 13 bosses".
  const sub = (raid: PageRaid) => {
    if (raid.cancelled || (raid.here && (raid.movedFrom || raid.before !== null))) return <RaidSub raid={raid} zone={zone} />;
    return R.size(raid.size, raid.result === null ? raid.bosses : null);
  };
  return (
    <section aria-labelledby="results-title" className="flex flex-col gap-3 rounded-[14px] border border-accent-line bg-[#131230] p-3.5 sm:p-4">
      <h3 id="results-title" className="text-lg font-bold">
        {R.heading}
      </h3>
      <ul ref={list} className="flex flex-col gap-2">
        {n.raids.map((raid) => {
          const pick = manage && raid.result !== null && raid.bosses !== null;
          const floor = raid.before ?? 0;
          return (
            <li
              key={raid.id}
              data-raid={raid.id}
              aria-label={raidLabel(raid)}
              className={`${ringed === raid.id ? "ring-2 ring-indigo-400" : ""} grid grid-cols-[1fr_auto] items-center gap-x-3.5 gap-y-2.5 rounded-xl border bg-surface px-3 py-2.5 sm:grid-cols-[230px_auto_1fr] ${pick && raid.result === "NOT_FILLED_IN" ? "border-amber-700" : "border-line"}`}
            >
              <div className="flex min-w-0 items-center gap-3">
                <RaidTile raid={raid} quiet={raid.cancelled} />
                <span className="flex min-w-0 flex-col">
                  <RaidName raid={raid} className={raid.cancelled ? "text-muted line-through" : ""} />
                  <span className="text-[13px] text-muted">{sub(raid)}</span>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 max-sm:order-1 max-sm:col-span-2">
                {pick && (
                  <span className="flex items-center gap-2 text-sm whitespace-nowrap text-zinc-300">
                    <select
                      aria-label={R.pick(raidLabel(raid))}
                      className="min-h-11 rounded-[9px] border border-line-strong bg-ground px-2.5 text-sm text-zinc-100"
                      value={(picked.has(raid.id) ? picked.get(raid.id) : raid.down) ?? ""}
                      onChange={(e) => save(raid.id, e.target.value === "" ? null : Number(e.target.value))}
                    >
                      <option value="">{R.blank}</option>
                      {Array.from({ length: raid.bosses! - floor + 1 }, (_, i) => floor + i).map((down) => (
                        <option key={down} value={down}>
                          {down}
                        </option>
                      ))}
                    </select>
                    {R.ofBosses(raid.bosses!)}
                  </span>
                )}
                {!pick && raid.result !== null && <BossCount down={raid.down} of={raid.bosses} className="text-sm" />}
                <ResultTag raid={raid} zone={zone} />
                {raid.closed && !raid.cancelled && raid.result !== "CLEARED" && <span className="text-[13px] text-muted">{R.closed}</span>}
                {/* A night that killed a boss saves who was in; officers check the list (who's already saved). */}
                {manage && raid.down !== null && (raid.before ?? 0) < raid.down && (
                  <button type="button" aria-label={S.who.buttonLabel(raidLabel(raid))} onClick={() => setWhoOf(raid)} className="min-h-11 text-sm font-medium text-indigo-300 hover:text-indigo-200 pointer-coarse:px-1">
                    {S.who.button}
                  </button>
                )}
              </div>
              <RaidButtons raid={raid} controls={controls} />
            </li>
          );
        })}
      </ul>
      {whoOf && <WhoWasInDialog raidId={whoOf.id} raidNightId={n.id} raidName={raidLabel(whoOf)} onClose={() => setWhoOf(undefined)} onSaved={(words) => void settle({ status: "ok", data: null }, words)} />}
    </section>
  );
}
