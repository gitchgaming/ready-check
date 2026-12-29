import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ghostClass } from "../App.js";
import { PAGES } from "../pages.js";
import { text } from "../text.js";
import { clockOf, dateLabel, localDate, shortDate, weekdayOf, zoneName, type PageNight, type ScheduleData } from "./api.js";
import { weekDaysOf } from "./Changes.js";
import { RaidTile, Range, sizeTile, Tag } from "./parts.js";

// The Schedule's calendar: each lockout week as a row of its 7 days,
// Tuesday to Monday. From 1024 px a day with raids is a wide column (never
// under 150 px) holding a card per night and a card per raid, and an empty
// day a narrow dashed + (never under 56 px) that opens Add raid on that
// date. Below that, each week is a row of day tiles, and the picked day's
// card shows under it. Today has an indigo border; off-night raids are
// indigo. No dragging: a night changes on its own page. If any week shown
// can't give each raid day 150 px and each empty day 56 px, every week shows
// as day tiles at every width, so the two formats never mix.

const S = text.schedule;
const C = S.calendar;

const dayNumber = (date: string) => Number(date.slice(8, 10));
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
  useEffect(() => {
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

export function CalendarWeeks({ data, onAdd }: { data: ScheduleData; onAdd: (date: string) => void }) {
  const zone = data.timezone;
  const today = localDate(new Date().toISOString(), zone);
  const heading = (weekStart: string) => S.weekHeading(shortDate(weekStart, zone), `${weekdayOf(weekStart, zone)} ${clockOf(weekStart, zone)} ${zoneName(zone)}`);
  const weeks = data.weeks.map((week) => ({
    weekStart: week.weekStart,
    days: weekDaysOf(week.weekStart, zone).map((date) => ({ date, nights: week.nights.filter((n) => localDate(n.startsAt, zone) === date) })),
  }));
  const need = Math.max(0, ...weeks.map((w) => weekWidth(w.days.filter((d) => d.nights.length !== 0).length)));
  const { ref, busy } = useTooBusy(need);
  return (
    <div ref={ref} className="flex flex-col gap-6" data-calendar={busy ? "tiles" : "columns"}>
      {weeks.map(({ weekStart, days }) => (
        <section key={weekStart} aria-label={heading(weekStart)} className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">{heading(weekStart)}</h3>
          {!busy && (
            <ol className="hidden gap-2 lg:flex">
              {days.map((d) => (
                <DesktopDay key={d.date} data={data} date={d.date} nights={d.nights} today={d.date === today} past={d.date.localeCompare(today) < 0} onAdd={onAdd} />
              ))}
            </ol>
          )}
          <PhoneWeek data={data} days={days} today={today} onAdd={onAdd} always={busy} />
        </section>
      ))}
    </div>
  );
}

function DesktopDay({ data, date, nights, today, past, onAdd }: { data: ScheduleData; date: string; nights: PageNight[]; today: boolean; past: boolean; onAdd: (date: string) => void }) {
  const add = data.can.manage && !past;
  const ring = today ? "border-indigo-400" : "border-line";
  if (nights.length === 0)
    return (
      <li className={`flex min-h-40 min-w-14 flex-[1_1_0%] flex-col items-center gap-2 rounded-xl border border-dashed p-2 ${ring}`}>
        <span className="text-center text-xs text-muted">
          {shortDay(date)}
          <br />
          {dayNumber(date)}
        </span>
        {add && (
          <button type="button" onClick={() => onAdd(date)} aria-label={C.addOn(dateLabel(date))} className="flex min-h-11 w-full flex-1 items-center justify-center rounded-lg text-2xl text-muted hover:bg-zinc-800">
            <span aria-hidden="true">+</span>
          </button>
        )}
      </li>
    );
  return (
    <li className={`flex min-w-[150px] flex-[3_1_0%] flex-col gap-2 rounded-xl border p-2 ${ring}`}>
      <div className="flex items-center justify-between gap-1">
        <span className="text-sm font-semibold">
          {`${shortDay(date)} ${dayNumber(date)}`}
          {today && <span className="ml-2 text-xs font-medium text-indigo-300">{C.today}</span>}
        </span>
        {add && (
          <button type="button" onClick={() => onAdd(date)} aria-label={C.addOn(dateLabel(date))} className="inline-flex size-11 items-center justify-center rounded-md text-lg text-muted hover:bg-zinc-800">
            <span aria-hidden="true">+</span>
          </button>
        )}
      </div>
      {nights.map((n) => (
        <NightBlock key={n.id} data={data} night={n} />
      ))}
    </li>
  );
}

/** A night's card in the calendar: its range, then a card per raid, its counts, and Open night. */
function NightBlock({ data, night }: { data: ScheduleData; night: PageNight }) {
  const off = night.kind === "OFF_NIGHT";
  const expects = !night.cancelled && night.raids.some((r) => !r.cancelled);
  return (
    <div className={`flex flex-col gap-2 rounded-lg border p-2 ${off ? "border-accent-line bg-accent-soft" : "border-line bg-surface"} ${night.cancelled ? "opacity-75" : ""}`}>
      <span className={`text-sm font-medium ${night.cancelled ? "text-muted line-through" : ""}`}>
        <Range startsAt={night.startsAt} endsAt={night.endsAt} zone={data.timezone} />
      </span>
      {(off || night.cancelled) && <span className="flex flex-wrap gap-1">{night.cancelled ? <Tag tone="muted">{S.cancelledTag}</Tag> : <Tag tone="off">{S.offNightTag}</Tag>}</span>}
      {night.raids.map((r) => (
        <div key={r.id} className={`flex items-start gap-2 rounded-md border border-line bg-zinc-900 p-2 ${r.cancelled ? "text-muted line-through" : ""}`}>
          <RaidTile raid={r} small />
          <span className="min-w-0 break-words text-sm">{r.title ?? `${r.name} (${r.size})`}</span>
        </div>
      ))}
      {expects && (
        <>
          <CountBar night={night} />
          <span className="text-xs text-zinc-300">{off ? S.signedUp(night.counts.signedUp) : S.counts(night.counts.in, night.counts.out)}</span>
        </>
      )}
      <Link to={PAGES.night} search={{ id: night.id }} className={`${ghostClass} text-sm`}>
        {S.openNight}
      </Link>
    </div>
  );
}

function CountBar({ night }: { night: PageNight }) {
  const off = night.kind === "OFF_NIGHT";
  const whole = night.counts.in + night.counts.out;
  return (
    <progress
      value={off ? Math.min(night.counts.signedUp, whole || night.counts.signedUp) : night.counts.in}
      max={Math.max(whole, off ? night.counts.signedUp : 1, 1)}
      aria-hidden="true"
      className={`h-1.5 w-full overflow-hidden rounded-full bg-zinc-800 [&::-webkit-progress-bar]:bg-zinc-800 ${off ? "[&::-moz-progress-bar]:bg-indigo-500 [&::-webkit-progress-value]:bg-indigo-500" : "[&::-moz-progress-bar]:bg-green-500 [&::-webkit-progress-value]:bg-green-500"}`}
    />
  );
}

/** Below 1024 px, or at any width when a week is too busy: a row of day tiles (radios), and the picked day's card under it. */
function PhoneWeek({ data, days, today, onAdd, always }: { data: ScheduleData; days: { date: string; nights: PageNight[] }[]; today: string; onAdd: (date: string) => void; always: boolean }) {
  const first = days.find((d) => d.date === today) ?? days.find((d) => d.nights.length !== 0) ?? days[0]!;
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
        {day.nights.length === 0 ? <p className="text-sm text-muted">{C.nothing}</p> : day.nights.map((n) => <NightBlock key={n.id} data={data} night={n} />)}
        {data.can.manage && day.date.localeCompare(today) >= 0 && (
          <button type="button" className={ghostClass} onClick={() => onAdd(day.date)}>
            {C.addOnThisDay}
          </button>
        )}
      </div>
    </div>
  );
}
