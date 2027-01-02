import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { secondaryClass } from "../App.js";
import { BottomStrip, type StripLevel } from "../components/BottomStrip.js";
import { AttendanceCard } from "../components/AttendanceCard.js";
import type { AttendanceData } from "../components/attendance.js";
import { classText } from "../components/classColors.js";
import { RankedName, rankOf } from "../components/RankBadge.js";
import { PAGES } from "../pages.js";
import { fetchApiOrMissing, sendApi } from "../session.js";
import { text } from "../text.js";
import { MyNightRow, nightStateOf } from "../schedule/MyNights.js";
import { dayOf, shortDate, type PageNight } from "../schedule/api.js";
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

export type QuickSave = { raidId: string; name: string; instance: string; size: number; down: number | null; bosses: number | null; with: { memberId: string; name: string }[] };
export type QuickData = {
  teamMemberId: string | null;
  memberId: string | null;
  type: "RAIDER" | "TRIAL" | "FREE_LANCER";
  lead: "GUILD_LEADER" | "OFFICER" | null;
  since: string;
  reviewBy: string | null;
  team: { id: string; name: string } | null;
  guild: { id: string; name: string; timezone: string };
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

export function QuickLook({
  people,
  picked,
  level,
  onPick,
  onLevel,
  phone,
}: {
  people: QuickPerson[];
  picked: string | null;
  level: StripLevel;
  onPick: (key: string | null) => void;
  onLevel: (level: StripLevel) => void;
  phone: boolean;
}) {
  const at = people.findIndex((p) => p.key === picked);
  const person = at < 0 ? null : people[at]!;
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
        step(e.key === "ArrowRight" ? 1 : -1);
      } else if (e.key === "Escape" && (person || level !== "closed")) {
        e.preventDefault();
        if (level === "full") onLevel("half");
        else if (level === "half") onLevel("closed");
        else onPick(null);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const quick = useQuery({ queryKey: ["quick", person?.ref.id ?? person?.ref.member ?? ""], queryFn: () => getQuick(person!.ref), enabled: !!person });
  const data = quick.data?.status === "ok" ? quick.data.data : undefined;
  const levelButtons: ReactNode[] = [];
  const levelButton = (to: StripLevel, words: string, icon: string, label: string) => (
    <button key={to + words} type="button" aria-label={label} onClick={() => onLevel(to)} className={stripButton}>
      {phone ? icon : words}
    </button>
  );
  if (person && level === "closed") levelButtons.push(levelButton("half", Q.show, "▴", Q.showLabel));
  if (person && level === "half") levelButtons.push(levelButton("full", Q.more, "⤒", Q.moreLabel), levelButton("closed", Q.hide, "▾", Q.hideLabel));
  if (person && level === "full") levelButtons.push(levelButton("half", Q.less, "▾", Q.lessLabel), levelButton("closed", Q.hide, "⤓", Q.hideLabel));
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
    <div className={`flex min-h-14 items-center gap-2 ${phone ? "px-2" : "px-4"}`}>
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
          <button type="button" aria-label={Q.close} onClick={() => (onPick(null), onLevel("closed"))} className={stripButton}>
            <span aria-hidden="true">✕</span>
          </button>
        )}
      </div>
    </div>
  );
  let body: ReactNode = null;
  if (person && quick.isPending) body = <p className="px-4 pb-4 text-sm text-muted">{Q.loading}</p>;
  else if (person && quick.data?.status === "notFound") body = <p className="px-4 pb-4 text-sm text-muted">{Q.gone}</p>;
  else if (person && !data && quick.data) body = <p className="px-4 pb-4 text-sm text-amber-200">{Q.failed}</p>;
  else if (person && data) body = <Body data={data} level={level} phone={phone} onLevel={onLevel} open={phone ? open : null} onPerson={(memberId) => {
    const other = people.find((p) => p.memberId === memberId);
    if (other) onPick(other.key);
  }} />;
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

