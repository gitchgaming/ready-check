import { useState, type FormEvent } from "react";
import { buttonClass, dangerClass, secondaryClass } from "../App.js";
import type { ChangeResult } from "../session.js";
import { text } from "../text.js";
import {
  addNightCall,
  addRaidCall,
  removeNightCall,
  removeRaidCall,
  titleRaidCall,
  type OnProblem,
  type Settle,
  type Toast,
  type WeeklyNight,
  type WeeklyNights,
  type WeeklyRaid,
} from "./api.js";
import { Step } from "./parts.js";
import { LENGTH_DEFAULT, LENGTHS } from "../schedule/api.js";

// The wizard's optional raid steps: a team's weekly nights (a day and a time
// in the guild's timezone, named on every time shown), then the raids on
// each night, each with an optional title. Core holds every rule; the sync
// makes the dated nights. Everything here saves at once.

const W = text.wizard;
const inputClass = "min-h-11 rounded-md border border-line-strong bg-zinc-900 px-3 text-base text-zinc-100";

/** The zone's short name now, like CST or GMT+1, so every time says which clock it's on. */
export function zoneShort(zone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? zone;
  } catch {
    return zone;
  }
}

/** 20:00 as "8:00 PM". */
export function clock(hour: number, minute: number): string {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

/** "Wednesdays at 8:00 PM CST". */
export const nightName = (night: Pick<WeeklyNight, "weekday" | "hour" | "minute">, zone: string) =>
  W.nightHeading(W.days[night.weekday - 1] ?? "", clock(night.hour, night.minute), zone);

/** Each raid's tile colour (the design spec); its size is always written on it, and its name beside it. */
const TILE: Record<string, string> = { BARROW: "bg-teal-700", HYJAL: "bg-blue-700", ONY: "bg-orange-700" };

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

export function NightsStep({ data, settle, onToast }: { data: WeeklyNights; settle: Settle; onToast: (toast: Toast | undefined) => void }) {
  const zone = zoneShort(data.timezone);
  const [weekday, setWeekday] = useState(3);
  const [time, setTime] = useState(40); // 8:00 PM
  const [length, setLength] = useState(LENGTH_DEFAULT);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const { hour, minute } = TIMES[time]!;
    setBusy(true);
    setProblem(undefined);
    onToast(undefined);
    const result = await addNightCall(data.teamId, { weekday, hour, minute, lengthMinutes: length });
    setBusy(false);
    if (await sendChange(result, settle, setProblem)) onToast({ message: W.nightAdded(nightName({ weekday, hour, minute }, zone)) });
  };

  const remove = async (night: WeeklyNight) => {
    setProblem(undefined);
    onToast(undefined);
    if (await sendChange(await removeNightCall(night.id), settle, setProblem)) onToast({ message: W.nightRemoved(nightName(night, zone)) });
  };

  return (
    <>
      {data.nights.length === 0 ? (
        <p className="text-zinc-300">{W.noNights}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-xl border border-line bg-surface">
          {data.nights.map((night) => (
            <li key={night.id} className="flex flex-wrap items-center gap-3 p-3">
              <span className="grow font-medium">{nightName(night, zone)}</span>
              <span className="text-sm text-muted">{`${text.schedule.length(night.lengthMinutes)} · ${W.raidCount(night.raids.length)}`}</span>
              <button type="button" className={dangerClass} onClick={() => void remove(night)} aria-label={W.removeNight(nightName(night, zone))}>
                {W.remove}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => void add(e)} className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium text-zinc-300">
          {W.day}
          <select className={inputClass} value={weekday} onChange={(e) => setWeekday(Number(e.target.value))}>
            {W.days.map((day, i) => (
              <option key={day} value={i + 1}>
                {day}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-zinc-300">
          {W.time(zone)}
          <select className={inputClass} value={time} onChange={(e) => setTime(Number(e.target.value))}>
            {TIMES.map((t, i) => (
              <option key={i} value={i}>
                {clock(t.hour, t.minute)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-zinc-300">
          {text.schedule.add.lengthLabel}
          <select className={inputClass} value={length} onChange={(e) => setLength(Number(e.target.value))}>
            {LENGTHS.map((m) => (
              <option key={m} value={m}>
                {text.schedule.length(m)}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={buttonClass} disabled={busy}>
          {busy ? W.adding : W.addNight}
        </button>
      </form>
      {problem && (
        <p className="text-amber-200" role="alert">
          {problem}
        </p>
      )}
      <p className="text-sm text-muted">{data.nights.length ? W.nightsSummary : W.noNightsFine}</p>
    </>
  );
}

export function RaidsStep({
  data,
  settle,
  onToast,
  onAddNights,
}: {
  data: WeeklyNights;
  settle: Settle;
  onToast: (toast: Toast | undefined) => void;
  onAddNights: () => void;
}) {
  const zone = zoneShort(data.timezone);
  const [problem, setProblem] = useState<string>();
  if (data.nights.length === 0)
    return (
      <>
        <p className="text-zinc-300">{W.raidsGoOnNights}</p>
        <button type="button" className={`${secondaryClass} self-start`} onClick={onAddNights}>
          {W.addNight}
        </button>
      </>
    );

  const add = async (night: WeeklyNight, instance: string, name: string, size: number) => {
    setProblem(undefined);
    onToast(undefined);
    if (await sendChange(await addRaidCall(night.id, instance), settle, setProblem))
      onToast({ message: W.raidAdded(`${name} (${size})`, nightName(night, zone)) });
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
    <>
      {problem && (
        <p className="text-amber-200" role="alert">
          {problem}
        </p>
      )}
      {data.nights.map((night) => (
        <Step key={night.id} title={nightName(night, zone)}>
          {night.raids.length > 0 && (
            <ul className="flex flex-col gap-2">
              {night.raids.map((raid) => (
                <RaidRow key={`${raid.id}:${raid.title ?? ""}`} raid={raid} onTitle={(t) => void retitle(raid, t)} onRemove={() => void remove(raid)} />
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2" role="group" aria-label={`${W.addRaid}: ${nightName(night, zone)}`}>
            {data.instances.map((i) => (
              <button
                key={i.code}
                type="button"
                className={secondaryClass}
                onClick={() => void add(night, i.code, i.name, i.size)}
                aria-label={W.addRaidLabel(i.name, i.size)}
              >
                + {i.name} ({i.size})
              </button>
            ))}
          </div>
        </Step>
      ))}
    </>
  );
}

function RaidRow({ raid, onTitle, onRemove }: { raid: WeeklyRaid; onTitle: (title: string) => void; onRemove: () => void }) {
  const [title, setTitle] = useState(raid.title ?? "");
  const shown = raid.title ? raid.kind : raid.name;
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface p-3">
      <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] font-bold text-white ${TILE[raid.instance] ?? "bg-zinc-700"}`} aria-hidden="true">
        {raid.size}
      </span>
      <span className="flex min-w-32 flex-col">
        <span className="font-medium">{shown}</span>
        <span className="text-sm text-muted">{W.players(raid.size)}</span>
      </span>
      <label className="flex min-w-48 grow flex-col">
        <span className="sr-only">{W.titleLabel(`${raid.name} (${raid.size})`)}</span>
        <input
          className={inputClass}
          value={title}
          maxLength={40}
          placeholder={W.titlePlaceholder}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => onTitle(title)}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
        />
      </label>
      <button type="button" className={dangerClass} onClick={onRemove} aria-label={W.removeRaid(`${raid.name} (${raid.size})`)}>
        {W.remove}
      </button>
    </li>
  );
}
