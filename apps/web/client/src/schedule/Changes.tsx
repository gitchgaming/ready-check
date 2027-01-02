import { useId, useState, type FormEvent } from "react";
import { buttonClass, secondaryClass } from "../App.js";
import { Dialog, dialogFooter } from "../components/Dialog.js";
import { text } from "../text.js";
import { clockAt, comingDates, dateLabel, LENGTHS, localDate, localTime, moveNightCall, refusedCode, START_TIMES, zoneName, type NightKind, type NightWhen, type Sent } from "./api.js";

// The one night form: its day, time, length, and whether it's Mandatory or
// Optional. It edits a night (with its raids, call-outs and sign-ups) and
// makes a new one for a raid moved off its own. A night stays in its lockout,
// except a one-off Optional one. Core refuses an overlap or a night that has
// started, in words.

const D = text.night.dialog;
const fieldClass = "min-h-11 w-full rounded-md border border-line-strong bg-zinc-900 px-3 text-base text-zinc-100";

export type NightToChange = { id: string; kind: NightKind; startsAt: string; lengthMinutes: number; weekly: boolean; signedUp: number };

/** The lockout week's days (Tuesday to Monday), from its start. */
export function weekDaysOf(weekStart: string, zone: string): string[] {
  const first = localDate(weekStart, zone);
  const base = new Date(`${first}T12:00:00Z`).getTime();
  return Array.from({ length: 7 }, (_, i) => new Date(base + i * 86_400_000).toISOString().slice(0, 10));
}

/** The lockout's days that aren't over. */
export function daysLeft(weekDays: string[], zone: string): string[] {
  const today = localDate(new Date().toISOString(), zone);
  return weekDays.filter((d) => d.localeCompare(today) >= 0);
}

export function ChangeNightDialog({ night, zone, weekDays, onClose, onDone }: { night: NightToChange; zone: string; weekDays: string[]; onClose: () => void; onDone: (words: string) => void }) {
  const now = localTime(night.startsAt, zone);
  const start: NightWhen = { date: localDate(night.startsAt, zone), hour: now.hour, minute: now.minute, lengthMinutes: night.lengthMinutes, kind: night.kind };
  return (
    <NightForm
      title={D.edit}
      submit={D.save}
      start={start}
      days={night.kind === "OFF_NIGHT" && !night.weekly ? comingDates(zone) : daysLeft(weekDays, zone)}
      zone={zone}
      told={night.signedUp > 0}
      editing
      send={(when) => moveNightCall(night.id, when)}
      onClose={onClose}
      onDone={() => onDone(text.night.done.saved)}
    />
  );
}

interface Send {
  (when: NightWhen): Promise<Sent>;
}

/** "+ New night this lockout": on the first day left without a night, Optional to start. */
export function NewNightDialog({ zone, weekDays, taken, send, onClose, onDone }: { zone: string; weekDays: string[]; taken: string[]; send: Send; onClose: () => void; onDone: (when: NightWhen) => void }) {
  const days = daysLeft(weekDays, zone);
  const date = days.find((d, i) => i > 0 && !taken.includes(d)) ?? days[0]!;
  return <NightForm title={D.new} submit={D.add} start={{ date, hour: 20, minute: 0, lengthMinutes: 180, kind: "OFF_NIGHT" }} days={days} zone={zone} send={send} onClose={onClose} onDone={onDone} />;
}

