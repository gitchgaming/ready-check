import { useId, useState, type FormEvent } from "react";
import { buttonClass, secondaryClass } from "../App.js";
import { Chip } from "../components/Chip.js";
import { Dialog, dialogFooter } from "../components/Dialog.js";
import { sizeTile } from "./parts.js";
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
  type PageNight,
  type ScheduleData,
} from "./api.js";

// Add raid: step 1 picks the kind (two large cards as radios), step 2 the
// details. A night's "Add a raid to this night" opens step 2 on that night. A
// Mandatory raid on a day with a Mandatory night joins it, at its time and
// length, and any raid joins the night at exactly its time, whichever kind
// that is; anywhere else it's a night of its own. The form says which.

const A = text.schedule.add;
const fieldClass = "min-h-11 w-full rounded-md border border-line-strong bg-zinc-900 px-3 text-base text-zinc-100";
const cardClass =
  "relative flex min-h-44 flex-col gap-2 rounded-xl border-2 border-line-strong bg-zinc-900 p-4 text-left has-checked:border-indigo-400 has-checked:bg-accent-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-indigo-300";

/** The kind cards' icon tiles: a calendar for Mandatory, a moon for Optional. */
function KindIcon({ kind }: { kind: NightKind }) {
  const mandatory = kind === "MANDATORY";
  return (
    <span aria-hidden="true" className={`inline-flex size-10 items-center justify-center rounded-[10px] ${mandatory ? "bg-green-900 text-green-300" : "bg-indigo-950 text-indigo-300"}`}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d={mandatory ? "M4 6h16v14H4zM4 10h16M8 3v5M16 3v5M9 15l2 2 4-4" : "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"} />
      </svg>
    </span>
  );
}

export type AddStart = { night?: PageNight; date?: string };

