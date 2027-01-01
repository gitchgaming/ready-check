import { useState, type ReactNode } from "react";
import { secondaryClass } from "../App.js";
import { Menu, type MenuItem } from "../components/Menu.js";
import { text } from "../text.js";
import {
  clockOf,
  dayOf,
  localDate,
  moveRaidCall,
  dateLabel,
  raidStateCall,
  removeRaidCall,
  shortDate,
  weekdayOf,
  zoneName,
  type LiveRaid,
  type LockoutRaid,
  type MoveNight,
  type PageNight,
  type PageRaid,
  type ScheduleWeek,
  type Settle,
} from "./api.js";
import { daysLeft, NewNightDialog, weekDaysOf } from "./Changes.js";
import { raidLabel, RaidTile, raidTitle, sizeTile, Tag } from "./parts.js";

// A lockout on the Schedule and Night pages: its raids' own list, those
// waiting for a night, how each went, and the controls every raid has. Move
// offers the lockout's nights and a new one; the menu closes and reopens.

const S = text.schedule;
const L = S.lockout;
const R = S.result;
const M = S.move;
/** Core's most raids on a night. */
const NIGHT_FULL = 12;

export const moveNights = (nights: PageNight[]): MoveNight[] => nights.map((n) => ({ ...n, raids: n.raids.filter((r) => r.here).length }));

/** "Dec 29 – Jan 4", or "Jan 5 – 11" inside a month. */
export function lockoutDates(weekStart: string, zone: string): string {
  const days = weekDaysOf(weekStart, zone);
  const [first, last] = [days[0]!, days[6]!].map((d) => shortDate(`${d}T12:00:00Z`, "UTC")) as [string, string];
  const [firstMonth] = first.split(" ");
  const [lastMonth, lastDay] = last.split(" ");
  return `${first} – ${firstMonth === lastMonth ? lastDay : last}`;
}

export const lockoutTitle = (which: number, weekStart: string, zone: string) => L.title(which, lockoutDates(weekStart, zone));
export const lockoutReset = (weekStart: string, zone: string) => L.resets(`${weekdayOf(weekStart, zone)} ${clockOf(weekStart, zone)} ${zoneName(zone)}`);

/** A raid's players and bosses, or how far it is and where it came from: "Cont'd from Wed · 12/13 bosses". */
export function RaidSub({ raid, zone }: { raid: PageRaid; zone: string }) {
  const words = subWords(raid, zone);
  if (raid.cancelled || !raid.here || !raid.movedFrom) return <>{words}</>;
  // Short on the page, said in full.
  const short = (raid.before ? S.contdFrom : S.movedFrom)(weekdayOf(raid.movedFrom, zone, "short"));
  return (
    <>
      <span aria-hidden="true">{short}</span>
      <span className="sr-only">{subFrom(raid, zone)}</span>
      {words && ` · ${words}`}
    </>
  );
}

/** Where a raid came from, in full, for screen readers: "Continued from Wednesday". */
export const subFrom = (raid: PageRaid, zone: string): string => (raid.movedFrom ? (raid.before ? S.continuedFrom : S.movedFrom)(weekdayOf(raid.movedFrom, zone)) : "");

function subWords(raid: PageRaid, zone: string): string {
  if (raid.cancelled) return raid.closed ? R.closed : raid.controls === null ? R.didntRun : raid.controls === "CANCELLED" ? R.cancelled : raid.now ? "" : L.noNight;
  if (!raid.here) return raid.now ? L.movedTo(weekdayOf(raid.now.startsAt, zone, "short")) : raid.closed ? R.closed : L.noNight;
  if (raid.before !== null && raid.bosses !== null) return R.bosses(raid.before, raid.bosses);
  return raid.movedFrom ? "" : R.size(raid.size, raid.bosses);
}

/** How a raid went on a night, as a word: "Cleared", "12/13 bosses". With `where`, also where it goes: "Not finished · to Mon". */
export function ResultTag({ raid, zone, where = false }: { raid: PageRaid; zone: string; where?: boolean }) {
  if (raid.result === null) return null;
  if (raid.result === "CLEARED") return <Tag tone="done">{R.cleared}</Tag>;
  if (raid.result === "NOT_FILLED_IN") return <Tag tone={where ? "warn" : "muted"}>{R.notFilledIn}</Tag>;
  const none = raid.result === "NO_KILLS";
  if (!where) return <Tag tone={none ? "muted" : "warn"}>{none ? R.noKills : R.bosses(raid.down ?? 0, raid.bosses ?? 0)}</Tag>;
  const day = raid.now && !raid.here ? weekdayOf(raid.now.startsAt, zone, "short") : undefined;
  const waits = raid.now === null && raid.controls === "OPEN";
  const words = none ? (day ? R.noKillsTo(day) : waits ? R.noKillsNoNight : R.noKills) : day ? R.notFinishedTo(day) : waits ? R.notFinishedNoNight : R.notFinished;
  return <Tag tone={day ? "off" : "warn"}>{words}</Tag>;
}