function NightForm({
  title,
  submit,
  start,
  days,
  zone,
  told = false,
  editing = false,
  send,
  onClose,
  onDone,
}: {
  title: string;
  submit: string;
  start: NightWhen;
  days: string[];
  zone: string;
  /** Moving it tells those who signed up. */
  told?: boolean;
  editing?: boolean;
  send: Send;
  onClose: () => void;
  onDone: (when: NightWhen) => void;
}) {
  const [when, setWhen] = useState(start);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const ids = { day: useId(), starts: useId(), length: useId(), kind: useId() };
  const set = (change: Partial<NightWhen>) => setWhen((w) => ({ ...w, ...change }));
  const minutes = (hour: number, minute: number) => hour * 60 + minute;
  // A time or length set elsewhere that isn't on the lists is offered as it is, so saving never changes it unseen.
  const times = START_TIMES.some((t) => t.hour === start.hour && t.minute === start.minute) ? START_TIMES : [{ hour: start.hour, minute: start.minute }, ...START_TIMES];
  const lengths = LENGTHS.includes(start.lengthMinutes) ? LENGTHS : [start.lengthMinutes, ...LENGTHS];
  const moved = when.date !== start.date || when.hour !== start.hour || when.minute !== start.minute;
  const changed = !editing || moved || when.lengthMinutes !== start.lengthMinutes || when.kind !== start.kind;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !changed) return;
    setBusy(true);
    setProblem(undefined);
    const code = refusedCode(await send(when));
    setBusy(false);
    if (code) return setProblem(text.schedule.refusal(code));
    onDone(when);
  };

  return (
    <Dialog title={title} eyebrow={editing ? dateLabel(start.date) : undefined} onClose={onClose}>
      <form className="flex flex-col gap-4" onSubmit={(e) => void save(e)}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1.4fr_1fr_1fr]">
          <div className="flex flex-col gap-1 max-sm:col-span-2">
            <label htmlFor={ids.day} className="text-sm text-zinc-300">
              {D.dayLabel}
            </label>
            <select id={ids.day} className={fieldClass} value={when.date} onChange={(e) => set({ date: e.target.value })}>
              {days.map((d) => (
                <option key={d} value={d}>
                  {dateLabel(d)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.starts} className="text-sm text-zinc-300">
              {D.startsLabel(zoneName(zone))}
            </label>
            <select
              id={ids.starts}
              className={fieldClass}
              value={minutes(when.hour, when.minute)}
              onChange={(e) => set({ hour: Math.floor(Number(e.target.value) / 60), minute: Number(e.target.value) % 60 })}
            >
              {times.map((t) => (
                <option key={minutes(t.hour, t.minute)} value={minutes(t.hour, t.minute)}>
                  {clockAt(t.hour, t.minute)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.length} className="text-sm text-zinc-300">
              {D.lengthLabel}
            </label>
            <select id={ids.length} className={fieldClass} value={when.lengthMinutes} onChange={(e) => set({ lengthMinutes: Number(e.target.value) })}>
              {lengths.map((m) => (
                <option key={m} value={m}>
                  {text.schedule.length(m)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <fieldset className="flex flex-col items-start gap-1">
          <legend className="mb-1 text-sm text-zinc-300">{D.attendance}</legend>
          <div className="flex overflow-hidden rounded-[10px] border border-line-strong">
            {(["MANDATORY", "OFF_NIGHT"] as const).map((k) => (
              <label
                key={k}
                className="relative flex min-h-11 cursor-pointer items-center px-3.5 text-sm font-medium text-muted not-first:border-l not-first:border-line-strong has-checked:bg-indigo-900 has-checked:font-semibold has-checked:text-zinc-50 has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-indigo-300"
              >
                <input type="radio" name={ids.kind} className="absolute inset-0 m-0 size-full cursor-pointer appearance-none opacity-0" checked={when.kind === k} onChange={() => set({ kind: k })} />
                {k === "MANDATORY" ? D.mandatory : D.optional}
              </label>
            ))}
          </div>
        </fieldset>
        {told && moved && when.kind === "OFF_NIGHT" && <p className="text-sm text-muted">{D.told}</p>}
        {problem && (
          <p role="alert" className="text-red-300">
            {problem}
          </p>
        )}
        <div className={dialogFooter}>
          <button type="button" className={secondaryClass} onClick={onClose}>
            {D.cancel}
          </button>
          <button type="submit" className={buttonClass} aria-disabled={busy || !changed}>
            {submit}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