export function AddRaidDialog({ data, start, onClose, onDone }: { data: ScheduleData; start: AddStart; onClose: () => void; onDone: (words: string) => void }) {
  const zone = data.timezone;
  const zoneShortName = zoneName(zone);
  const dates = comingDates(zone);
  const [step, setStep] = useState<1 | 2>(start.night ? 2 : 1);
  // Mandatory starts picked, as the spec shows, so Continue is never greyed out.
  const [kind, setKind] = useState<NightKind>(start.night?.kind ?? "MANDATORY");
  const startDate = start.night ? localDate(start.night.startsAt, zone) : start.date;
  const [date, setDate] = useState(startDate && dates.includes(startDate) ? startDate : dates[1] ?? dates[0]!);
  const [time, setTime] = useState(40); // 8:00 PM
  const [length, setLength] = useState(LENGTH_DEFAULT);
  const [instance, setInstance] = useState<string>();
  const [title, setTitle] = useState("");
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const ids = { kind: useId(), raid: useId(), date: useId(), starts: useId(), length: useId(), title: useId(), titleHint: useId(), ends: useId() };

  // The night it joins by its day: the one it was opened on, or a Mandatory raid's Mandatory night.
  const thatDay = data.weeks.flatMap((w) => w.nights).filter((n) => !n.cancelled && !n.started && localDate(n.startsAt, zone) === date);
  const joins = thatDay.find((n) => n.id === start.night?.id) ?? (kind === "MANDATORY" ? thatDay.find((n) => n.kind === "MANDATORY") : undefined);
  const at = joins ? localTime(joins.startsAt, zone) : START_TIMES[time]!;
  const joinsIndex = joins ? START_TIMES.findIndex((t) => t.hour === at.hour && t.minute === at.minute) : -1;
  // Any other night at exactly its time takes it too, as core does.
  const joined =
    joins ??
    thatDay.find((n) => {
      const t = localTime(n.startsAt, zone);
      return t.hour === at.hour && t.minute === at.minute;
    });
  // The name it gets with no title: the next number among that lockout's untitled raids of its kind.
  const picked = data.instances.find((i) => i.code === instance);
  const weekLater = (iso: string) => new Date(Date.parse(iso) + 7 * 86_400_000).toISOString();
  const lockout = data.weeks.find((w) => date >= localDate(w.weekStart, zone) && localDate(weekLater(w.weekStart), zone) > date);
  const sameKind = lockout?.raids.filter((r) => r.kind === picked?.name && !r.title).length ?? 0;
  const placeholder = picked ? (sameKind ? A.numbered(picked.name, sameKind + 1) : picked.name) : A.titleExample;
  const lengthNow = joined ? joined.lengthMinutes : length;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!instance) return setProblem(A.pickRaid);
    setBusy(true);
    setProblem(undefined);
    const result = await addRaidCall(data.teamId, {
      kind: joined?.kind ?? kind,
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
    <Dialog title={step === 1 ? A.kindQuestion : A.details} eyebrow={A.stepOf(step)} progress={{ step, of: 2 }} onClose={onClose}>
      {step === 1 ? (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            setStep(2);
          }}
        >
          <fieldset className="flex flex-col gap-3">
            <legend id={ids.kind} className="sr-only">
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
                  {kind === k && (
                    <span aria-hidden="true" className="absolute top-3 right-3 inline-flex size-5 items-center justify-center rounded-full bg-indigo-500 text-xs text-white">
                      ✓
                    </span>
                  )}
                  <KindIcon kind={k} />
                  <span className="text-lg font-semibold">{k === "MANDATORY" ? A.mandatory : A.offNight}</span>
                  <span className="text-sm text-zinc-300">{k === "MANDATORY" ? A.mandatoryWhat(data.teamName) : A.offNightWhat}</span>
                  <span className={`mt-auto text-sm font-medium ${k === "MANDATORY" ? "text-green-300" : "text-indigo-200"}`}>
                    {k === "MANDATORY" ? A.mandatoryCounts : A.offNightCounts}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className={dialogFooter}>
            <button type="button" className={secondaryClass} onClick={onClose}>
              {A.cancel}
            </button>
            <button type="submit" className={buttonClass}>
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
                <Chip
                  key={i.code}
                  type="radio"
                  name={ids.raid}
                  checked={instance === i.code}
                  onChange={() => setInstance(i.code)}
                  label={
                    <>
                      <span aria-hidden="true" className={`-ml-1.5 inline-flex size-7 items-center justify-center rounded-full text-xs font-semibold text-white ${sizeTile(i.size)}`}>
                        {i.size}
                      </span>
                      {i.name}
                      <span className="sr-only">{` (${i.size})`}</span>
                    </>
                  }
                />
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
          {/* On a raid night the raid takes that night's time and length, so they show it and can't change. */}
            <div className="flex flex-col gap-1">
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label htmlFor={ids.starts} className="text-sm text-zinc-300">
                    {A.startsLabel(zoneShortName)}
                  </label>
                  <select id={ids.starts} aria-describedby={ids.ends} className={fieldClass} value={joins && joinsIndex !== -1 ? joinsIndex : time} disabled={!!joins} onChange={(e) => setTime(Number(e.target.value))}>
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
                  <select id={ids.length} aria-describedby={ids.ends} className={fieldClass} value={lengthNow} disabled={!!joins} onChange={(e) => setLength(Number(e.target.value))}>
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
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.title} className="text-sm text-zinc-300">
              {A.titleLabel}
            </label>
            <input id={ids.title} className={`${fieldClass} placeholder:text-muted`} maxLength={40} value={title} placeholder={placeholder} aria-describedby={ids.titleHint} onChange={(e) => setTitle(e.target.value)} />
            <p id={ids.titleHint} className="text-sm text-muted">
              {A.titleHint}
            </p>
          </div>
          <p className="rounded-[10px] border border-line bg-ground p-3 text-sm text-zinc-200">
            {joined ? A.joins(dateLabel(date), joined.kind === "OFF_NIGHT") : A.newNight(dateLabel(date), kind === "OFF_NIGHT")}
          </p>
          {problem && (
            <p role="alert" className="text-red-300">
              {problem}
            </p>
          )}
          <div className={dialogFooter}>
            <button type="button" className={secondaryClass} onClick={() => (start.night ? onClose() : setStep(1))}>
              {start.night ? A.cancel : A.back}
            </button>
            <button type="submit" className={buttonClass} aria-disabled={busy}>
              {A.submit}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
