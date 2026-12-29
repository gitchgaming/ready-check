import { useId, useState, type FormEvent } from "react";
import { buttonClass, secondaryClass } from "../App.js";
import { Chip } from "../components/Chip.js";
import { Dialog } from "../components/Dialog.js";
import { text } from "../text.js";
import {
  addRaidCall,
  clockAt,
  comingDates,
  dateLabel,
  endClock,
  LENGTH_DEFAULT,
  LENGTHS,
  localDate,
  localTime,
  rangeOf,
  refusedCode,
  START_TIMES,
  zoneName,
  type NightKind,
  type ScheduleData,
} from "./api.js";

// Add raid: step 1 picks the kind (two large cards as radios), step 2 the
// details. A night's "Add a raid to this night" opens step 2 with its kind
// and date. A mandatory raid on a day with a raid night joins it, at its
// time and length; anywhere else it's a night of its own.

const A = text.schedule.add;
const fieldClass = "min-h-11 w-full rounded-md border border-line-strong bg-zinc-900 px-3 text-base text-zinc-100";
const cardClass =
  "relative flex min-h-36 flex-col gap-2 rounded-xl border-2 border-line-strong bg-zinc-900 p-4 text-left has-checked:border-indigo-400 has-checked:bg-accent-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-indigo-300";

export type AddStart = { kind?: NightKind; date?: string };

