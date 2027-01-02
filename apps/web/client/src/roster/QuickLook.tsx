import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { secondaryClass } from "../App.js";
import { BottomStrip, type StripLevel } from "../components/BottomStrip.js";
import type { AttendanceData } from "../components/attendance.js";
import { classText } from "../components/classColors.js";
import { RankedName, rankOf } from "../components/RankBadge.js";
import { PAGES } from "../pages.js";
import { fetchApiOrMissing, sendApi } from "../session.js";
import { text } from "../text.js";
import { MyNightRow, nightStateOf } from "../schedule/MyNights.js";
import { dayOf, shortDate, type PageNight } from "../schedule/api.js";
import { sizeTile } from "../schedule/parts.js";
import { playerPath, type PlayerRef, type PlayerSpec, type SignUpsData } from "./api.js";

// The Roster's quick look (UX's drawer build spec, the owner 2027-01-02). A
// strip along the foot of the Roster: Quick look, ‹ the picked person ›, Open
// page →, the level buttons and ✕. Pressing a card opens it halfway with four
// summary cards (who, attendance, saved this lockout, and the officer note or,
// for raiders, coming nights); More ⤒ shows everything. Esc goes down a level,
// then lets go of the pick; ‹ › and ← → step through the roster as shown.
// Attendance is the guild's to see; notes, review dates and place history are
// officers' only, and the server leaves them out for everyone else.

const Q = text.quickLook;
const P = text.player;

export type SavedWith = { memberId: string; placeIds: string[]; firstName: string; lastName: string; class: string };
export type QuickSave = { raidId: string; name: string; instance: string; size: number; down: number | null; bosses: number | null; at: string | null; with: SavedWith[] };
export type QuickData = {
  teamMemberId: string | null;
  memberId: string | null;
  type: "RAIDER" | "TRIAL" | "FREE_LANCER";
  lead: "GUILD_LEADER" | "OFFICER" | null;
  since: string;
  reviewBy: string | null;
  team: { id: string; name: string } | null;
  guild: { id: string; name: string; timezone: string; resetWeekday: number };
  me: boolean;
  character: { id: string; firstName: string; lastName: string; class: string; main: PlayerSpec | null; off: PlayerSpec | null } | null;
  alts: { id: string; firstName: string; lastName: string; class: string }[];
  note: { text: string; updatedAt: string } | null;
  nights: PageNight[];
  attendance?: AttendanceData;
  signUps?: SignUpsData;
  saves: QuickSave[];
  history?: { team: string; type: "RAIDER" | "TRIAL" | "FREE_LANCER"; addedAt: string; endedAt: string | null; endReason: string | null }[];
  can: { manage: boolean; note: boolean };
};
type QuickAnswer = Awaited<ReturnType<typeof fetchApiOrMissing<QuickData>>>;
export function getQuick(ref: PlayerRef): Promise<QuickAnswer> {
  return fetchApiOrMissing(`${playerPath(ref)}/quick`);
}

/** One person the strip can step to, in the order the Roster shows them. */
export type QuickPerson = { key: string; ref: PlayerRef; memberId: string | null; name: string; section: string };

/** Keys the page keeps for itself: typing, pickers, menus and dialogs. */
const keyBelongsElsewhere = (e: KeyboardEvent) => {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return true;
  const el = e.target instanceof Element ? e.target : null;
  if (el?.closest("input, textarea, select, [contenteditable=true], [role=tablist], [role=radiogroup], [role=dialog], [role=menu]")) return true;
  return !!document.querySelector("dialog[open], [role=dialog]");
};

const stripButton = "inline-flex min-h-11 shrink-0 items-center justify-center rounded-[9px] px-2.5 text-sm font-semibold text-indigo-300 hover:bg-zinc-800";
const stepButton = "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[9px] border border-line-strong text-zinc-200 hover:bg-zinc-800";
const card = "flex min-w-0 flex-col gap-2 rounded-[12px] border border-line bg-ground p-3";
const cardHead = "text-[11px] font-bold tracking-[0.05em] text-muted uppercase";