export interface RaidControls {
  /** Move's nights, for a button of its own. */
  moves: (raid: LiveRaid) => MenuItem[];
  /** ⋯: Close or Reopen; `withMoves` puts the nights in it too, where a row has only the one button. */
  more: (raid: LiveRaid, withMoves?: boolean) => MenuItem[];
  /** The new night's form, while it's open. */
  dialog: ReactNode;
}

/** The same controls for every raid of a lockout, whichever page or row it's on. */
export function useRaidControls({ nights, weekDays, zone, manage, canRemove, settle }: { nights: MoveNight[]; weekDays: string[]; zone: string; manage: boolean; canRemove: boolean; settle: Settle }): RaidControls {
  const [adding, setAdding] = useState<LiveRaid>();
  const label = (n: MoveNight) => {
    const day = dayOf(n.startsAt, zone);
    return nights.filter((o) => dayOf(o.startsAt, zone) === day).length > 1 ? `${day} · ${clockOf(n.startsAt, zone)}` : day;
  };
  const moves = (raid: LiveRaid): MenuItem[] => {
    if (!manage || raid.controls !== "OPEN") return [];
    // A night that's over isn't offered (owner, 2026-12-31): its result can still be corrected.
    const items: MenuItem[] = nights.filter((n) => !n.ended).map((n) => {
      const here = raid.now?.nightId === n.id;
      const why = here ? M.here : n.cancelled ? S.cancelledTag : n.started ? S.started : n.raids >= NIGHT_FULL ? M.full : undefined;
      return {
        label: label(n),
        sub: why,
        disabled: why !== undefined && raid.backTo !== n.id,
        onPick: () => void moveRaidCall(raid.id, { toNightId: n.id }).then((r) => settle(r, S.done.moved(dayOf(n.startsAt, zone)))),
      };
    });
    if (daysLeft(weekDays, zone).length !== 0) items.push({ label: M.newNight, sub: M.newNightSub, onPick: () => setAdding(raid) });
    return items;
  };
  const state = (raid: LiveRaid, to: "close" | "reopen" | "restore", done: string) => () => void raidStateCall(raid.id, to).then((r) => settle(r, done));
  const more = (raid: LiveRaid, withMoves = false): MenuItem[] => {
    if (!manage) return [];
    const nightsToo = withMoves
      ? moves(raid)
          .filter((i) => !i.disabled)
          .map((i) => ({ label: i.label === M.newNight ? M.toNewNight : M.to(i.label), onPick: i.onPick }))
      : [];
    return [
      ...nightsToo,
      ...(raid.controls === "OPEN" ? [{ label: S.menu.close, onPick: state(raid, "close", S.done.closed) }] : []),
      ...(raid.controls === "CLOSED" ? [{ label: S.menu.reopen, onPick: state(raid, "reopen", S.done.reopened) }] : []),
      ...(raid.controls === "CANCELLED" ? [{ label: S.menu.restoreRaid, onPick: state(raid, "restore", S.done.restored) }] : []),
      ...(raid.removable && canRemove ? [{ label: S.menu.removeOneOff, danger: true, onPick: () => void removeRaidCall(raid.id).then((r) => settle(r, S.done.removed)) }] : []),
    ];
  };
  const dialog = adding && (
    <NewNightDialog
      zone={zone}
      weekDays={weekDays}
      taken={nights.filter((n) => !n.cancelled).map((n) => localDate(n.startsAt, zone))}
      send={(newNight) => moveRaidCall(adding.id, { newNight })}
      onClose={() => setAdding(undefined)}
      onDone={(when) => {
        setAdding(undefined);
        void settle({ status: "ok", data: undefined }, S.done.moved(dateLabel(when.date)));
      }}
    />
  );
  return { moves, more, dialog };
}

/** "Move ▾", read out with the raid's name. */
export function MoveTrigger({ label }: { label: string }) {
  return (
    <>
      <span aria-hidden="true">{M.button}</span>
      <span className="sr-only">{label}</span>
    </>
  );
}

/** Move and ⋯ side by side. */
export function RaidButtons({ raid, controls }: { raid: LiveRaid; controls: RaidControls }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <Menu
        label={M.label(raidLabel(raid))}
        items={controls.moves(raid)}
        trigger={<MoveTrigger label={M.label(raidLabel(raid))} />}
        triggerClass="inline-flex min-h-11 items-center rounded-[9px] border border-line-strong px-3 text-sm whitespace-nowrap hover:bg-zinc-800"
      />
      <Menu label={S.raidMenu(raidLabel(raid))} items={controls.more(raid)} />
    </span>
  );
}

