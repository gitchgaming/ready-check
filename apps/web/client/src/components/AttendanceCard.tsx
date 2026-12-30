import { useId } from "react";
import { text } from "../text.js";
import { shortDate } from "../schedule/api.js";
import type { AttendanceData, NightState } from "./attendance.js";

// The attendance card (officers only; never sent to a Raider): the last four
// lockout weeks as tiles and a strip of raid nights, one state each, then one
// line since joining. Sat out counts instances (lineups.ts).

const T = text.attendance;
const SQUARE: Record<NightState, string> = {
  THERE: "border-green-600 bg-green-950 text-green-200",
  SAT: "border-sky-600 bg-sky-950 text-sky-200",
  CALLED_OUT: "border-amber-600 bg-amber-950 text-amber-200",
  NO_SHOW: "border-red-500 bg-red-700 text-white",
  EXCUSED: "border-line-strong bg-zinc-800 text-zinc-200",
};

const tileTone = (t: { danger?: boolean; warn?: boolean }) => {
  if (t.danger) return "border-red-500 bg-red-950/60";
  if (t.warn) return "border-amber-600 bg-amber-950/60";
  return "border-line bg-zinc-900";
};

export function AttendanceCard({ data, zone, heading = T.heading }: { data: AttendanceData; zone: string; heading?: string }) {
  const titleId = useId();
  const held = data.nights.length;
  const tiles: { label: string; value: string; danger?: boolean; warn?: boolean }[] = [
    { label: T.wasThere, value: T.of(data.there, held) },
    { label: T.calledOut, value: String(data.calledOut) },
    { label: T.noShows, value: String(data.noShows), danger: data.noShows > 0 },
    { label: T.satOut, value: String(data.sits ?? 0), warn: (data.sits ?? 0) >= 2 },
    { label: T.excused, value: String(data.excused) },
    { label: T.showedUp, value: T.percent(data.showedUp) },
  ];
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={titleId} className="text-lg font-semibold">
          {heading}
        </h3>
        <span className="text-sm text-muted">{T.window}</span>
      </div>
      <p className="text-sm text-muted">{T.officersOnly}</p>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {tiles.map((t) => (
          <div key={t.label} className={`flex flex-col gap-1 rounded-lg border p-3 ${tileTone(t)}`}>
            <dt className="text-sm text-muted">{t.label}</dt>
            <dd className="text-2xl font-semibold">{t.value}</dd>
          </div>
        ))}
      </dl>
      {held === 0 && <p className="text-sm text-muted">{T.noNights}</p>}
      {held !== 0 && (
        <ol aria-label={T.stripLabel} className="flex flex-wrap gap-1.5">
          {data.nights.map((n) => (
            <li
              key={n.id}
              aria-label={T.square(shortDate(n.startsAt, zone), T.states[n.state] ?? n.state)}
              className={`flex size-10 items-center justify-center rounded-md border text-xs font-semibold ${SQUARE[n.state]}`}
            >
              <span aria-hidden="true">{T.short[n.state]}</span>
            </li>
          ))}
        </ol>
      )}
      <p className="text-sm text-zinc-300">{T.since(data.since.showedUp, data.since.nights, shortDate(data.since.from, zone))}</p>
    </section>
  );
}