/** Focus on the first element a selector finds, if any. */
export function focusOn(selector: string): void {
  (document.querySelector(selector) as HTMLElement | null)?.focus();
}

/** The level buttons, by what they do, so focus can go to the one that takes a press's place (UX). */
type StripButton = "show" | "more" | "less" | "hide";

export function QuickLook({
  guildId,
  people,
  picked,
  level,
  onPick,
  onLevel,
  phone,
}: {
  guildId: string;
  people: QuickPerson[];
  picked: string | null;
  level: StripLevel;
  onPick: (key: string | null) => void;
  onLevel: (level: StripLevel) => void;
  phone: boolean;
}) {
  const at = people.findIndex((p) => p.key === picked);
  const person = at < 0 ? null : people[at]!;
  // Each person's unsaved note, until Save or Cancel (UX and Security): kept across ‹ ›, Less and Hide.
  const [drafts] = useState<Map<string, string>>(() => new Map());
  const [focusNext, setFocusNext] = useState<StripButton | null>(null);
  useEffect(() => {
    if (!focusNext) return;
    focusOn(`[data-strip-button="${focusNext}"]`);
    setFocusNext(null);
  }, [focusNext, level]);
  const go = (to: StripLevel, focus: StripButton | null) => {
    onLevel(to);
    if (focus) setFocusNext(focus);
  };
  /** ✕, and the last Esc: focus goes back to the card that was picked. */
  const letGo = () => {
    const key = picked;
    onPick(null);
    onLevel("closed");
    requestAnimationFrame(() => focusOn(`[data-quick="${key}"] > button`));
  };
  const step = (by: 1 | -1) => {
    if (people.length === 0) return;
    const next = people[at < 0 ? (by === 1 ? 0 : people.length - 1) : (at + by + people.length) % people.length]!;
    onPick(next.key);
    if (level === "closed") onLevel("half");
  };
  // ← → step; Esc goes down a level, then lets go of the pick.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (keyBelongsElsewhere(e)) return;
      if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && person) {
        e.preventDefault();
        // A held key steps once, not 20 times a second (Engineering).
        if (e.repeat) return;
        step(e.key === "ArrowRight" ? 1 : -1);
      } else if (e.key === "Escape" && (person || level !== "closed")) {
        e.preventDefault();
        const inStrip = !!document.activeElement?.closest("[data-quick-strip]");
        if (level === "full") go("half", inStrip ? "more" : null);
        else if (level === "half") go("closed", inStrip ? "show" : null);
        else letGo();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  // Held ← → steps fast: fetch only once a pick has stayed 150 ms, so stepping never spends the API's limit (Engineering).
  const [settled, setSettled] = useState(person?.key ?? null);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(person?.key ?? null), 150);
    return () => clearTimeout(timer);
  }, [person?.key]);
  // Under the guild's key, so a change in the guild refetches it (live updates).
  const quick = useQuery({
    queryKey: ["guild", guildId, "quick", person?.key ?? ""],
    queryFn: () => getQuick(person!.ref),
    enabled: !!person && settled === person.key,
    staleTime: 10_000,
  });
  const data = quick.data?.status === "ok" ? quick.data.data : undefined;
  const levelButton = (name: StripButton, to: StripLevel, words: string, icon: string, label: string, focus: StripButton) => (
    <button key={name} type="button" data-strip-button={name} aria-label={label} onClick={() => go(to, focus)} className={stripButton}>
      {phone ? icon : words}
    </button>
  );
  const levelButtons: ReactNode[] = [];
  if (person && level === "closed") levelButtons.push(levelButton("show", "half", Q.show, "▴", Q.showLabel, "more"));
  if (person && level === "half") levelButtons.push(levelButton("more", "full", Q.more, "⤒", Q.moreLabel, "less"), levelButton("hide", "closed", Q.hide, "▾", Q.hideLabel, "show"));
  if (person && level === "full") {
    levelButtons.push(levelButton("less", "half", Q.less, "▾", Q.lessLabel, "more"));
    // On a phone ▾ and ✕ are enough (UX); on a computer Hide has no arrow beside Less ▾.
    if (!phone) levelButtons.push(levelButton("hide", "closed", Q.hidePlain, "", Q.hideLabel, "show"));
  }
  let open: ReactNode = null;
  if (person && data?.me)
    open = (
      <Link to={PAGES.me} className={stripButton}>
        {Q.myCharacter}
      </Link>
    );
  else if (person && data?.can.manage)
    open = (
      <Link to={PAGES.player} search={person.ref} className={stripButton}>
        {Q.openPage}
      </Link>
    );
  const head = (
    <div data-quick-strip className={`flex min-h-14 items-center gap-2 ${phone ? "px-2" : "px-4"}`}>
      {!phone && <h2 className="w-28 shrink-0 text-sm font-bold">{Q.title}</h2>}
      <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
        <button type="button" aria-label={Q.prev} onClick={() => step(-1)} className={stepButton}>
          <span aria-hidden="true">‹</span>
        </button>
        <div className="flex min-w-0 flex-col items-center text-center" aria-live="polite">
          {person ? <PickedName person={person} data={data} at={at} of={people.length} /> : <span className="text-sm text-muted">{Q.pick}</span>}
        </div>
        <button type="button" aria-label={Q.next} onClick={() => step(1)} className={stepButton}>
          <span aria-hidden="true">›</span>
        </button>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {!phone && open}
        {levelButtons}
        {person && (
          <button type="button" aria-label={Q.close} onClick={letGo} className={stripButton}>
            <span aria-hidden="true">✕</span>
          </button>
        )}
      </div>
    </div>
  );
  const shown = new Set(people.map((p) => p.key));
  let body: ReactNode = null;
  if (person && quick.isPending) body = <p className="px-4 pb-4 text-sm text-muted">{Q.loading}</p>;
  else if (person && quick.data?.status === "notFound") body = <p className="px-4 pb-4 text-sm text-muted">{Q.gone}</p>;
  else if (person && !data && quick.data) body = <p className="px-4 pb-4 text-sm text-amber-200">{Q.failed}</p>;
  else if (person && data)
    body = (
      <div data-quick-strip>
        <Body
          key={person.key}
          personKey={person.key}
          data={data}
          level={level}
          phone={phone}
          onEverything={() => go("full", "less")}
          open={phone ? open : null}
          drafts={drafts}
          shown={shown}
          onPerson={(w) => {
            const other = people.find((p) => p.key === w.memberId || w.placeIds.includes(p.key));
            if (other) onPick(other.key);
            // The body is drawn again for them, so focus goes to the strip's Less (QA).
            setFocusNext("less");
          }}
        />
      </div>
    );
  return (
    <BottomStrip label={Q.region} level={level} phone={phone} head={head}>
      {body}
    </BottomStrip>
  );
}