/** Raids whose night was cancelled, was full or passed without them. Officers also see those closed since, as nothing else here can reopen one. */
export function NoNightYet({ raids, controls }: { raids: LockoutRaid[]; controls: RaidControls }) {
  const waiting = raids.filter((r) => r.now === null && r.controls === "OPEN");
  const shown = raids.filter((r) => waiting.includes(r) || (r.now === null && controls.more(r).length !== 0));
  if (shown.length === 0) return null;
  return (
    <article aria-label={L.noNight} className={`rounded-[14px] border border-dashed bg-surface ${waiting.length ? "border-amber-700" : "border-line-strong"}`}>
      <div className="flex items-center gap-2.5 border-b border-line py-2.5 pr-3 pl-4">
        <div className="flex min-w-0 grow flex-col">
          <h4 className="font-semibold">{L.noNight}</h4>
          {waiting.length !== 0 && <p className="text-[13px] text-muted">{L.noNightSub}</p>}
        </div>
        {waiting.length !== 0 && <Tag tone="warn">{L.raidCount(waiting.length)}</Tag>}
      </div>
      <ul className="flex flex-col gap-1.5 pt-2 pr-2 pb-2.5 pl-4">
        {shown.map((raid) => (
          <li key={raid.id} className="flex items-center gap-3">
            <RaidTile raid={raid} quiet={!waiting.includes(raid)} />
            <div className="flex min-w-0 flex-1 flex-col">
              <RaidName raid={raid} className={waiting.includes(raid) ? "" : "text-muted line-through"} />
              <span className="text-[13px] text-muted">{raid.down !== null && raid.bosses !== null ? R.bosses(raid.down, raid.bosses) : R.notStarted}</span>
            </div>
            {!waiting.includes(raid) && <Tag tone="muted">{stateWords(raid)}</Tag>}
            <RaidButtons raid={raid} controls={controls} />
          </li>
        ))}
      </ul>
    </article>
  );
}

export function RaidName({ raid, className = "" }: { raid: LiveRaid; className?: string }) {
  return (
    <span className={`font-medium ${className}`}>
      {raidTitle(raid)}
      <span className="sr-only"> ({raid.size})</span>
    </span>
  );
}

const STATE_TONE: Record<LockoutRaid["state"], "muted" | "warn" | "done"> = { CLEARED: "done", NOT_FINISHED: "warn", NO_KILLS: "muted", NOT_FILLED_IN: "muted", NOT_STARTED: "muted", CLOSED: "muted", CANCELLED: "muted" };
function stateWords(raid: LockoutRaid): string {
  switch (raid.state) {
    case "CLEARED":
      return R.cleared;
    case "NOT_FINISHED":
      return R.bosses(raid.down ?? 0, raid.bosses ?? 0);
    case "NO_KILLS":
      return R.noKills;
    case "NOT_FILLED_IN":
      return R.notFilledIn;
    case "CLOSED":
      return R.closed;
    case "CANCELLED":
      return R.cancelled;
    default:
      return R.notStarted;
  }
}

