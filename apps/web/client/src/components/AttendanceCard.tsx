import { useId } from "react";
import { text } from "../text.js";
import { shortDate } from "../schedule/api.js";
import type { AttendanceData, NightState } from "./attendance.js";

// The attendance card (officers only; never sent to a Raider): the last four
// lockout weeks as tiles and a strip of raid nights, one state each, then one
// line since joining. An Optional night is there only as a counted no-show:
// NS with a dashed edge, and its words say so. Each square's date is the
// month over the day, so every square is the same height (UX). Sat out waits for published lineups.

const T = text.attendance;
/** A square's date: the month over the day, so none wraps on its own. */
export function NightDate({ iso, zone }: { iso: string; zone: string }) {
  const [month, day] = shortDate(iso, zone).split(" ");
  return (
    <span aria-hidden="true" className="flex flex-col items-center text-[11px] leading-tight text-muted">
      <span>{month}</span>
      <span>{day}</span>
    </span>
  );
}

const SQUARE: Record<NightState, string> = {
  THERE: "border-[#1d3d27] bg-[#0f2e1a] text-green-300",
  CALLED_OUT: "border-line-strong bg-zinc-800 text-zinc-300",
  NO_SHOW: "border-red-500 bg-[#3a1012] text-red-200",
  EXCUSED: "border-[#4a3510] bg-[#2a1f0a] text-orange-300",
};

export function AttendanceCard({ data, zone, heading = T.heading }: { data: AttendanceData; zone: string; heading?: string }) {
  const titleId = useId();
  const held = data.nights.length;
  const tiles: { label: string; value: string; danger?: boolean }[] = [
    { label: T.wasThere, value: T.of(data.there, held) },
    { label: T.calledOut, value: String(data.calledOut) },
    { label: T.noShows, value: String(data.noShows), danger: data.noShows > 0 },
    { label: T.excused, value: String(data.excused) },
    { label: T.showedUp, value: T.percent(data.showedUp) },
  ];
  // The spec's card: the tag says who sees it, six tiles three a row (five until Sat out), the strip with each night's date.
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-[14px] border border-line bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={titleId} className="text-[15px] font-semibold">
          {heading}
        </h3>
        <span className="text-xs font-semibold text-indigo-300">{T.tag}</span>
      </div>
      <dl className="grid grid-cols-3 gap-2">
        {tiles.map((t) => (
          <div key={t.label} className={`flex min-w-0 flex-col-reverse gap-0.5 rounded-[10px] border p-2.5 ${t.danger ? "border-red-500 bg-[#3a1012] text-red-200" : "border-line bg-ground"}`}>
            <dt className="text-xs text-muted">{t.label}</dt>
            <dd className="text-xl font-bold">{t.value}</dd>
          </div>
        ))}
      </dl>
      {held === 0 && <p className="text-sm text-muted">{T.noNights}</p>}
      {held !== 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-muted" aria-hidden="true">
            {T.stripLabel}
          </span>
          <ol aria-label={T.stripLabel} className="grid grid-cols-8 gap-1">
            {data.nights.map((n) => (
              <li key={n.id} aria-label={T.square(shortDate(n.startsAt, zone), n.kind === "OFF_NIGHT" ? T.optionalNoShow : (T.states[n.state] ?? n.state))} className={`flex flex-col items-center gap-[3px] rounded-lg border py-1.5 ${SQUARE[n.state]} ${n.kind === "OFF_NIGHT" ? "border-dashed" : ""}`}>
                <NightDate iso={n.startsAt} zone={zone} />
                <span aria-hidden="true" className="text-[11px] font-bold">
                  {T.short[n.state]}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {held !== 0 && <p className="text-xs text-muted">{T.legend}</p>}
      <p className="text-xs text-muted">
        {T.sinceLine(T.since(data.since.showedUp, data.since.nights, shortDate(data.since.from, zone)))}
      </p>
    </section>
  );
}