function PickedName({ person, data, at, of }: { person: QuickPerson; data: QuickData | undefined; at: number; of: number }) {
  return (
    <>
      <span className="max-w-full truncate text-sm">
        <RankedName rank={rankOf(data?.type ?? "RAIDER", data?.lead)} className={`font-semibold ${classText(data?.character?.class)}`}>
          {person.name}
        </RankedName>
      </span>
      <span className="text-xs text-muted">{Q.where(at + 1, of, person.section)}</span>
    </>
  );
}

type BodyProps = {
  personKey: string;
  data: QuickData;
  level: StripLevel;
  phone: boolean;
  onEverything: () => void;
  open: ReactNode;
  drafts: Map<string, string>;
  shown: Set<string>;
  onPerson: (w: SavedWith) => void;
};

function Body({ personKey, data, level, phone, onEverything, open, drafts, shown, onPerson }: BodyProps) {
  if (level === "full")
    return (
      <div className={`grid items-start gap-3 px-4 pb-4 ${phone ? "grid-cols-1" : `grid-cols-2 ${data.history ? "xl:grid-cols-4" : "xl:grid-cols-3"}`}`}>
        <Who data={data} full open={open} />
        <Attendance data={data} full />
        <Saves data={data} full shown={shown} onPerson={onPerson} />
        {data.can.note && <Note key={data.teamMemberId ?? data.memberId} personKey={personKey} data={data} drafts={drafts} />}
        {/* From xl an officer's Coming nights take three columns, tiled, beside Place history: no empty half (UX). */}
        <Nights data={data} wide={!phone} />
        {data.history && <History data={data} />}
      </div>
    );
  return (
    <div className="flex flex-col gap-2 px-4 pb-3">
      <div className={`grid gap-3 ${phone ? "grid-cols-2" : "grid-cols-4"}`}>
        <Who data={data} />
        <Attendance data={data} />
        <Saves data={data} shown={shown} onPerson={onPerson} />
        {data.can.note ? <NoteSummary data={data} draft={drafts.has(personKey) && drafts.get(personKey) !== (data.note?.text ?? "")} /> : <NightsSummary data={data} />}
      </div>
      <div className="flex items-center justify-between gap-2">
        <button type="button" data-strip-button="everything" onClick={onEverything} className={stripButton}>
          {Q.everything}
        </button>
        {open}
      </div>
    </div>
  );
}