function Body({ data, level, phone, onLevel, open, onPerson }: { data: QuickData; level: StripLevel; phone: boolean; onLevel: (l: StripLevel) => void; open: ReactNode; onPerson: (memberId: string) => void }) {
  const zone = data.guild.timezone;
  if (level === "full")
    return (
      <div className={`grid gap-3 px-4 pb-4 ${phone ? "grid-cols-1" : "grid-cols-[repeat(auto-fit,minmax(260px,1fr))]"}`}>
        {open && <div className="flex">{open}</div>}
        <Who data={data} full />
        {data.attendance ? <AttendanceCard data={data.attendance} zone={zone} heading={Q.attendance} /> : <Attendance data={data} />}
        <Saves data={data} full onPerson={onPerson} />
        {data.can.note && <Note data={data} />}
        <Nights data={data} />
        {data.history && <History data={data} />}
      </div>
    );
  return (
    <div className="flex flex-col gap-2 px-4 pb-3">
      {open && <div className="flex">{open}</div>}
      <div className={`grid gap-3 ${phone ? "grid-cols-2" : "grid-cols-4"}`}>
        <Who data={data} />
        <Attendance data={data} />
        <Saves data={data} onPerson={onPerson} />
        {data.can.note ? <NoteSummary data={data} /> : <NightsSummary data={data} />}
      </div>
      <div>
        <button type="button" onClick={() => onLevel("full")} className={stripButton}>
          {Q.everything}
        </button>
      </div>
    </div>
  );
}

const CLASS_NAMES: Record<string, string> = text.roster.className;
const placeWord = (data: QuickData) => text.rank[rankOf(data.type, null)];
const specWords = (spec: PlayerSpec | null, cls: string) => [spec?.spec, CLASS_NAMES[cls]].filter(Boolean).join(" ");

function Who({ data, full = false }: { data: QuickData; full?: boolean }) {
  const zone = data.guild.timezone;
  const c = data.character;
  const next = data.nights[0];
  const name = c ? text.roster.characterName(c.firstName, c.lastName) : P.noCharacter;
  return (
    <section className={card}>
      <span className="text-[15px] leading-snug">
        <RankedName rank={rankOf(data.type, data.lead)} className={`font-semibold ${classText(c?.class)}`}>
          {name}
        </RankedName>
      </span>
      {c && (
        <span className="text-[13px] leading-snug text-zinc-300">
          {specWords(c.main, c.class)}
          {c.off && <span className="text-muted">{` · ${P.os} ${c.off.spec}`}</span>}
        </span>
      )}
      <span className="text-xs text-muted">{Q.since(placeWord(data), data.team?.name ?? null, shortDate(data.since, zone))}</span>
      {data.reviewBy && <span className="self-start rounded-full border border-amber-600 px-2 text-xs leading-5 text-amber-200">{Q.reviewDue(shortDate(data.reviewBy, zone))}</span>}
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

function Attendance({ data }: { data: QuickData }) {
  const a = data.attendance;
  const zone = data.guild.timezone;
  const held = a?.nights.filter((n) => n.kind === "MANDATORY").length ?? 0;
  return (
    <section className={card}>
      <h3 className={cardHead}>{Q.attendance}</h3>
      {!a && <p className="text-[13px] text-muted">{Q.freelancerAttendance}</p>}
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
          <ol aria-label={text.attendance.stripLabel} className="flex flex-wrap gap-1">
            {a.nights.map((n) => (
              <li
                key={n.id}
                aria-label={text.attendance.square(shortDate(n.startsAt, zone), n.kind === "OFF_NIGHT" ? text.attendance.optionalNoShow : (text.attendance.states[n.state] ?? n.state))}
                className={`h-3.5 w-3.5 rounded-[3px] ${SQUARE[n.state]} ${n.kind === "OFF_NIGHT" ? "outline-1 outline-red-300 outline-dashed" : ""}`}
              />
            ))}
          </ol>
          <p className="text-xs text-muted">{Q.counts(a.noShows, a.excused, a.calledOut)}</p>
        </>
      )}
    </section>
  );
}

