import { useId, useState, type FormEvent } from "react";
import { buttonClass, secondaryClass } from "../App.js";
import { Dialog } from "../components/Dialog.js";
import { text } from "../text.js";
import {
  clockAt,
  dateLabel,
  LENGTHS,
  localDate,
  localTime,
  comingDates,
  moveNightCall,
  rangeAt,
  refusedCode,
  START_TIMES,
  zoneName,
  type NightKind,
} from "./api.js";

// Changing one night: Change day or time, a whole night with its raids,
// call-outs and sign-ups. A raid night stays in its lockout week; an
// off-night raid may move to any coming day. Core refuses an overlap or a
// night that has started, in words. Single raids don't move in the first
// release.

const D = text.night.dialog;
const fieldClass = "min-h-11 w-full rounded-md border border-line-strong bg-zinc-900 px-3 text-base text-zinc-100";

export type NightToChange = { id: string; kind: NightKind; startsAt: string; lengthMinutes: number };

/** The lockout week's days (Tuesday to Monday), from its start. */
export function weekDaysOf(weekStart: string, zone: string): string[] {
  const first = localDate(weekStart, zone);
  const base = new Date(`${first}T12:00:00Z`).getTime();
  return Array.from({ length: 7 }, (_, i) => new Date(base + i * 86_400_000).toISOString().slice(0, 10));
}

export function ChangeNightDialog({
  night,
  zone,
  weekDays,
  onClose,
  onDone,
}: {
  night: NightToChange;
  zone: string;
  weekDays: string[];
  onClose: () => void;
  onDone: (words: string) => void;
}) {
  const off = night.kind === "OFF_NIGHT";
  const today = localDate(new Date().toISOString(), zone);
  const days = off ? comingDates(zone) : weekDays.filter((d) => d.localeCompare(today) >= 0);
  const now = localTime(night.startsAt, zone);
  const startIndex = START_TIMES.findIndex((t) => t.hour === now.hour && t.minute === now.minute);
  const [date, setDate] = useState(localDate(night.startsAt, zone));
  const [time, setTime] = useState(startIndex === -1 ? 40 : startIndex);
  const [length, setLength] = useState(LENGTHS.includes(night.lengthMinutes) ? night.lengthMinutes : 180);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const ids = { day: useId(), dayHint: useId(), starts: useId(), length: useId() };
  const at = START_TIMES[time]!;
  const zoneShortName = zoneName(zone);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(undefined);
    const result = await moveNightCall(night.id, { date, hour: at.hour, minute: at.minute, lengthMinutes: length });
    setBusy(false);
    const code = refusedCode(result);
    if (code) return setProblem(text.schedule.refusal(code));
    onDone(text.night.done.moved);
  };

  return (
    <Dialog title={off ? D.titleOff : D.title} onClose={onClose}>
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
        <div className="flex flex-col gap-1">
          <label htmlFor={ids.day} className="text-sm text-zinc-300">
            {D.dayLabel}
          </label>
          <select id={ids.day} aria-describedby={ids.dayHint} className={fieldClass} value={date} onChange={(e) => setDate(e.target.value)}>
            {days.map((d) => (
              <option key={d} value={d}>
                {dateLabel(d)}
              </option>
            ))}
          </select>
          <p id={ids.dayHint} className="text-sm text-muted">
            {off ? D.dayHintOff : D.dayHint}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.starts} className="text-sm text-zinc-300">
              {D.startsLabel(zoneShortName)}
            </label>
            <select id={ids.starts} className={fieldClass} value={time} onChange={(e) => setTime(Number(e.target.value))}>
              {START_TIMES.map((t, i) => (
                <option key={i} value={i}>
                  {clockAt(t.hour, t.minute)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.length} className="text-sm text-zinc-300">
              {D.lengthLabel}
            </label>
            <select id={ids.length} className={fieldClass} value={length} onChange={(e) => setLength(Number(e.target.value))}>
              {LENGTHS.map((m) => (
                <option key={m} value={m}>
                  {text.schedule.length(m)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="rounded-md border border-accent-line bg-accent-soft p-3 font-medium text-indigo-100" aria-live="polite">
          {D.becomes(dateLabel(date), rangeAt(at.hour, at.minute, length), zoneShortName)}
        </p>
        {off ? (
          <p className="text-sm text-zinc-300">{D.told}</p>
        ) : (
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-zinc-300">
            <li>{D.thisWeek}</li>
            <li>{D.carry}</li>
            <li>{D.nobody}</li>
          </ul>
        )}
        {problem && (
          <p role="alert" className="text-red-300">
            {problem}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={secondaryClass} onClick={onClose}>
            {D.cancel}
          </button>
          <button type="submit" className={buttonClass} aria-disabled={busy}>
            {D.save}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