const CLASS_NAMES: Record<string, string> = text.roster.className;
const placeWord = (data: QuickData) => text.rank[rankOf(data.type, null)];
const specWords = (spec: PlayerSpec | null, cls: string) => [spec?.spec, CLASS_NAMES[cls]].filter(Boolean).join(" ");

function reviewWords(iso: string, zone: string): string {
  return new Date(iso).getTime() <= Date.now() ? text.roster.reviewDue : text.roster.reviewOn(shortDate(iso, zone));
}

function Who({ data, full = false, open = null }: { data: QuickData; full?: boolean; open?: ReactNode }) {
  const zone = data.guild.timezone;
  const c = data.character;
  const next = data.nights[0];
  const name = c ? text.roster.characterName(c.firstName, c.lastName) : P.noCharacter;
  return (
    <section className={card}>
      <span className="flex items-start justify-between gap-2">
        <span className="text-[15px] leading-snug">
          <RankedName rank={rankOf(data.type, data.lead)} className={`font-semibold ${classText(c?.class)}`}>
            {name}
          </RankedName>
        </span>
        {open && <span className="-my-2.5 shrink-0">{open}</span>}
      </span>
      {c && (
        <span className="text-[13px] leading-snug text-zinc-300">
          {specWords(c.main, c.class)}
          {/* As the card behind it says it: "OS Tank" (UX). */}
          {c.off && c.off.role !== c.main?.role && <span className="text-muted">{` · ${P.os} ${text.roster.role[c.off.role]}`}</span>}
        </span>
      )}
      <span className="text-xs text-muted">{Q.since(placeWord(data), data.team?.name ?? null, shortDate(data.since, zone))}</span>
      {data.reviewBy && <span className="self-start rounded-full border border-amber-600 px-2 text-xs leading-5 text-amber-200">{reviewWords(data.reviewBy, zone)}</span>}
      {!full && data.alts.length > 0 && <span className="truncate text-xs text-muted">{`${Q.alt}: ${text.roster.characterName(data.alts[0]!.firstName, data.alts[0]!.lastName)}`}</span>}
      {full && data.alts.length > 0 && (
        <div className="flex flex-col gap-1 border-t border-line pt-2">
          <span className={cardHead}>{Q.characters}</span>
          {data.alts.map((a) => (
            <span key={a.id} className="text-[13px]">
              <span className={`font-semibold ${classText(a.class)}`}>{text.roster.characterName(a.firstName, a.lastName)}</span>
              <span className="text-muted">{` · ${Q.alt} · ${CLASS_NAMES[a.class]}`}</span>
            </span>
          ))}
        </div>
      )}
      {!full && <NextNight night={next} zone={zone} />}
    </section>
  );
}

