import { useEffect, useId, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { buttonClass, ghostClass, Gate, secondaryClass, type GateControl } from "../App.js";
import { Menu, type MenuItem } from "../components/Menu.js";
import { UpdatedJustNow } from "../LiveUpdates.js";
import { PAGES } from "../pages.js";
import { fetchHome, type ApiResult } from "../session.js";
import { text } from "../text.js";
import { getTeams } from "../roster/api.js";
import { addNightCall, addRaidCall as addWeeklyRaidCall, removeNightCall as removeWeeklyNightCall, removeRaidCall as removeWeeklyRaidCall } from "../setup/api.js";
import {
  clockAt,
  clockOf,
  dayOf,
  getSchedule,
  LENGTHS,
  localDate,
  mineCall,
  nightStateCall,
  raidStateCall,
  rangeAt,
  refusedCode,
  removeNightCall,
  removeRaidCall,
  shortDate,
  START_TIMES,
  updateWeeklyCall,
  weekdayOf,
  zoneName,
  type PageNight,
  type PageRaid,
  type ScheduleData,
  type Sent,
  type Settle,
} from "./api.js";
import { AddRaidDialog, type AddStart } from "./AddRaid.js";
import { CalendarWeeks, Legend } from "./Calendar.js";
import { ChangeNightDialog, weekDaysOf } from "./Changes.js";
import { RaidTile, Range, Tag, ToastLine, raidLabel, useToast, type Toast } from "./parts.js";

// The Schedule page: a team's coming lockout weeks (one card per dated
// night, with menus for officers) and its weekly raid nights, with Add
// raid as the one primary action. Raid nights count for attendance;
// off-night raids are opt-in sign-ups and never do. The guild, team, tab
// and view live in the address bar; live updates refetch under the guild's
// key, so what's open stays put.

const S = text.schedule;
const selectClass = "min-h-11 rounded-md border border-line-strong bg-zinc-900 px-3 text-zinc-100";

export function SchedulePage() {
  return <Gate wide open={(_person, control) => <Schedule control={control} />} />;
}

function Loading() {
  return (
    <p className="text-sm text-muted" role="status">
      {text.loading}
    </p>
  );
}

function useGateOn(result: ApiResult<unknown> | { status: "notFound" } | undefined, control: GateControl) {
  useEffect(() => {
    if (!result) return;
    if (result.status === "signedOut") control.signedOut();
    if (result.status === "closed" && result.reason !== "not_allowed") control.reload();
    // Only when the answer changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);
}

function Picker({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm text-zinc-300">
        {label}
      </label>
      <select id={id} className={selectClass} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function Schedule({ control }: { control: GateControl }) {
  const search = useSearch({ from: "/schedule" });
  const navigate = useNavigate({ from: "/schedule" });
  const home = useQuery({ queryKey: ["home"], queryFn: fetchHome });
  useGateOn(home.data, control);
  const guilds = home.data?.status === "ok" ? home.data.data.guilds.filter((g) => g.canViewRoster) : [];
  const guildId = guilds.find((g) => g.id === search.guild)?.id ?? guilds[0]?.id;
  if (!home.data || home.data.status === "closed" || home.data.status === "signedOut") return <Loading />;
  if (home.data.status !== "ok") return <p role="alert">{text.unreachable}</p>;
  if (!guildId)
    return (
      <>
        <h2 className="text-2xl font-semibold">{S.title}</h2>
        <p className="text-zinc-300">{S.noAccess}</p>
      </>
    );
  return (
    <>
      {guilds.length !== 1 && (
        <Picker label={S.guildLabel} value={guildId} options={guilds.map((g) => ({ value: g.id, label: g.name }))} onChange={(guild) => void navigate({ search: { guild } })} />
      )}
      <GuildSchedule key={guildId} guildId={guildId} control={control} />
    </>
  );
}

function GuildSchedule({ guildId, control }: { guildId: string; control: GateControl }) {
  const search = useSearch({ from: "/schedule" });
  const navigate = useNavigate({ from: "/schedule" });
  const teams = useQuery({ queryKey: ["guild", guildId, "teams"], queryFn: () => getTeams(guildId) });
  useGateOn(teams.data, control);
  const result = teams.data;
  if (!result) return <Loading />;
  if (result.status !== "ok") return <p className="text-zinc-300">{result.status === "closed" ? S.noAccess : text.unreachable}</p>;
  const list = result.data.teams;
  if (list.length === 0)
    return (
      <>
        <h2 className="text-2xl font-semibold">{S.title}</h2>
        <p className="text-zinc-300">{S.noTeams}</p>
      </>
    );
  const teamId = list.find((t) => t.id === search.team)?.id ?? list[0]!.id;
  return (
    <>
      {list.length !== 1 && (
        <Picker
          label={S.teamLabel}
          value={teamId}
          options={list.map((t) => ({ value: t.id, label: t.name }))}
          onChange={(team) => void navigate({ search: { guild: guildId, team } })}
        />
      )}
      <TeamSchedule key={teamId} guildId={guildId} teamId={teamId} control={control} />
    </>
  );
}

type Open =
  | { kind: "add"; start: AddStart }
  | { kind: "change"; night: PageNight; weekStart: string };

function TeamSchedule({ guildId, teamId, control }: { guildId: string; teamId: string; control: GateControl }) {
  const search = useSearch({ from: "/schedule" });
  const navigate = useNavigate({ from: "/schedule" });
  const queries = useQueryClient();
  const key = ["guild", guildId, "schedule", teamId];
  const schedule = useQuery({ queryKey: key, queryFn: () => getSchedule(teamId) });
  useGateOn(schedule.data, control);
  const [open, setOpen] = useState<Open>();
  const [toast, setToast] = useToast();
  const tablist = useId();
  const result = schedule.data;
  if (!result) return <Loading />;
  if (result.status === "notFound") return <p className="text-zinc-300">{S.teamGone}</p>;
  if (result.status !== "ok") return <p className="text-zinc-300">{result.status === "closed" ? S.noAccess : text.unreachable}</p>;
  const data = result.data;
  const tab = search.tab ?? "coming";
  const view = search.view ?? "list";
  const refresh = () => queries.invalidateQueries({ queryKey: key });
  const settle = async (sent: Sent, done: string) => {
    const code = refusedCode(sent);
    setToast(code ? { words: S.refusal(code), tone: "problem" } : { words: done, tone: "done" });
    await refresh();
  };
  const finish = async (words: string) => {
    setOpen(undefined);
    setToast({ words, tone: "done" });
    await refresh();
  };

  return (
    <section className="flex flex-col gap-5" aria-labelledby="schedule-title">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm font-medium text-indigo-300">{data.teamName}</p>
            <UpdatedJustNow guildId={guildId} />
          </div>
          <h2 id="schedule-title" className="text-2xl font-semibold">
            {S.title}
          </h2>
          <p className="text-muted">{S.intro(zoneName(data.timezone, "longGeneric").replace(/ Time$/, ""), zoneName(data.timezone))}</p>
        </div>
        {data.can.manage && (
          <button type="button" className={buttonClass} onClick={() => setOpen({ kind: "add", start: {} })}>
            {S.addRaid}
          </button>
        )}
      </header>

      <div className="flex flex-col gap-3 border-b border-line sm:flex-row sm:items-end sm:justify-between">
        <div role="tablist" aria-label={S.tabs.label} id={tablist} className="flex gap-1 overflow-x-auto">
          {(["coming", "weekly"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              id={`${tablist}-${t}`}
              aria-selected={tab === t}
              aria-controls={`${tablist}-${t}-panel`}
              onClick={() => void navigate({ search: { ...search, tab: t === "coming" ? undefined : t } })}
              className={`min-h-11 whitespace-nowrap border-b-2 px-3 font-medium ${tab === t ? "border-indigo-400 text-zinc-50" : "border-transparent text-muted hover:text-zinc-100"}`}
            >
              {t === "coming" ? S.tabs.coming : S.tabs.weekly}
            </button>
          ))}
        </div>
        {tab === "coming" && (
          <div role="group" aria-label={S.views.label} className="mb-2 flex gap-1 self-start rounded-lg border border-line-strong p-1 sm:self-auto">
            {(["list", "calendar"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => void navigate({ search: { ...search, view: v === "list" ? undefined : v } })}
                className={`min-h-11 rounded-md px-4 text-sm font-medium ${view === v ? "bg-accent-soft text-zinc-50" : "text-muted hover:text-zinc-100"}`}
              >
                {v === "list" ? S.views.list : S.views.calendar}
              </button>
            ))}
          </div>
        )}
      </div>

      <div role="tabpanel" id={`${tablist}-${tab}-panel`} aria-labelledby={`${tablist}-${tab}`} className="flex flex-col gap-6">
        {tab === "coming" ? (
          view === "calendar" ? (
            <>
              <Legend />
              <CalendarWeeks data={data} onAdd={(date) => setOpen({ kind: "add", start: { date } })} />
            </>
          ) : (
            <ComingWeeks data={data} onOpen={setOpen} onSettle={settle} />
          )
        ) : (
          <Weekly data={data} onSettle={settle} />
        )}
      </div>

      {open?.kind === "add" && <AddRaidDialog data={data} start={open.start} onClose={() => setOpen(undefined)} onDone={(w) => void finish(w)} />}
      {open?.kind === "change" && (
        <ChangeNightDialog
          night={open.night}
          zone={data.timezone}
          weekDays={weekDaysOf(open.weekStart, data.timezone)}
          onClose={() => setOpen(undefined)}
          onDone={(w) => void finish(w)}
        />
      )}
      <ToastLine toast={toast} onClose={() => setToast(undefined)} />
    </section>
  );
}


function ComingWeeks({ data, onOpen, onSettle }: { data: ScheduleData; onOpen: (o: Open) => void; onSettle: Settle }) {
  const zone = data.timezone;
  return (
    <>
      {data.weeks.map((week) => {
        const reset = `${weekdayOf(week.weekStart, zone)} ${clockOf(week.weekStart, zone)} ${zoneName(zone)}`;
        return (
          <section key={week.weekStart} className="flex flex-col gap-3" aria-label={S.weekHeading(shortDate(week.weekStart, zone), reset)}>
            <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">{S.weekHeading(shortDate(week.weekStart, zone), reset)}</h3>
            {week.nights.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line-strong p-4 text-muted">{S.noNights}</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {week.nights.map((night) => (
                  <li key={night.id}>
                    <NightCard data={data} night={night} weekStart={week.weekStart} onOpen={onOpen} onSettle={onSettle} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </>
  );
}

function NightCard({ data, night, weekStart, onOpen, onSettle }: { data: ScheduleData; night: PageNight; weekStart: string; onOpen: (o: Open) => void; onSettle: Settle }) {
  const zone = data.timezone;
  const off = night.kind === "OFF_NIGHT";
  const when = dayOf(night.startsAt, zone);
  const live = !night.started;
  const manage = data.can.manage && live;
  const items: MenuItem[] = !manage
    ? []
    : night.cancelled
      ? [{ label: S.menu.restoreNight, onPick: () => void nightStateCall(night.id, "restore").then((r) => onSettle(r, S.done.restored)) }]
      : [
          ...(off
            ? [{ label: S.menu.editOffNight, onPick: () => onOpen({ kind: "change", night, weekStart }) }]
            : [{ label: S.menu.addToNight, onPick: () => onOpen({ kind: "add", start: { kind: "MANDATORY", date: localDate(night.startsAt, zone) } }) }]),
          { label: S.menu.cancelNight, onPick: () => void nightStateCall(night.id, "cancel").then((r) => onSettle(r, S.done.cancelled)) },
          ...(off && data.can.removeOffNight ? [{ label: S.menu.removeOffNight, danger: true, onPick: () => void removeNightCall(night.id).then((r) => onSettle(r, S.done.removed)) }] : []),
        ];
  const expects = !night.cancelled && night.raids.some((r) => !r.cancelled);
  return (
    <article
      aria-label={`${when} ${off ? S.offNightTag : ""}`.trim()}
      className={`flex flex-col gap-3 rounded-xl border p-4 ${off ? "border-accent-line bg-accent-soft/40" : "border-line bg-surface"} ${night.cancelled ? "opacity-75" : ""}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <p className={`flex flex-wrap items-baseline gap-x-3 text-lg font-semibold ${night.cancelled ? "text-muted line-through" : ""}`}>
            <span>{when}</span>
            <span className="font-normal text-zinc-300">
              <Range startsAt={night.startsAt} endsAt={night.endsAt} zone={zone} />
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            {off && <Tag tone="off">{S.offNightTag}</Tag>}
            {night.cancelled && <Tag tone="muted">{S.cancelledTag}</Tag>}
            {night.movedFrom && !off && <Tag tone="warn">{S.movedFrom(weekdayOf(night.movedFrom, zone))}</Tag>}
            {night.started && <Tag tone="muted">{S.started}</Tag>}
          </div>
        </div>
        <Menu label={S.nightMenu(when)} items={items} />
      </div>
      {night.raids.length === 0 ? (
        <p className="text-sm text-muted">{S.noRaids}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {night.raids.map((raid) => (
            <RaidRow key={raid.id} data={data} raid={raid} night={night} weekStart={weekStart} manage={manage} onOpen={onOpen} onSettle={onSettle} />
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-300">{expects ? (off ? S.signedUp(night.counts.signedUp) : S.counts(night.counts.in, night.counts.out)) : ""}</p>
        <div className="flex flex-wrap items-center gap-2">
          {expects && live && night.mine && <Mine night={night} onSettle={onSettle} />}
          <Link to={PAGES.night} search={{ id: night.id }} className={ghostClass}>
            {S.openNight}
          </Link>
        </div>
      </div>
    </article>
  );
}

function RaidRow({
  data,
  raid,
  night,
  weekStart,
  manage,
  onOpen,
  onSettle,
}: {
  data: ScheduleData;
  raid: PageRaid;
  night: PageNight;
  weekStart: string;
  manage: boolean;
  onOpen: (o: Open) => void;
  onSettle: Settle;
}) {
  const off = night.kind === "OFF_NIGHT";
  const items: MenuItem[] =
    !manage || night.cancelled
      ? []
      : raid.cancelled
        ? [{ label: S.menu.restoreRaid, onPick: () => void raidStateCall(raid.id, "restore").then((r) => onSettle(r, S.done.restored)) }]
        : [
            { label: S.menu.cancelRaid, onPick: () => void raidStateCall(raid.id, "cancel").then((r) => onSettle(r, S.done.cancelled)) },
            ...(!raid.weekly && data.can.removeOffNight
              ? [{ label: off ? S.menu.removeRaid : S.menu.removeOneOff, danger: true, onPick: () => void removeRaidCall(raid.id).then((r) => onSettle(r, S.done.removed)) }]
              : []),
          ];
  return (
    <li className="flex items-center gap-3 py-2">
      <RaidTile raid={raid} />
      <div className={`flex min-w-0 flex-1 flex-col ${raid.cancelled ? "text-muted line-through" : ""}`}>
        <span className="font-medium">{raid.title ?? `${raid.name} (${raid.size})`}</span>
        {raid.title && <span className="text-sm text-muted">{`${raid.name} (${raid.size})`}</span>}
      </div>
      {raid.cancelled && <Tag tone="muted">{S.cancelledTag}</Tag>}
      <Menu label={S.raidMenu(raidLabel(raid))} items={items} />
    </li>
  );
}

/** The viewer's own state and its one button: Call out / I'm in on a raid night, Sign up / Cancel sign-up on an off-night raid. */
function Mine({ night, onSettle }: { night: PageNight; onSettle: Settle }) {
  const mine = night.mine!;
  const off = night.kind === "OFF_NIGHT";
  const label = off ? (mine.signedUp ? S.mine.cancelSignUp : S.mine.signUp) : mine.out ? S.mine.imIn : S.mine.callOut;
  const state = off ? (mine.signedUp ? S.mine.signedUp : S.mine.notSignedUp) : mine.out ? S.mine.out : S.mine.in;
  const send = () => mineCall(night.id, off ? { signedUp: !mine.signedUp } : { out: !mine.out });
  return (
    <>
      <span className={`text-sm ${off ? "text-indigo-200" : mine.out ? "text-amber-300" : "text-green-300"}`}>{state}</span>
      <button type="button" className={secondaryClass} onClick={() => void send().then((r) => onSettle(r, S.done.saved))}>
        {label}
      </button>
    </>
  );
}

function Weekly({ data, onSettle }: { data: ScheduleData; onSettle: Settle }) {
  const zone = data.timezone;
  const zoneShortName = zoneName(zone);
  const days = text.wizard.days;
  const coming = data.weeks.flatMap((w) => w.nights).find((n) => n.weekly && !n.started);
  const firstWeek = data.weeks[0]?.weekStart;
  const reset = firstWeek ? `${weekdayOf(firstWeek, zone)} ${clockOf(firstWeek, zone)} ${zoneShortName}` : "";
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <p className="text-zinc-300">{coming ? S.weekly.intro(`${dayOf(coming.startsAt, zone)}, ${clockOf(coming.startsAt, zone)} ${zoneShortName}`) : S.weekly.introNone}</p>
        {data.can.manage && (
          <button type="button" className={`${secondaryClass} whitespace-nowrap`} onClick={() => setAdding(true)}>
            {S.weekly.addNight}
          </button>
        )}
      </div>
      {adding && <AddWeeklyNight data={data} onDone={(r) => void onSettle(r, S.done.saved).then(() => setAdding(false))} onCancel={() => setAdding(false)} />}
      {data.weekly.length === 0 ? (
        <p className="text-muted">{S.weekly.none}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {data.weekly.map((w) => (
            <li key={w.id}>
              <WeeklyCard data={data} night={w} day={days[w.weekday - 1] ?? ""} onSettle={onSettle} />
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-muted">{S.weekly.footer(reset)}</p>
    </>
  );
}

function AddWeeklyNight({ data, onDone, onCancel }: { data: ScheduleData; onDone: (r: Sent) => void; onCancel: () => void }) {
  const ids = { day: useId(), time: useId(), length: useId() };
  const [weekday, setWeekday] = useState(3);
  const [time, setTime] = useState(40);
  const [length, setLength] = useState(180);
  const zoneShortName = zoneName(data.timezone);
  return (
    <form
      className="grid gap-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-4 sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        const t = START_TIMES[time]!;
        void addNightCall(data.teamId, { weekday, hour: t.hour, minute: t.minute, lengthMinutes: length }).then(onDone);
      }}
    >
      <Field id={ids.day} label={text.wizard.day}>
        <select id={ids.day} className={selectClass} value={weekday} onChange={(e) => setWeekday(Number(e.target.value))}>
          {text.wizard.days.map((d, i) => (
            <option key={d} value={i + 1}>
              {d}
            </option>
          ))}
        </select>
      </Field>
      <Field id={ids.time} label={S.weekly.startsLabel(zoneShortName)}>
        <select id={ids.time} className={selectClass} value={time} onChange={(e) => setTime(Number(e.target.value))}>
          {START_TIMES.map((t, i) => (
            <option key={i} value={i}>
              {clockAt(t.hour, t.minute)}
            </option>
          ))}
        </select>
      </Field>
      <Field id={ids.length} label={S.weekly.lengthLabel}>
        <select id={ids.length} className={selectClass} value={length} onChange={(e) => setLength(Number(e.target.value))}>
          {LENGTHS.map((m) => (
            <option key={m} value={m}>
              {S.length(m)}
            </option>
          ))}
        </select>
      </Field>
      <div className="flex gap-2">
        <button type="submit" className={buttonClass}>
          {text.wizard.addNight}
        </button>
        <button type="button" className={ghostClass} onClick={onCancel}>
          {S.add.cancel}
        </button>
      </div>
    </form>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm text-zinc-300">
        {label}
      </label>
      {children}
    </div>
  );
}

function WeeklyCard({ data, night, day, onSettle }: { data: ScheduleData; night: ScheduleData["weekly"][number]; day: string; onSettle: Settle }) {
  const ids = { time: useId(), length: useId(), raid: useId() };
  const zoneShortName = zoneName(data.timezone);
  const timeIndex = START_TIMES.findIndex((t) => t.hour === night.hour && t.minute === night.minute);
  const range = `${rangeAt(night.hour, night.minute, night.lengthMinutes)} ${zoneShortName}`;
  const [instance, setInstance] = useState("");
  const items: MenuItem[] = data.can.manage ? [{ label: S.weekly.remove, danger: true, onPick: () => void removeWeeklyNightCall(night.id).then((r) => onSettle(r, S.done.removed)) }] : [];
  return (
    <article aria-label={S.weekly.every(day)} className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h3 className="text-lg font-semibold">{S.weekly.every(day)}</h3>
          <p className="text-sm text-zinc-300">
            <span className="whitespace-nowrap">{range}</span>
            {` · ${S.weekly.raidCount(night.raids.length)}`}
          </p>
        </div>
        <Menu label={S.nightMenu(S.weekly.every(day))} items={items} />
      </div>
      {data.can.manage && (
        <div className="grid grid-cols-2 gap-3 sm:max-w-md">
          <Field id={ids.time} label={S.weekly.startsLabel(zoneShortName)}>
            <select
              id={ids.time}
              className={selectClass}
              value={timeIndex === -1 ? "" : timeIndex}
              onChange={(e) => {
                const t = START_TIMES[Number(e.target.value)]!;
                void updateWeeklyCall(night.id, { hour: t.hour, minute: t.minute }).then((r) => onSettle(r, S.done.saved));
              }}
            >
              {START_TIMES.map((t, i) => (
                <option key={i} value={i}>
                  {clockAt(t.hour, t.minute)}
                </option>
              ))}
            </select>
          </Field>
          <Field id={ids.length} label={S.weekly.lengthLabel}>
            <select
              id={ids.length}
              className={selectClass}
              value={night.lengthMinutes}
              onChange={(e) => void updateWeeklyCall(night.id, { lengthMinutes: Number(e.target.value) }).then((r) => onSettle(r, S.done.saved))}
            >
              {LENGTHS.map((m) => (
                <option key={m} value={m}>
                  {S.length(m)}
                </option>
              ))}
            </select>
          </Field>
        </div>
      )}
      {night.raids.length !== 0 && (
        <ul className="flex flex-col divide-y divide-line">
          {night.raids.map((raid) => (
            <li key={raid.id} className="flex items-center gap-3 py-2">
              <RaidTile raid={raid} />
              <span className="flex-1 font-medium">{raidLabel(raid)}</span>
              {data.can.manage && (
                <button type="button" className={ghostClass} onClick={() => void removeWeeklyRaidCall(raid.id).then((r) => onSettle(r, S.done.removed))}>
                  {S.weekly.removeRaid}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.can.manage && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (instance) void addWeeklyRaidCall(night.id, instance).then((r) => onSettle(r, S.done.saved).then(() => setInstance("")));
          }}
        >
          <Field id={ids.raid} label={S.weekly.addRaid(day)}>
            <select id={ids.raid} className={selectClass} value={instance} onChange={(e) => setInstance(e.target.value)}>
              <option value="">{S.weekly.pickRaid}</option>
              {data.instances.map((i) => (
                <option key={i.code} value={i.code}>
                  {`${i.name} (${i.size})`}
                </option>
              ))}
            </select>
          </Field>
          <button type="submit" className={secondaryClass} aria-disabled={!instance}>
            {S.weekly.add}
          </button>
        </form>
      )}
    </article>
  );
}

export type ScheduleToast = Toast;