/** The bar's width in twentieths, as classes (no style attributes). */
const WIDTHS = ["w-0", "w-[5%]", "w-[10%]", "w-[15%]", "w-[20%]", "w-[25%]", "w-[30%]", "w-[35%]", "w-[40%]", "w-[45%]", "w-[50%]", "w-[55%]", "w-[60%]", "w-[65%]", "w-[70%]", "w-[75%]", "w-[80%]", "w-[85%]", "w-[90%]", "w-[95%]", "w-full"];
const barWidth = (p: number | null) => WIDTHS[Math.round((p ?? 0) / 5)] ?? "w-0";

function Saves({ data, full = false, onPerson }: { data: QuickData; full?: boolean; onPerson: (memberId: string) => void }) {
  return (
    <section className={card}>
      <h3 className={cardHead}>{Q.saved}</h3>
      {data.saves.length === 0 && <p className="text-[13px] text-muted">{Q.notSaved}</p>}
      <ul className="flex flex-col gap-2">
        {data.saves.map((s) => (
          <li key={s.raidId} className="flex flex-col gap-1">
            <span className="flex items-center gap-2 text-[13px]">
              <span className="font-semibold">{s.name}</span>
              <span className="text-muted">{Q.bosses(s.down, s.bosses)}</span>
            </span>
            {!full && <span className="text-xs text-muted">{Q.withOthers(s.with.length)}</span>}
            {full && s.with.length > 0 && (
              <span className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs">
                <span className="text-muted">{Q.savedWith}</span>
                {s.with.map((w) => (
                  <button key={w.memberId} type="button" aria-label={Q.openPerson(w.name)} onClick={() => onPerson(w.memberId)} className="min-h-6 text-indigo-300 underline-offset-2 hover:underline pointer-coarse:min-h-11">
                    {w.name}
                  </button>
                ))}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function NoteSummary({ data }: { data: QuickData }) {
  return (
    <section className={card}>
      <h3 className={cardHead}>{Q.note}</h3>
      <p className={`line-clamp-3 text-[13px] whitespace-pre-wrap ${data.note ? "text-zinc-200" : "text-muted"}`}>{data.note?.text ?? P.noNote}</p>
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

function Nights({ data }: { data: QuickData }) {
  return (
    <section className={card}>
      <h3 className={cardHead}>{Q.nights}</h3>
      {data.nights.length === 0 && <p className="text-[13px] text-muted">{P.noNights}</p>}
      <ul>
        {data.nights.map((n) => (
          <MyNightRow key={n.id} night={n} zone={data.guild.timezone} />
        ))}
      </ul>
    </section>
  );
}

function Note({ data }: { data: QuickData }) {
  const id = useId();
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(data.note?.text ?? "");
  const [answer, setAnswer] = useState<{ words: string; problem: boolean }>();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ref = data.teamMemberId ? { id: data.teamMemberId } : { member: data.memberId ?? "" };
    const sent = await sendApi("PUT", `${playerPath(ref)}/note`, { text: draft });
    if (sent.status !== "ok") return setAnswer({ words: sent.status === "invalid" ? P.noteBad : P.failed, problem: true });
    await client.invalidateQueries({ queryKey: ["quick"] });
    setEditing(false);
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
          <textarea id={`${id}-t`} rows={4} maxLength={1000} className="rounded-md border border-line-strong bg-zinc-900 p-3 text-base text-zinc-100" value={draft} onChange={(e) => setDraft(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={secondaryClass}>
              {P.saveNote}
            </button>
            <button type="button" className={secondaryClass} onClick={() => (setEditing(false), setDraft(data.note?.text ?? ""))}>
              {text.manage.cancel}
            </button>
          </div>
        </form>
      )}
      {!editing && (
        <>
          <p className={`text-[13px] whitespace-pre-wrap ${data.note ? "text-zinc-200" : "text-muted"}`}>{data.note?.text ?? P.noNote}</p>
          <div>
            <button type="button" className={secondaryClass} onClick={() => (setEditing(true), setAnswer(undefined))}>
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