function NextNight({ night, zone }: { night: PageNight | undefined; zone: string }) {
  if (!night) return <span className="mt-auto text-xs text-muted">{Q.noNext}</span>;
  const { state, tone } = nightStateOf(night);
  return (
    <span className="mt-auto flex items-center justify-between gap-2 text-xs">
      <span>
        <span className="text-muted">{`${Q.nextNight} `}</span>
        {dayOf(night.startsAt, zone, "short")}
      </span>
      <span className={`font-semibold ${tone}`}>{state}</span>
    </span>
  );
}

const SQUARE: Record<string, string> = {
  THERE: "bg-green-600",
  CALLED_OUT: "bg-zinc-600",
  NO_SHOW: "bg-red-600",
  EXCUSED: "bg-orange-500",
};

/** The day a night's lockout week starts on (the guild's reset weekday, 1 Monday to 7 Sunday), in its zone, as a date. */
function weekOf(iso: string, zone: string, resetWeekday: number): string {
  const day = new Date(new Date(iso).toLocaleString("en-US", { timeZone: zone }));
  day.setDate(day.getDate() - ((day.getDay() - (resetWeekday % 7) + 7) % 7));
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}

const CHIP: Record<string, string> = {
  THERE: "border-[#1d3d27] bg-[#0f2e1a] text-green-300",
  CALLED_OUT: "border-line-strong bg-zinc-800 text-zinc-300",
  NO_SHOW: "border-red-500 bg-[#3a1012] text-red-200",
  EXCUSED: "border-[#4a3510] bg-[#2a1f0a] text-orange-300",
  BENCH: "border-sky-800 bg-sky-950 text-sky-200",
};