/** This lockout's raids: each one's usual night, how far it is, and where it is now. On phones it folds. */
export function LockoutRaids({ week, zone, phone }: { week: ScheduleWeek; zone: string; phone: boolean }) {
  const raids = week.raids;
  if (raids.length === 0) return null;
  const short = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short" }).format(new Date(iso));
  const where = (r: LockoutRaid) => {
    if (r.state === "CLEARED" && r.now) return L.done(short(r.now.startsAt));
    if (r.controls !== "OPEN") return "";
    if (!r.now) return L.noNight;
    return r.movedFrom ? L.movedTo(short(r.now.startsAt)) : short(r.now.startsAt);
  };
  const list = (
    <ul>
      {raids.map((r) => (
        <li key={r.id} className="flex items-center gap-3 border-t border-line py-1.5 text-sm first:border-t-0">
          <span aria-hidden="true" className={`inline-flex size-[26px] shrink-0 items-center justify-center rounded-md text-[10px] font-bold ${sizeTile(r.size)}`}>
            {r.size}
          </span>
          <span className="flex min-w-0 grow flex-col">
            <RaidName raid={r} />
            {phone && <span className="text-xs text-muted">{where(r)}</span>}
          </span>
          {!phone && (
            <>
              <span className="w-28 shrink-0 text-[13px] text-muted max-lg:hidden">{r.usual ? L.usually(text.wizard.days[r.usual - 1]!.slice(0, 3)) : ""}</span>
              <progress
                value={r.state === "CLEARED" ? 1 : (r.down ?? 0)}
                max={r.state === "CLEARED" ? 1 : (r.bosses ?? 1)}
                aria-hidden="true"
                className={`h-1.5 w-28 shrink-0 overflow-hidden rounded-full bg-zinc-700 [&::-webkit-progress-bar]:bg-zinc-700 ${r.state === "CLEARED" ? "[&::-moz-progress-bar]:bg-green-600 [&::-webkit-progress-value]:bg-green-600" : "[&::-moz-progress-bar]:bg-amber-600 [&::-webkit-progress-value]:bg-amber-600"}`}
              />
            </>
          )}
          <span className="shrink-0 sm:w-28">
            <Tag tone={STATE_TONE[r.state]}>{stateWords(r)}</Tag>
          </span>
          {!phone && <span className={`w-28 shrink-0 text-[13px] ${r.movedFrom || !r.now ? "text-indigo-200" : "text-muted"}`}>{where(r)}</span>}
        </li>
      ))}
    </ul>
  );
  const cleared = <span className="text-[13px] font-normal text-muted">{L.cleared(raids.filter((r) => r.state === "CLEARED").length, raids.length)}</span>;
  if (phone)
    return (
      <details className="group rounded-xl border border-line bg-surface">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3.5 text-sm font-semibold [&::-webkit-details-marker]:hidden">
          <span>{L.raids}</span>
          <span className="flex items-center gap-2">
            {cleared}
            <span aria-hidden="true" className="-rotate-90 text-muted transition-transform group-open:rotate-0">
              ▾
            </span>
          </span>
        </summary>
        <div className="px-3.5 pb-1.5">{list}</div>
      </details>
    );
  return (
    <section aria-label={L.raids} className="rounded-xl border border-line bg-surface px-4 py-3">
      <div className="flex items-baseline justify-between gap-2 pb-1">
        <h4 className="text-[13px] font-semibold tracking-[0.04em] text-indigo-300 uppercase">{L.raids}</h4>
        {cleared}
      </div>
      {list}
    </section>
  );
}

/** A past lockout: its dates, how each raid went, and its nights when they're shown. */
export function PastLockout({ week, zone, open, onTurn, children }: { week: ScheduleWeek; zone: string; open: boolean; onTurn: () => void; children: ReactNode }) {
  const P = S.past;
  const dates = lockoutDates(week.weekStart, zone);
  const tone = { muted: "text-muted", warn: "text-amber-300", done: "text-green-300" };
  return (
    <section aria-label={dates} className="flex flex-col gap-3 rounded-[18px] border border-line bg-[#0f0f12] p-3 sm:p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <h3 className="text-[17px] font-bold">{dates}</h3>
          <span className="text-[13px] text-muted">{P.summary(week.nights.length, week.raids.filter((r) => r.state === "CLEARED").length, week.raids.length)}</span>
        </div>
        <button type="button" aria-expanded={open} aria-label={open ? P.hideLabel(dates) : P.showLabel(dates)} className={`${secondaryClass} min-h-11 shrink-0 px-3 text-sm`} onClick={onTurn}>
          {open ? P.hide : P.show}
        </button>
      </div>
      <ul className="flex flex-wrap gap-2">
        {week.raids.map((r) => (
          <li key={r.id} className="flex items-center gap-2 rounded-full border border-line bg-surface py-1 pr-3 pl-1 text-[13px]">
            <span aria-hidden="true" className={`inline-flex size-[22px] shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${sizeTile(r.size)}`}>
              {r.size}
            </span>
            <RaidName raid={r} />
            <span className={tone[STATE_TONE[r.state]]}>{`· ${stateWords(r)}`}</span>
          </li>
        ))}
      </ul>
      {open && children}
    </section>
  );
}

/** A lockout's box: its dates and reset, then what's in it. Folded, only its size and Show. */
export function LockoutBox({ week, which, zone, folded, onFold, children }: { week: ScheduleWeek; which: number; zone: string; folded?: boolean; onFold?: () => void; children: ReactNode }) {
  const title = lockoutTitle(which, week.weekStart, zone);
  return (
    <section aria-label={title} className={`flex flex-col gap-3 rounded-[18px] border bg-[#0f0f12] p-3 sm:p-4 ${which === 0 ? "border-[1.5px] border-indigo-600" : "border-line"}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 flex-col sm:grow sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
          <h3 className="text-[17px] font-bold">{title}</h3>
          <span className="text-[13px] text-muted">{folded ? L.size(week.nights.length, week.raids.length) : which === 0 ? lockoutReset(week.weekStart, zone) : ""}</span>
        </div>
        {onFold && (
          <button type="button" aria-expanded={!folded} aria-label={folded ? L.showLabel(title) : L.hideLabel(title)} className={`${secondaryClass} min-h-11 px-3 text-sm`} onClick={onFold}>
            {folded ? L.show : L.hide}
          </button>
        )}
      </div>
      {!folded && children}
    </section>
  );
}
