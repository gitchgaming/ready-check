import { useState } from "react";
import type { ChangeResult } from "../session.js";
import { text } from "../text.js";
import { updateWeeklyCall } from "../schedule/api.js";
import {
  addNightCall,
  addRaidCall,
  removeNightCall,
  removeRaidCall,
  titleRaidCall,
  type Call,
  type OnProblem,
  type Settle,
  type Toast,
  type WeeklyNight,
  type WeeklyNights,
  type WeeklyRaid,
} from "./api.js";
import { LENGTH_DEFAULT, LENGTHS, zoneName } from "../schedule/api.js";
import { sizeTile } from "../schedule/parts.js";

// The wizard's optional raid steps: a team's weekly nights (a day and a time
// in the guild's timezone, named on every time shown), then the raids on
// each night, each with an optional title. Core holds every rule; the sync
// makes the dated nights. Everything here saves at once.

const W = text.wizard;
const selectClass = "min-h-11 w-full rounded-lg border border-line-strong bg-ground px-2 text-base text-zinc-100 disabled:text-muted";

/** The zone's generic short name, like CT, so every time says which clock it's on (never CST or CDT). */
export const zoneShort = (zone: string): string => zoneName(zone);

/** 20:00 as "8:00 PM". */
export function clock(hour: number, minute: number): string {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

/** "Wednesdays at 8:00 PM CT". */
export const nightName = (night: Pick<WeeklyNight, "weekday" | "hour" | "minute">, zone: string) =>
  W.nightHeading(W.days[night.weekday - 1] ?? "", clock(night.hour, night.minute), zone);

/** "8:00–11:00 PM", or "10:00 PM–1:00 AM" across a half of the day. */
export function weeklyRange(hour: number, minute: number, length: number): string {
  const end = (hour * 60 + minute + length) % 1440;
  const eh = Math.floor(end / 60);
  const a = clock(hour, minute).split(" ");
  const b = clock(eh, end % 60).split(" ");
  return a[1] === b[1] ? `${a[0]}–${b[0]} ${b[1]}` : `${a[0]} ${a[1]}–${b[0]} ${b[1]}`;
}

/** "Wednesdays, 8:00–11:00 PM CT": a night card's heading (the canvas's). */
export const nightHeading = (night: Pick<WeeklyNight, "weekday" | "hour" | "minute" | "lengthMinutes">, zone: string) =>
  W.nightCards.heading(W.days[night.weekday - 1] ?? "", weeklyRange(night.hour, night.minute, night.lengthMinutes), zone);

/** The weekdays (1 = Monday) in lockout order, from the guild's reset day (owner, 2026-12-30: Tuesday first). */
export const lockoutDays = (resetWeekday = 2) => Array.from({ length: 7 }, (_, i) => ((resetWeekday - 1 + i) % 7) + 1);

/** Core's RAIDS_PER_NIGHT_MAX: a night's most raids (12 from 2026-12-30). */
const RAIDS_PER_NIGHT = 12;

/** Every weekly night in a line, in lockout order (Tuesday first), nights at the same time together. */
export function nightsTogether(nights: Pick<WeeklyNight, "weekday" | "hour" | "minute" | "lengthMinutes">[], zone: string): string {
  const groups = new Map<string, string[]>();
  for (const n of [...nights].sort((a, b) => ((a.weekday + 5) % 7) - ((b.weekday + 5) % 7) || a.hour * 60 + a.minute - (b.hour * 60 + b.minute))) {
    const range = weeklyRange(n.hour, n.minute, n.lengthMinutes);
    groups.set(range, [...(groups.get(range) ?? []), W.days[n.weekday - 1] ?? ""]);
  }
  return [...groups].map(([range, days]) => W.nightCards.together(days, range, zone)).join("; ");
}

const TIMES = Array.from({ length: 48 }, (_, i) => ({ hour: Math.floor(i / 2), minute: (i % 2) * 30 }));

/** A refusal in the wizard's words; true when the change went through. */
async function sendChange(result: ChangeResult<unknown>, settle: Settle, onProblem: OnProblem) {
  if ((result.status === "conflict" || result.status === "invalid") && result.code) {
    onProblem(W.refusal(result.code));
    await settle({ status: "ok", data: null });
    return false;
  }
  if (result.status === "notFound") {
    onProblem(W.refusal("not_found"));
    await settle({ status: "ok", data: null });
    return false;
  }
  return settle(result);
}

/** The weekday a new night takes: Wednesday, else the first free day from Monday. */
function freeDay(nights: WeeklyNight[]): number {
  const taken = new Set(nights.map((n) => n.weekday));
  if (!taken.has(3)) return 3;
  return [1, 2, 4, 5, 6, 7].find((d) => !taken.has(d)) ?? 3;
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} className="grid h-11 w-11 shrink-0 cursor-pointer place-items-center rounded-lg border border-line-strong text-zinc-300 hover:bg-zinc-800">
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    </button>
  );
}

/**
 * Step 6: each weekly night as a card (its time range at the top with
 * Remove, then Day, Starts and Length), and Add a night. Every change saves
 * at once; a night with raids keeps its day.
 */