function Attendance({ data, full = false }: { data: QuickData; full?: boolean }) {
  const a = data.attendance;
  const zone = data.guild.timezone;
  const held = a?.nights.filter((n) => n.kind === "MANDATORY").length ?? 0;
  const weeks = new Map<string, NonNullable<typeof a>["nights"]>();
  for (const n of a?.nights ?? []) weeks.set(weekOf(n.startsAt, zone, data.guild.resetWeekday), [...(weeks.get(weekOf(n.startsAt, zone, data.guild.resetWeekday)) ?? []), n]);
  return (
    <section className={card}>
      <h3 className={cardHead}>{Q.attendance}</h3>
      {!a && <FreelancerSignUps data={data} />}
      {a && held === 0 && <p className="text-[13px] text-muted">{Q.noAttendance}</p>}
      {a && held !== 0 && (
        <>
          <p className="text-[13px] text-zinc-300">
            <span className="mr-1.5 text-2xl font-bold text-green-300">{text.attendance.percent(a.showedUp)}</span>
            {Q.showedUp(a.there, held)}
          </p>
          <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-zinc-800">
            <div className={`h-full rounded-full bg-green-600 ${barWidth(a.showedUp)}`} />
          </div>
          {!full && (
            <ol aria-label={text.attendance.stripLabel} className="flex flex-wrap gap-1">
              {a.nights.map((n) => (
                <li
                  key={n.id}
                  aria-label={text.attendance.square(shortDate(n.startsAt, zone), n.kind === "OFF_NIGHT" ? text.attendance.optionalNoShow : (text.attendance.states[n.state] ?? n.state))}
                  className={`h-3.5 w-3.5 rounded-[3px] ${SQUARE[n.state]} ${n.kind === "OFF_NIGHT" ? "outline-1 outline-red-300 outline-dashed" : ""}`}
                />
              ))}
            </ol>
          )}
          {full && (
            <ol aria-label={text.attendance.stripLabel} className="flex flex-col gap-1">
              {[...weeks.entries()].map(([week, nights]) => (
                <li key={week} className="flex items-center gap-2">
                  <span className="w-16 shrink-0 text-xs text-muted">{Q.week(shortDate(`${week}T12:00:00Z`, "UTC"))}</span>
                  <span className="flex flex-wrap gap-1">
                    {nights.map((n) => (
                      <span
                        key={n.id}
                        role="img"
                        aria-label={text.attendance.square(shortDate(n.startsAt, zone), n.kind === "OFF_NIGHT" ? text.attendance.optionalNoShow : (text.attendance.states[n.state] ?? n.state))}
                        className={`inline-flex h-6 items-center gap-1 rounded-md border px-1.5 text-[11px] font-semibold ${CHIP[n.state]} ${n.kind === "OFF_NIGHT" ? "border-dashed" : ""}`}
                      >
                        {`${dayOf(n.startsAt, zone, "short").split(",")[0]} ${text.attendance.short[n.state]}`}
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ol>
          )}
          <Counts a={a} />
        </>
      )}
    </section>
  );
}

/** No-show · excused · called out, a no-show above 0 in red as on the night page (UX). */
function Counts({ a }: { a: AttendanceData }) {
  return <p className={`text-xs ${a.noShows > 0 ? "text-red-300" : "text-muted"}`}>{Q.counts(a.noShows, a.excused, a.calledOut)}</p>;
}

/** A Freelancer has no raid nights of their own: their sign-ups instead (UX). */
function FreelancerSignUps({ data }: { data: QuickData }) {
  const zone = data.guild.timezone;
  const s = data.signUps;
  if (!s || s.nights.length === 0) return <p className="text-[13px] text-muted">{Q.noSignUps}</p>;
  return (
    <>
      <span className="text-xs text-muted">{Q.freelancerSignUps}</span>
      <ol aria-label={Q.freelancerSignUps} className="flex flex-wrap gap-1">
        {s.nights.map((n) => (
          <li key={n.id} aria-label={text.attendance.square(shortDate(n.startsAt, zone), P.signUpStates[n.state] ?? n.state)} className={`inline-flex h-6 items-center rounded-md border px-1.5 text-[11px] font-semibold ${CHIP[n.state]}`}>
            {P.signUpShort[n.state]}
          </li>
        ))}
      </ol>
    </>
  );
}

/** The bar's width in twentieths, as classes (no style attributes). */
const WIDTHS = ["w-0", "w-[5%]", "w-[10%]", "w-[15%]", "w-[20%]", "w-[25%]", "w-[30%]", "w-[35%]", "w-[40%]", "w-[45%]", "w-[50%]", "w-[55%]", "w-[60%]", "w-[65%]", "w-[70%]", "w-[75%]", "w-[80%]", "w-[85%]", "w-[90%]", "w-[95%]", "w-full"];
const barWidth = (p: number | null) => WIDTHS[Math.round((p ?? 0) / 5)] ?? "w-0";

/** How many names a save shows before "+N more" (UX). */
const NAMES_SHOWN = 12;

function Saves({ data, full = false, shown, onPerson }: { data: QuickData; full?: boolean; shown: Set<string>; onPerson: (w: SavedWith) => void }) {
  return (
    <section className={card}>
      <h3 className={cardHead}>{Q.saved}</h3>
      {data.saves.length === 0 && <p className="text-[13px] text-muted">{Q.notSaved}</p>}
      <ul className="flex flex-col gap-2">
        {data.saves.map((s) => (
          <li key={s.raidId} className="flex flex-col gap-1">
            <span className="flex items-center gap-2 text-[13px]">
              <span aria-hidden="true" className={`inline-flex h-5 min-w-6 items-center justify-center rounded px-1 text-[11px] font-bold ${sizeTile(s.size)}`}>
                {s.size}
              </span>
              <span className="font-semibold">{s.name}</span>
              <span className="text-muted">{Q.bosses(s.down, s.bosses)}</span>
            </span>
            {full && s.at && <span className="text-xs text-muted">{dayOf(s.at, data.guild.timezone, "short")}</span>}
            <span className="text-xs text-muted">{Q.withOthers(s.with.length)}</span>
            {full && s.with.length > 0 && <SavedNames names={s.with} shown={shown} onPerson={onPerson} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The first 12, by first name (with the last where two share one) in class colour, then "+N more". */
function SavedNames({ names, shown, onPerson }: { names: SavedWith[]; shown: Set<string>; onPerson: (w: SavedWith) => void }) {
  const [all, setAll] = useState(false);
  const firsts = names.map((n) => n.firstName);
  const shared = new Set(firsts.filter((f, i) => firsts.indexOf(f) !== i));
  const list = all ? names : names.slice(0, NAMES_SHOWN);
  const hidden = names.length - NAMES_SHOWN;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      {list.map((w) => {
        const name = shared.has(w.firstName) ? text.roster.characterName(w.firstName, w.lastName) : w.firstName;
        const full = text.roster.characterName(w.firstName, w.lastName);
        // Someone not on the Roster as shown can't be stepped to, so their name is plain (UX).
        if (!shown.has(w.memberId) && !w.placeIds.some((id) => shown.has(id)))
          return (
            <span key={w.memberId} className={classText(w.class)}>
              {name}
            </span>
          );
        return (
          <button key={w.memberId} type="button" aria-label={Q.openPerson(full)} onClick={() => onPerson(w)} className={`min-h-6 underline-offset-2 hover:underline pointer-coarse:min-h-11 ${classText(w.class)}`}>
            {name}
          </button>
        );
      })}
      {hidden >= 1 && (
        <button type="button" onClick={() => setAll(!all)} className="min-h-6 font-semibold text-indigo-300 hover:underline pointer-coarse:min-h-11">
          {all ? Q.fewerNames : Q.moreNames(hidden)}
        </button>
      )}
    </span>
  );
}

function NoteSummary({ data, draft }: { data: QuickData; draft: boolean }) {
  return (
    <section className={card}>
      <h3 className={cardHead}>{Q.note}</h3>
      <p className={`line-clamp-3 text-[13px] whitespace-pre-wrap ${data.note ? "text-zinc-200" : "text-muted"}`}>{data.note?.text ?? P.noNote}</p>
      {draft && <p className="text-xs text-amber-200">{Q.unsaved}</p>}
    </section>
  );
}

function NightsSummary({ data }: { data: QuickData }) {
  const zone = data.guild.timezone;
  return (
    <section className={card}>
      <h3 className={cardHead}>{Q.nights}</h3>
      {data.nights.length === 0 && <p className="text-[13px] text-muted">{P.noNights}</p>}
      <ul className="flex flex-col gap-1">
        {data.nights.slice(0, 3).map((n) => (
          <li key={n.id} className="flex justify-between gap-2 text-[13px]">
            <span>{dayOf(n.startsAt, zone, "short")}</span>
            <span className={nightStateOf(n).tone}>{nightStateOf(n).state}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Nights({ data, wide = false }: { data: QuickData; wide?: boolean }) {
  return (
    <section className={`${card} ${wide ? "xl:col-span-3" : ""}`}>
      <h3 className={cardHead}>{Q.nights}</h3>
      {data.nights.length === 0 && <p className="text-[13px] text-muted">{P.noNights}</p>}
      <ul className={wide ? "xl:grid xl:grid-cols-3 xl:gap-x-6 xl:[&>li]:border-t-0" : ""}>
        {data.nights.map((n) => (
          <MyNightRow key={n.id} night={n} zone={data.guild.timezone} />
        ))}
      </ul>
    </section>
  );
}

function Note({ personKey, data, drafts }: { personKey: string; data: QuickData; drafts: Map<string, string> }) {
  const id = useId();
  const client = useQueryClient();
  // Still open with their draft when you come back to them, until Save or Cancel (UX).
  const [editing, setEditingState] = useState(drafts.has(personKey));
  const [draft, setDraftState] = useState(drafts.get(personKey) ?? data.note?.text ?? "");
  const setDraft = (words: string) => {
    drafts.set(personKey, words);
    setDraftState(words);
  };
  const setEditing = (on: boolean) => {
    // Edit starts from the saved note each time; Cancel drops the draft.
    if (on) setDraft(data.note?.text ?? "");
    else drafts.delete(personKey);
    setEditingState(on);
  };
  const [answer, setAnswer] = useState<{ words: string; problem: boolean }>();
  // After Save or Cancel, focus goes to Edit note, not the page (UX).
  const edit = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [intoBox, setIntoBox] = useState(false);
  useEffect(() => {
    if (!intoBox || !editing) return;
    box.current?.focus();
    setIntoBox(false);
  }, [intoBox, editing]);
  const [backToEdit, setBackToEdit] = useState(false);
  useEffect(() => {
    if (!backToEdit || editing) return;
    edit.current?.focus();
    setBackToEdit(false);
  }, [backToEdit, editing]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ref = data.teamMemberId ? { id: data.teamMemberId } : { member: data.memberId ?? "" };
    const sent = await sendApi("PUT", `${playerPath(ref)}/note`, { text: draft });
    if (sent.status !== "ok") return setAnswer({ words: sent.status === "invalid" ? P.noteBad : P.failed, problem: true });
    drafts.delete(personKey);
    await client.invalidateQueries({ queryKey: ["guild", data.guild.id, "quick"] });
    setEditingState(false);
    setBackToEdit(true);
    setAnswer({ words: draft.trim() ? P.noteSaved : P.noteCleared, problem: false });
  };
  return (
    <section className={card} aria-labelledby={`${id}-h`}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 id={`${id}-h`} className={cardHead}>
          {Q.note}
        </h3>
        <span className="text-[11px] text-muted">{Q.noteTag}</span>
      </div>
      {editing && (
        <form className="flex flex-col gap-2" onSubmit={(e) => void submit(e)}>
          <label htmlFor={`${id}-t`} className="sr-only">
            {Q.note}
          </label>
          <textarea ref={box} id={`${id}-t`} rows={4} maxLength={1000} className="rounded-md border border-line-strong bg-zinc-900 p-3 text-base text-zinc-100" value={draft} onChange={(e) => setDraft(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={secondaryClass}>
              {P.saveNote}
            </button>
            <button type="button" className={secondaryClass} onClick={() => (setEditing(false), setBackToEdit(true))}>
              {text.manage.cancel}
            </button>
          </div>
        </form>
      )}
      {!editing && (
        <>
          <p className={`text-[13px] whitespace-pre-wrap ${data.note ? "text-zinc-200" : "text-muted"}`}>{data.note?.text ?? P.noNote}</p>
          <div>
            <button ref={edit} type="button" className={secondaryClass} onClick={() => (setEditing(true), setAnswer(undefined), setIntoBox(true))}>
              {P.editNote}
            </button>
          </div>
        </>
      )}
      {answer && (
        <p className={`text-sm ${answer.problem ? "text-amber-200" : "text-green-300"}`} role={answer.problem ? "alert" : "status"}>
          {answer.words}
        </p>
      )}
    </section>
  );
}

function History({ data }: { data: QuickData }) {
  const zone = data.guild.timezone;
  return (
    <section className={card}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className={cardHead}>{Q.history}</h3>
        <span className="text-[11px] text-muted">{Q.historyTag}</span>
      </div>
      <ul className="flex flex-col gap-1">
        {data.history!.map((h) => (
          <li key={h.addedAt + h.team} className="flex justify-between gap-2 text-[13px]">
            <span>{Q.historyLine(text.rank[rankOf(h.type, null)], h.team)}</span>
            <span className="text-muted">{Q.historyDates(shortDate(h.addedAt, zone), h.endedAt ? shortDate(h.endedAt, zone) : null)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
