import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { buttonClass, ghostClass } from "../App.js";
import { PAGES } from "../pages.js";
import { text } from "../text.js";
import { dateLabel, localDate, weekdayOf, type PageNight, type PageRaid, type ScheduleData, type ScheduleWeek, type Settle } from "./api.js";
import { weekDaysOf } from "./Changes.js";
import { lockoutReset, lockoutTitle, moveNights, NoNightYet, ResultLink, resultNight, resultRow, subFrom, useRaidControls } from "./Lockout.js";
import { barLevel, LEVEL_FILL, PeopleCount, Range, raidTitle, sizeTile, Tag, wantedOn } from "./parts.js";

// The Schedule's calendar: each lockout week as a row of its 7 days,
// Tuesday to Monday. From 1024 px a day with raids is a wide column (never
// under 150 px) holding a card per night and a card per raid, and an empty
// day a narrow dashed + (never under 56 px) that opens Add raid on that
// date. Below that, each week is a row of day tiles, and the picked day's
// card shows under it. Today has an indigo border; Optional nights are
// indigo. No dragging: a night changes on its own page. If any week shown
// can't give each raid day 150 px and each empty day 56 px, every week shows
// as day tiles at every width, so the two formats never mix.

const S = text.schedule;
const C = S.calendar;

const dayNumber = (date: string) => Number(date.slice(8, 10));
const monthDay = (date: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${date}T12:00:00Z`));
const shortDay = (date: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" }).format(new Date(`${date}T12:00:00Z`));
const RAID_DAY = 150;
const EMPTY_DAY = 56;
const GAP = 8;

/** The width a week needs to draw as columns: 150 px per raid day, 56 per empty day, and the gaps. */
export function weekWidth(raidDays: number): number {
  return raidDays * RAID_DAY + (7 - raidDays) * EMPTY_DAY + 6 * GAP;
}

/** True when the box at ref is narrower than the busiest week needs. */
function useTooBusy(need: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(Number.POSITIVE_INFINITY);
  // Before it paints, so the days never flash in the other format.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWidth(el.clientWidth);
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return { ref, busy: width < need };
}

const raidsWords = (nights: PageNight[]) =>
  nights.flatMap((n) => n.raids.map((r) => `${r.title ?? r.name} (${r.size})${n.kind === "OFF_NIGHT" ? `, ${S.offNightTag}` : ""}`)).join(", ");

export function Legend() {
  return (
    <div className="flex flex-wrap gap-4 text-sm text-zinc-300" role="note" aria-label={S.legend.label}>
      <span className="flex items-center gap-2">
        <span aria-hidden="true" className="size-3 rounded-sm border border-line-strong bg-surface" />
        {S.legend.raidNight}
      </span>
      <span className="flex items-center gap-2">
        <span aria-hidden="true" className="size-3 rounded-sm border border-accent-line bg-accent-soft" />
        {S.legend.offNight}
      </span>
    </div>
  );
}

export function CalendarWeeks({ data, onAdd, onSettle }: { data: ScheduleData; onSettle: Settle; onAdd: (date: string) => void }) {
  const zone = data.timezone;
  const today = localDate(new Date().toISOString(), zone);
  const weeks = data.weeks.map((week) => ({
    week,
    weekStart: week.weekStart,
    days: weekDaysOf(week.weekStart, zone).map((date) => ({ date, nights: week.nights.filter((n) => localDate(n.startsAt, zone) === date) })),
  }));
  const need = Math.max(0, ...weeks.map((w) => weekWidth(w.days.filter((d) => d.nights.length !== 0).length)));
  const { ref, busy } = useTooBusy(need);
  return (
    <div ref={ref} className="flex flex-col gap-6" data-calendar={busy ? "tiles" : "columns"}>
      {weeks.map(({ week, weekStart, days }, i) => (
        <section key={weekStart} aria-label={lockoutTitle(i, weekStart, zone)} className="flex flex-col gap-2">
          <h3 className="text-[15px] font-semibold">
            {lockoutTitle(i, weekStart, zone)} {i === 0 && <span className="font-normal text-muted">{`· ${lockoutReset(weekStart, zone)}`}</span>}
          </h3>
          {!busy && (
            // Equal days once each can have 150 px (7 of them and the gaps), so the weeks line up.
            <div className="@container/week">
            <ol className="hidden gap-1.5 lg:flex">
              {days.map((d) => (
                <DesktopDay key={d.date} data={data} date={d.date} nights={d.nights} today={d.date === today} past={d.date.localeCompare(today) < 0} onAdd={onAdd} />
              ))}
            </ol>
            </div>
          )}
          <PhoneWeek data={data} days={days} today={today} onAdd={onAdd} always={busy} />
          <Waiting data={data} week={week} onSettle={onSettle} />
        </section>
      ))}
    </div>
  );
}

/** The lockout's raids with no night, which no day can show. */
function Waiting({ data, week, onSettle }: { data: ScheduleData; week: ScheduleWeek; onSettle: Settle }) {
  const zone = data.timezone;
  const controls = useRaidControls({ nights: moveNights(week.nights), weekDays: weekDaysOf(week.weekStart, zone), zone, manage: data.can.manage, canRemove: data.can.removeOffNight, settle: onSettle });
  return (
    <>
      <NoNightYet raids={week.raids} controls={controls} />
      {controls.dialog}
    </>
  );
}

function DesktopDay({ data, date, nights, today, past, onAdd }: { data: ScheduleData; date: string; nights: PageNight[]; today: boolean; past: boolean; onAdd: (date: string) => void }) {
  const add = data.can.manage && !past;
  const empty = nights.length === 0;
  // The spec's day: today has a solid indigo border; an empty day is darker, with a dashed + filling it.
  const ring = today ? "border-[1.5px] border-indigo-600" : "border border-line";
  return (
    <li className={`flex min-h-[196px] flex-col gap-1.5 rounded-xl p-2 ${ring} ${empty ? "min-w-14 flex-[1_1_0%] bg-[#0f0f12]" : "min-w-[150px] flex-[3_1_0%] bg-surface"} @min-[1098px]/week:flex-[1_1_0%]`}>
      <div className="flex min-h-6 items-center gap-1">
        <span className="flex min-w-0 grow flex-wrap items-baseline gap-x-1 text-xs">
          <span className={`font-semibold whitespace-nowrap ${today ? "text-indigo-300" : "text-zinc-300"}`}>{today ? C.today : shortDay(date)}</span>
          <span className="whitespace-nowrap text-muted">{monthDay(date)}</span>
        </span>
        {add && !empty && (
          <button type="button" onClick={() => onAdd(date)} aria-label={C.addOn(dateLabel(date))} className="-m-2.5 inline-flex size-11 shrink-0 items-center justify-center">
            <span aria-hidden="true" className="inline-flex size-6 items-center justify-center rounded-md border border-line-strong text-[15px] leading-none text-muted hover:bg-zinc-800">
              +
            </span>
          </button>
        )}
      </div>
      {nights.map((n) => (
        <NightBlock key={n.id} data={data} night={n} />
      ))}
      {empty && add && (
        <button type="button" onClick={() => onAdd(date)} aria-label={C.addOn(dateLabel(date))} className="flex min-h-11 w-full grow items-center justify-center rounded-[9px] border border-dashed border-line text-xl text-zinc-600 hover:bg-zinc-900">
          <span aria-hidden="true">+</span>
        </button>
      )}
    </li>
  );
}

/** On a raid that came from an earlier night: "Cont'd", and where there's room "from Wed", then its bosses. Nothing on the night it came from. */
function FromMark({ raid, zone }: { raid: PageRaid; zone: string }) {
  if (!raid.movedFrom || !raid.here || raid.cancelled) return null;
  const day = weekdayOf(raid.movedFrom, zone, "short");
  return (
    <span className="truncate text-[11px] leading-4 text-zinc-300">
      <span aria-hidden="true">
        {raid.before ? C.contd : C.moved}
        <span className="hidden @min-[140px]:inline">{C.from(day)}</span>
      </span>
      <span className="sr-only">{subFrom(raid, zone)}</span>
      {raid.before !== null && raid.bosses !== null && <span className="sr-only @min-[215px]:not-sr-only">{` · ${S.result.bosses(raid.before, raid.bosses)}`}</span>}
    </span>
  );
}

/** A night's card in the calendar: its time (the link to the night), a chip per raid, its bar and count. */
function NightBlock({ data, night }: { data: ScheduleData; night: PageNight }) {
  const off = night.kind === "OFF_NIGHT";
  const expects = !night.cancelled && night.raids.some((r) => !r.cancelled);
  return (
    <div className={`@container flex min-w-0 flex-col gap-[5px] rounded-[9px] border p-2 ${off ? "border-accent-line bg-accent-soft" : "border-line-strong bg-[#1f1f23]"} ${night.cancelled ? "opacity-75" : ""}`}>
      <Link to={PAGES.night} search={{ id: night.id }} className={`text-[13px] font-semibold hover:text-indigo-200 ${night.cancelled ? "text-muted line-through" : ""}`}>
        <Range startsAt={night.startsAt} endsAt={night.endsAt} zone={data.timezone} withZone={false} />
      </Link>
      {night.cancelled && (
        <span className="flex flex-wrap gap-1">
          <Tag tone="muted">{S.cancelledTag}</Tag>
        </span>
      )}
      {night.raids.map((r) => {
        const result = resultNight(r, night, data.can.manage);
        return (
        <div
          key={r.id}
          className={`${result ? resultRow : ""} flex min-w-0 items-center gap-1.5 rounded-[7px] border py-1 pr-1.5 pl-0.5 ${off ? "border-accent-line bg-[#262262]" : "border-line-strong bg-zinc-800"}`}
        >
          <span aria-hidden="true" className={`inline-flex size-[22px] shrink-0 items-center justify-center rounded-md text-[10px] font-bold ${sizeTile(r.size, r.cancelled)}`}>
            {r.size}
          </span>
          <span className="flex min-w-0 flex-col">
            <span className={`truncate text-xs ${r.cancelled ? "text-zinc-400 line-through" : ""}`}>
              <ResultLink raid={r} night={result} zone={data.timezone}>
                {raidTitle(r)}
                <span className="sr-only"> ({r.size})</span>
              </ResultLink>
            </span>
            <FromMark raid={r} zone={data.timezone} />
          </span>
        </div>
        );
      })}
      {expects && (
        <>
          <CountBar night={night} />
          <span className={`text-xs ${off ? "text-indigo-200" : "text-zinc-300"}`}>
            <PeopleCount night={night} />
          </span>
        </>
      )}
      {off && <span className="text-xs text-indigo-300">{S.offNightTag}</span>}
    </div>
  );
}

function CountBar({ night }: { night: PageNight }) {
  const off = night.kind === "OFF_NIGHT";
  const whole = wantedOn(night);
  const people = off ? night.counts.signedUp : night.counts.in;
  return (
    <progress
      value={Math.min(people, whole)}
      max={Math.max(whole, 1)}
      aria-hidden="true"
      className={`h-1.5 w-full overflow-hidden rounded-full bg-zinc-800 [&::-webkit-progress-bar]:bg-zinc-800 ${off ? "[&::-moz-progress-bar]:bg-indigo-500 [&::-webkit-progress-value]:bg-indigo-500" : LEVEL_FILL[barLevel(people, whole)]}`}
    />
  );
}

/** Below 1024 px, or at any width when a week is too busy: a row of day tiles (radios), and the picked day's card under it. */
function PhoneWeek({ data, days, today, onAdd, always }: { data: ScheduleData; days: { date: string; nights: PageNight[] }[]; today: string; onAdd: (date: string) => void; always: boolean }) {
  // The spec opens on the next raid day, not on an empty today.
  const first = days.find((d) => d.nights.length !== 0 && d.date >= today) ?? days.find((d) => d.date === today) ?? days.find((d) => d.nights.length !== 0) ?? days[0]!;
  const [picked, setPicked] = useState(first.date);
  const day = days.find((d) => d.date === picked) ?? first;
  const name = `week-${days[0]!.date}`;
  return (
    <div className={`flex flex-col gap-3 ${always ? "" : "lg:hidden"}`}>
      <fieldset className="grid grid-cols-7 gap-1">
        <legend className="sr-only">{C.week(dateLabel(days[0]!.date))}</legend>
        {days.map((d) => {
          const off = d.nights.length !== 0 && d.nights.every((n) => n.kind === "OFF_NIGHT");
          return (
            <label
              key={d.date}
              className={`relative flex min-h-16 cursor-pointer flex-col items-center gap-1 rounded-lg border p-1 text-xs has-checked:bg-zinc-800 has-checked:ring-2 has-checked:ring-indigo-300 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-indigo-300 ${d.date === today ? "border-indigo-400" : off ? "border-accent-line bg-accent-soft" : "border-line"}`}
            >
              <input
                type="radio"
                name={name}
                aria-label={C.tile(dateLabel(d.date) + (d.date === today ? `, ${C.today}` : ""), raidsWords(d.nights))}
                className="absolute inset-0 m-0 size-full cursor-pointer appearance-none opacity-0"
                checked={picked === d.date}
                onChange={() => setPicked(d.date)}
              />
              <span aria-hidden="true" className="text-muted">
                {shortDay(d.date)}
              </span>
              <span aria-hidden="true" className="text-base font-semibold">
                {dayNumber(d.date)}
              </span>
              <span aria-hidden="true" className="flex flex-wrap justify-center gap-0.5">
                {d.nights.flatMap((n) =>
                  n.raids.map((r) => (
                    <span key={r.id} className={`rounded px-0.5 text-[10px] font-semibold text-white ${sizeTile(r.size)} ${n.kind === "OFF_NIGHT" ? "ring-1 ring-indigo-300" : ""}`}>
                      {r.size}
                    </span>
                  )),
                )}
              </span>
            </label>
          );
        })}
      </fieldset>
      <div aria-live="polite" className="flex flex-col gap-2">
        <p className="font-medium">{dateLabel(day.date)}</p>
        {day.nights.length === 0 ? (
          <p className="text-sm text-muted">{C.nothing}</p>
        ) : (
          day.nights.map((n) => (
            <div key={n.id} className="flex flex-col gap-2">
              <NightBlock data={data} night={n} />
              <Link to={PAGES.night} search={{ id: n.id }} className={buttonClass}>
                {S.openNight}
              </Link>
            </div>
          ))
        )}
        {data.can.manage && day.date.localeCompare(today) >= 0 && (
          <button type="button" className={ghostClass} onClick={() => onAdd(day.date)}>
            {C.addOnThisDay}
          </button>
        )}
      </div>
    </div>
  );
}