export function AddRaidDialog({ data, start, onClose, onDone }: { data: ScheduleData; start: AddStart; onClose: () => void; onDone: (words: string) => void }) {
  const zone = data.timezone;
  const zoneShortName = zoneName(zone);
  const dates = comingDates(zone);
  const [step, setStep] = useState<1 | 2>(start.kind ? 2 : 1);
  const [kind, setKind] = useState<NightKind | undefined>(start.kind);
  const [date, setDate] = useState(start.date && dates.includes(start.date) ? start.date : dates[1] ?? dates[0]!);
  const [time, setTime] = useState(40); // 8:00 PM
  const [length, setLength] = useState(LENGTH_DEFAULT);
  const [instance, setInstance] = useState<string>();
  const [title, setTitle] = useState("");
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const ids = { kind: useId(), raid: useId(), date: useId(), starts: useId(), length: useId(), title: useId(), titleHint: useId(), ends: useId() };

  // The raid night already on that date, which a mandatory raid joins.
  const joins =
    kind === "MANDATORY"
      ? data.weeks.flatMap((w) => w.nights).find((n) => n.kind === "MANDATORY" && !n.cancelled && !n.started && localDate(n.startsAt, zone) === date)
      : undefined;
  const at = joins ? localTime(joins.startsAt, zone) : START_TIMES[time]!;
  const lengthNow = joins ? joins.lengthMinutes : length;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !kind) return;
    if (!instance) return setProblem(A.pickRaid);
    setBusy(true);
    setProblem(undefined);
    const result = await addRaidCall(data.teamId, {
      kind,
      date,
      hour: at.hour,
      minute: at.minute,
      lengthMinutes: lengthNow,
      instance,
      ...(title.trim() ? { title: title.trim() } : {}),
    });
    setBusy(false);
    const code = refusedCode(result);
    if (code) return setProblem(text.schedule.refusal(code));
    const raid = data.instances.find((i) => i.code === instance);
    onDone(text.schedule.done.added(raid ? `${raid.name} (${raid.size})` : "", dateLabel(date)));
  };

  return (
    <Dialog title={A.title} eyebrow={A.stepOf(step)} onClose={onClose}>
      {step === 1 ? (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (kind) setStep(2);
          }}
        >
          <fieldset className="flex flex-col gap-3">
            <legend id={ids.kind} className="mb-2 text-lg font-semibold">
              {A.kindQuestion}
            </legend>
            <div className="grid grid-cols-2 gap-3">
              {(["MANDATORY", "OFF_NIGHT"] as const).map((k) => (
                <label key={k} className={cardClass}>
                  <input
                    type="radio"
                    name={ids.kind}
                    className="absolute inset-0 m-0 size-full cursor-pointer appearance-none rounded-xl opacity-0"
                    checked={kind === k}
                    onChange={() => setKind(k)}
                  />
                  <span className="text-lg font-semibold">{k === "MANDATORY" ? A.mandatory : A.offNight}</span>
                  <span className="text-sm text-zinc-300">{k === "MANDATORY" ? A.mandatoryWhat : A.offNightWhat}</span>
                  <span className={`mt-auto text-sm font-medium ${k === "MANDATORY" ? "text-green-300" : "text-indigo-200"}`}>
                    {k === "MANDATORY" ? A.mandatoryCounts : A.offNightCounts}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={secondaryClass} onClick={onClose}>
              {A.cancel}
            </button>
            <button type="submit" className={buttonClass} aria-disabled={!kind}>
              {A.continue}
            </button>
          </div>
        </form>
      ) : (
        <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm text-zinc-300">{A.raidLabel}</legend>
            <div className="flex flex-wrap gap-2">
              {data.instances.map((i) => (
                <Chip key={i.code} type="radio" name={ids.raid} checked={instance === i.code} onChange={() => setInstance(i.code)} label={`${i.name} (${i.size})`} />
              ))}
            </div>
          </fieldset>
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.date} className="text-sm text-zinc-300">
              {A.dateLabel}
            </label>
            <select id={ids.date} className={fieldClass} value={date} onChange={(e) => setDate(e.target.value)}>
              {dates.map((d) => (
                <option key={d} value={d}>
                  {dateLabel(d)}
                </option>
              ))}
            </select>
          </div>
          {joins ? (
            <p className="rounded-md border border-line-strong p-3 text-sm text-zinc-200">
              {A.noteJoin(`${dateLabel(date)} · ${rangeOf(joins.startsAt, joins.endsAt, zone)} ${zoneShortName}`)}
            </p>
          ) : (
            <div className="flex flex-col gap-1">
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label htmlFor={ids.starts} className="text-sm text-zinc-300">
                    {A.startsLabel(zoneShortName)}
                  </label>
                  <select id={ids.starts} aria-describedby={ids.ends} className={fieldClass} value={time} onChange={(e) => setTime(Number(e.target.value))}>
                    {START_TIMES.map((t, i) => (
                      <option key={i} value={i}>
                        {clockAt(t.hour, t.minute)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor={ids.length} className="text-sm text-zinc-300">
                    {A.lengthLabel}
                  </label>
                  <select id={ids.length} aria-describedby={ids.ends} className={fieldClass} value={length} onChange={(e) => setLength(Number(e.target.value))}>
                    {LENGTHS.map((m) => (
                      <option key={m} value={m}>
                        {text.schedule.length(m)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <p id={ids.ends} className="text-sm text-muted">
                {A.endsAt(endClock(at.hour, at.minute, lengthNow), zoneShortName)}
              </p>
            </div>
          )}
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.title} className="text-sm text-zinc-300">
              {A.titleLabel}
            </label>
            <input id={ids.title} className={fieldClass} maxLength={40} value={title} aria-describedby={ids.titleHint} onChange={(e) => setTitle(e.target.value)} />
            <p id={ids.titleHint} className="text-sm text-muted">
              {A.titleHint}
            </p>
          </div>
          <p className="text-sm text-zinc-300">{kind === "MANDATORY" ? A.noteMandatory : A.noteOffNight}</p>
          {problem && (
            <p role="alert" className="text-red-300">
              {problem}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={secondaryClass} onClick={() => (start.kind ? onClose() : setStep(1))}>
              {start.kind ? A.cancel : A.back}
            </button>
            <button type="submit" className={buttonClass} aria-disabled={busy}>
              {kind === "MANDATORY" ? A.submitMandatory : A.submitOffNight}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