export function NightsStep({ data, settle, onToast }: { data: WeeklyNights; settle: Settle; onToast: (toast: Toast | undefined) => void }) {
  const zone = zoneShort(data.timezone);
  const C = W.nightCards;
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const run = async (call: Call, done: string) => {
    if (busy) return;
    setBusy(true);
    setProblem(undefined);
    onToast(undefined);
    try {
      if (await sendChange(await call(), settle, setProblem)) onToast({ message: done });
    } finally {
      setBusy(false);
    }
  };
  const add = () => {
    const night = { weekday: freeDay(data.nights), hour: 20, minute: 0, lengthMinutes: LENGTH_DEFAULT };
    void run(() => addNightCall(data.teamId, night), W.nightAdded(nightHeading(night, zone)));
  };
  /** A new day: the night is added again on that day, and the old one removed (only with no raids). */
  const moveDay = (night: WeeklyNight, weekday: number) => {
    const next = { weekday, hour: night.hour, minute: night.minute, lengthMinutes: night.lengthMinutes };
    void run(async () => {
      const added = await addNightCall(data.teamId, next);
      return added.status === "ok" ? removeNightCall(night.id) : added;
    }, C.saved(nightHeading(next, zone)));
  };
  const retime = (night: WeeklyNight, change: { hour?: number; minute?: number; lengthMinutes?: number }) =>
    void run(() => updateWeeklyCall(night.id, change), C.saved(nightHeading({ ...night, ...change }, zone)));
  return (
    <div className="flex flex-col gap-3">
      {problem && (
        <p className="text-amber-200" role="alert">
          {problem}
        </p>
      )}
      {data.nights.map((night) => {
        const timeIndex = TIMES.findIndex((t) => t.hour === night.hour && t.minute === night.minute);
        const heading = nightHeading(night, zone);
        return (
          <div key={night.id} className="flex flex-col gap-2.5 rounded-xl border border-line bg-surface py-3 pr-3 pl-4">
            <div className="flex items-center gap-2">
              <span className="grow font-semibold">{heading}</span>
              <RemoveButton label={W.removeNight(heading)} onClick={() => void run(() => removeNightCall(night.id), W.nightRemoved(heading))} />
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2.5 pr-1">
              <label className="flex flex-col gap-1 text-[13px] text-muted">
                <span>{W.day}</span>
                <select className={selectClass} value={night.weekday} disabled={night.raids.length > 0} title={night.raids.length > 0 ? C.dayKept : undefined} onChange={(e) => moveDay(night, Number(e.target.value))}>
                  {lockoutDays(data.resetWeekday).map((weekday) => (
                    <option key={weekday} value={weekday}>
                      {W.days[weekday - 1]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[13px] text-muted">
                <span>{C.starts(zone)}</span>
                <select className={selectClass} value={timeIndex} onChange={(e) => retime(night, TIMES[Number(e.target.value)]!)}>
                  {timeIndex < 0 && <option value={-1}>{clock(night.hour, night.minute)}</option>}
                  {TIMES.map((t, i) => (
                    <option key={i} value={i}>
                      {clock(t.hour, t.minute)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[13px] text-muted">
                <span>{C.length}</span>
                <select className={selectClass} value={night.lengthMinutes} onChange={(e) => retime(night, { lengthMinutes: Number(e.target.value) })}>
                  {!LENGTHS.includes(night.lengthMinutes) && <option value={night.lengthMinutes}>{text.schedule.length(night.lengthMinutes)}</option>}
                  {LENGTHS.map((m) => (
                    <option key={m} value={m}>
                      {text.schedule.length(m)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {night.raids.length > 0 && <p className="text-[13px] text-muted">{C.dayKept}</p>}
          </div>
        );
      })}
      {data.nights.length === 0 ? (
        // The spec's empty state: one dashed box with the line and its one action.
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-zinc-600 p-6 text-center">
          <p className="text-muted">{W.noNights}</p>
          <AddNight onClick={add} busy={busy} boxed={false} />
        </div>
      ) : (
        <AddNight onClick={add} busy={busy} boxed />
      )}
      <p className="text-sm text-muted">{C.note}</p>
    </div>
  );
}

/**
 * Step 7: each night as a section (its range and raid count), its raids as
 * rows (size tile, name, a title box, Remove), then Add a raid's three buttons.
 */
export function RaidsStep({ data, settle, onToast }: { data: WeeklyNights; settle: Settle; onToast: (toast: Toast | undefined) => void }) {
  const zone = zoneShort(data.timezone);
  const [problem, setProblem] = useState<string>();
  // A refusal on adding shows on that night, not at the top (the coordinator, 2026-12-30).
  const [nightProblem, setNightProblem] = useState<{ nightId: string; text: string }>();
  if (data.nights.length === 0) return <p className="rounded-xl border border-dashed border-line-strong p-5 text-muted">{W.raidsGoOnNights}</p>;
  const add = async (night: WeeklyNight, instance: string, name: string, size: number) => {
    setProblem(undefined);
    setNightProblem(undefined);
    onToast(undefined);
    const onNight = (text: string | undefined) => setNightProblem(text ? { nightId: night.id, text } : undefined);
    if (await sendChange(await addRaidCall(night.id, instance), settle, onNight)) onToast({ message: W.raidAdded(`${name} (${size})`, nightName(night, zone)) });
  };
  const remove = async (raid: WeeklyRaid) => {
    setProblem(undefined);
    onToast(undefined);
    if (await sendChange(await removeRaidCall(raid.id), settle, setProblem)) onToast({ message: W.raidRemoved(`${raid.name} (${raid.size})`) });
  };
  const retitle = async (raid: WeeklyRaid, title: string) => {
    const next = title.trim() === "" ? null : title;
    if ((raid.title ?? null) === next) return;
    setProblem(undefined);
    onToast(undefined);
    if (await sendChange(await titleRaidCall(raid.id, next), settle, setProblem))
      onToast({ message: W.titleSaved(next ? `${next}: ${raid.kind} (${raid.size})` : `${raid.kind} (${raid.size})`) });
  };
  return (
    <div className="flex flex-col gap-4">
      {problem && (
        <p className="text-amber-200" role="alert">
          {problem}
        </p>
      )}
      {data.nights.map((night) => {
        const heading = nightHeading(night, zone);
        const full = night.raids.length >= RAIDS_PER_NIGHT;
        return (
          <section key={night.id} className="overflow-hidden rounded-[14px] border border-line bg-surface">
            <h3 className="m-0 flex flex-wrap justify-between gap-2 border-b border-line px-4 py-3.5 text-[15px] font-semibold">
              <span>{heading}</span>
              <span className="font-normal text-muted">{W.raidCount(night.raids.length)}</span>
            </h3>
            <div className="flex flex-col gap-2.5 px-4 pt-3 pb-4">
              {night.raids.map((raid) => (
                <RaidRow key={`${raid.id}:${raid.title ?? ""}`} raid={raid} onTitle={(t) => void retitle(raid, t)} onRemove={() => void remove(raid)} />
              ))}
              <span className="mt-1 text-[13px] text-muted">{W.addRaid}</span>
              <div className="grid grid-cols-3 gap-2" role="group" aria-label={`${W.addRaid}: ${heading}`} aria-describedby={full ? `${night.id}-full` : undefined}>
                {data.instances.map((i) => (
                  <button
                    key={i.code}
                    type="button"
                    aria-disabled={full || undefined}
                    onClick={() => (full ? undefined : void add(night, i.code, i.name, i.size))}
                    aria-label={W.addRaidLabel(i.name, i.size)}
                    className={`flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-[10px] border border-line-strong bg-ground px-1 py-2 ${full ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-zinc-900"}`}
                  >
                    <span className="text-center text-[13px] leading-tight font-semibold">{i.name}</span>
                    <span className="text-xs text-muted">{W.sizeAndBosses(i.size, i.bosses)}</span>
                  </button>
                ))}
              </div>
              {full && (
                <p id={`${night.id}-full`} className="text-sm text-muted">
                  {W.nightFull(RAIDS_PER_NIGHT)}
                </p>
              )}
              {nightProblem?.nightId === night.id && (
                <p className="text-sm text-amber-200" role="alert">
                  {nightProblem.text}
                </p>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function RaidRow({ raid, onTitle, onRemove }: { raid: WeeklyRaid; onTitle: (title: string) => void; onRemove: () => void }) {
  const [title, setTitle] = useState(raid.title ?? "");
  const fallback = raid.title ? raid.kind : raid.name;
  return (
    <div className="flex items-center gap-3">
      <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-[10px] text-[15px] font-bold text-white ${sizeTile(raid.size)}`} aria-hidden="true">
        {raid.size}
      </span>
      <span className="flex min-w-0 grow flex-col gap-1">
        <span className="font-semibold">
          {raid.title ?? fallback}
          <span className="font-normal text-muted">{W.raidCards.players(raid.size)}</span>
        </span>
        {/* The name it gets with no title shows in grey (owner, 2026-12-30); left empty, that's its name. */}
        <span className="text-xs text-muted" aria-hidden="true">
          {W.titleVisible}
        </span>
        <input
          className="min-h-10 w-full rounded-lg border border-line-strong bg-ground px-2.5 text-[15px] text-zinc-100 placeholder:text-zinc-500"
          value={title}
          maxLength={40}
          placeholder={fallback}
          aria-label={W.titleLabel(`${raid.name} (${raid.size})`)}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => onTitle(title)}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
        />
      </span>
      <RemoveButton label={W.removeRaid(`${raid.name} (${raid.size})`)} onClick={onRemove} />
    </div>
  );
}

function AddNight({ onClick, busy, boxed }: { onClick: () => void; busy: boolean; boxed: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className={`inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl font-medium text-indigo-200 hover:bg-zinc-900 ${boxed ? "border border-dashed border-zinc-600" : "px-4"}`}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      {W.addNight}
    </button>
  );
}
