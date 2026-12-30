import { useEffect, useId, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { buttonClass, ghostClass, Gate, secondaryClass, type GateControl } from "../App.js";
import { Menu, type MenuItem } from "../components/Menu.js";
import { PageHeader, PlusIcon } from "../components/PageHeader.js";
import { UpdatedJustNow } from "../LiveUpdates.js";
import { PAGES } from "../pages.js";
import { fetchHome, type ApiResult } from "../session.js";
import { text } from "../text.js";
import { getTeams } from "../roster/api.js";
import { addNightCall, addRaidCall as addWeeklyRaidCall, removeNightCall as removeWeeklyNightCall, removeRaidCall as removeWeeklyRaidCall, titleRaidCall as titleWeeklyRaidCall } from "../setup/api.js";
import {
  clockAt,
  clockOf,
  dayOf,
  getSchedule,
  LENGTHS,
  localDate,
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
  type UndoCall,
} from "./api.js";
import { AddRaidDialog, type AddStart } from "./AddRaid.js";
import { CalendarWeeks, Legend } from "./Calendar.js";
import { ChangeNightDialog, weekDaysOf } from "./Changes.js";
import { RaidTile, Range, Tag, ToastLine, raidLabel, raidTitle, useToast, type Toast } from "./parts.js";

// The Schedule page: a team's coming lockout weeks (one card per dated
// night, with menus for officers) and its weekly raid nights, with Add
// raid as the one primary action. Raid nights count for attendance;
// off-night raids are opt-in sign-ups and never do. The guild, team, tab
// and view live in the address bar; live updates refetch under the guild's
// key, so what's open stays put.

const S = text.schedule;
const selectClass = "min-h-11 rounded-md border border-line-strong bg-zinc-900 px-3 text-zinc-100";

export function SchedulePage() {
  return <Gate open={(_person, control) => <Schedule control={control} />} />;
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
  // A change's toast; a cancel's comes with Undo, which restores it.
  const settle = async (sent: Sent, done: string, undo?: UndoCall) => {
    const code = refusedCode(sent);
    setToast(
      code
        ? { words: S.refusal(code), tone: "problem" }
        : {
            words: done,
            tone: "done",
            ...(undo
              ? {
                  undo: () => {
                    setToast(undefined);
                    void undo().then(refresh);
                  },
                }
              : {}),
          },
    );
    await refresh();
  };
  const finish = async (words: string) => {
    setOpen(undefined);
    setToast({ words, tone: "done" });
    await refresh();
  };

  return (
    <section className="flex flex-col gap-5" aria-labelledby="schedule-title">
      <PageHeader
        id="schedule-title"
        eyebrow={data.teamName}
        title={S.title}
        intro={
          <>
            <p>{S.intro(zoneName(data.timezone, "longGeneric").replace(/ Time$/, ""), zoneName(data.timezone))}</p>
            <UpdatedJustNow guildId={guildId} />
          </>
        }
        actions={
          data.can.manage && (
            <button type="button" className={`${buttonClass} gap-2`} onClick={() => setOpen({ kind: "add", start: {} })}>
              <PlusIcon />
              {S.addRaid}
            </button>
          )
        }
      />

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
              className={`min-h-11 whitespace-nowrap border-b-2 px-3.5 ${tab === t ? "border-indigo-400 font-semibold text-zinc-50" : "border-transparent font-medium text-muted hover:text-zinc-100"}`}
            >
              {t === "coming" ? S.tabs.coming : S.tabs.weekly}
            </button>
          ))}
        </div>
        {tab === "coming" && (
          <div role="group" aria-label={S.views.label} className="mb-1.5 inline-flex self-start rounded-[10px] border border-line bg-[#0f0f12] p-[3px] sm:self-auto">
            {(["list", "calendar"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => void navigate({ search: { ...search, view: v === "list" ? undefined : v } })}
                className={`inline-flex min-h-11 items-center gap-1.5 rounded-[7px] px-3 text-[13px] font-semibold ${view === v ? "bg-indigo-900 text-zinc-50" : "text-muted hover:text-zinc-100"}`}
              >
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d={v === "list" ? "M4 5h12 M4 10h12 M4 15h12" : "M3 5h14v12H3z M3 9h14 M7 3v4 M13 3v4"} />
                </svg>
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
            <h3 className="text-[15px] font-semibold">
              {S.weekTitle(shortDate(week.weekStart, zone))} <span className="font-normal text-muted">{S.weekResets(reset)}</span>
            </h3>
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
          { label: S.menu.cancelNight, onPick: () => void nightStateCall(night.id, "cancel").then((r) => onSettle(r, S.done.cancelled, () => nightStateCall(night.id, "restore"))) },
          ...(off && data.can.removeOffNight ? [{ label: S.menu.removeOffNight, danger: true, onPick: () => void removeNightCall(night.id).then((r) => onSettle(r, S.done.removed)) }] : []),
        ];
  // The spec's night card: the night's day and time is the link to it, its tags and menu beside it, then its raids.
  return (
    <article aria-label={`${when} ${off ? S.offNightTag : ""}`.trim()} className={`rounded-[14px] border ${off ? "border-accent-line bg-accent-soft/40" : "border-line bg-surface"} ${night.cancelled ? "opacity-75" : ""}`}>
      {/* The menu stays on the right at any width: the day and time take the room and wrap first. */}
      <div className="flex items-center gap-2.5 border-b border-line py-2.5 pr-2 pl-4">
        <Link to={PAGES.night} search={{ id: night.id }} className={`flex min-h-10 min-w-0 flex-1 items-center font-semibold hover:text-indigo-200 ${night.cancelled ? "text-muted line-through" : ""}`}>
          <span>
            {when} · <Range startsAt={night.startsAt} endsAt={night.endsAt} zone={zone} />
          </span>
        </Link>
        {off && <Tag tone="off">{S.offNightTag}</Tag>}
        {night.cancelled && <Tag tone="muted">{S.cancelledTag}</Tag>}
        {night.movedFrom && !off && <Tag tone="warn">{S.movedFrom(weekdayOf(night.movedFrom, zone))}</Tag>}
        {night.started && <Tag tone="muted">{S.started}</Tag>}
        <Menu label={S.nightMenu(when)} items={items} />
      </div>
      {night.raids.length === 0 ? (
        <p className="py-3 pr-2 pl-4 text-sm text-muted">{S.noRaids}</p>
      ) : (
        <ul className="flex flex-col gap-1.5 pt-2 pr-2 pb-2.5 pl-4">
          {night.raids.map((raid) => (
            <RaidRow key={raid.id} data={data} raid={raid} night={night} weekStart={weekStart} manage={manage} onOpen={onOpen} onSettle={onSettle} />
          ))}
        </ul>
      )}
    </article>
  );
}

function RaidRow({
  data,
  raid,
  night,
  manage,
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
  const restore = () => void raidStateCall(raid.id, "restore").then((r) => onSettle(r, S.done.restored));
  const items: MenuItem[] =
    !manage || night.cancelled
      ? []
      : raid.cancelled
        ? [{ label: S.menu.restoreRaid, onPick: restore }]
        : [
            { label: S.menu.cancelRaid, onPick: () => void raidStateCall(raid.id, "cancel").then((r) => onSettle(r, S.done.cancelled, () => raidStateCall(raid.id, "restore"))) },
            ...(!raid.weekly && data.can.removeOffNight
              ? [{ label: off ? S.menu.removeRaid : S.menu.removeOneOff, danger: true, onPick: () => void removeRaidCall(raid.id).then((r) => onSettle(r, S.done.removed)) }]
              : []),
          ];
  return (
    <li className="flex items-center gap-3">
      {/* A cancelled raid is dimmed, but its Restore isn't. */}
      <span className={raid.cancelled ? "opacity-60" : ""}>
        <RaidTile raid={raid} />
      </span>
      <div className={`flex min-w-0 flex-1 flex-col ${raid.cancelled ? "opacity-60" : ""}`}>
        <span className={`font-medium ${raid.cancelled ? "line-through" : ""}`}>
          {raidTitle(raid)}
          <span className="sr-only"> ({raid.size})</span>
        </span>
        <span className="text-[13px] text-muted">{S.raidSub(raid.size, raid.cancelled)}</span>
      </div>
      {raid.cancelled && manage && !night.cancelled && (
        <button type="button" className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-line-strong px-3 text-sm whitespace-nowrap hover:bg-zinc-800" onClick={restore}>
          {S.restore}
        </button>
      )}
      <Menu label={S.raidMenu(raidLabel(raid))} items={items} />
    </li>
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
        <p className="max-w-[620px] text-sm text-muted">{coming ? S.weekly.intro(new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", month: "short", day: "numeric" }).format(new Date(coming.startsAt))) : S.weekly.introNone}</p>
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
          {/* In lockout-week order, Tuesday first, as the spec lists them. */}
          {[...data.weekly].sort((a, b) => ((a.weekday + 5) % 7) - ((b.weekday + 5) % 7) || a.hour * 60 + a.minute - (b.hour * 60 + b.minute)).map((w) => (
            <li key={w.id}>
              <WeeklyCard data={data} night={w} day={days[w.weekday - 1] ?? ""} onSettle={onSettle} />
            </li>
          ))}
        </ul>
      )}
      <p className="flex flex-wrap gap-x-4 gap-y-2 rounded-xl border border-line bg-[#0f0f12] px-4 py-3 text-[13px] text-muted">
        <span>
          {S.weekly.footerReset} <strong className="font-semibold text-zinc-200">{reset}</strong>.
        </span>
        <span>{S.weekly.footerOff}</span>
      </p>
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

const smallButton = "inline-flex min-h-10 shrink-0 items-center rounded-[9px] border border-line-strong px-3 text-sm whitespace-nowrap hover:bg-zinc-800";
const inlineSelect = "min-h-10 rounded-[9px] border border-line-strong bg-ground px-2.5 text-sm text-zinc-100";

/** The spec's weekly night: "Every Wednesday" with Starts at and Lasts on its header row, then its raids with Edit and Remove. */
function WeeklyCard({ data, night, day, onSettle }: { data: ScheduleData; night: ScheduleData["weekly"][number]; day: string; onSettle: Settle }) {
  const zoneShortName = zoneName(data.timezone);
  const timeIndex = START_TIMES.findIndex((t) => t.hour === night.hour && t.minute === night.minute);
  const range = `${rangeAt(night.hour, night.minute, night.lengthMinutes)} ${zoneShortName}`;
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string>();
  const items: MenuItem[] = data.can.manage ? [{ label: S.weekly.remove, danger: true, onPick: () => void removeWeeklyNightCall(night.id).then((r) => onSettle(r, S.done.removed)) }] : [];
  const W = S.weekly;
  return (
    <article aria-label={W.every(day)} className="overflow-hidden rounded-[14px] border border-line bg-surface">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-b border-line px-4 py-3.5">
        <div className="flex min-w-0 grow flex-col">
          <h3 className="text-base font-semibold">{W.every(day)}</h3>
          <p className="text-[13px] text-muted">
            <span className="whitespace-nowrap">{range}</span>
            {` · ${W.raidCount(night.raids.length)}`}
          </p>
        </div>
        {data.can.manage && (
          <>
            <label className="flex items-center gap-2 text-[13px] text-muted">
              {W.startsAt}
              <select
                className={inlineSelect}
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
              {zoneShortName}
            </label>
            <label className="flex items-center gap-2 text-[13px] text-muted">
              {W.lengthLabel}
              <select className={inlineSelect} value={night.lengthMinutes} onChange={(e) => void updateWeeklyCall(night.id, { lengthMinutes: Number(e.target.value) }).then((r) => onSettle(r, S.done.saved))}>
                {LENGTHS.map((m) => (
                  <option key={m} value={m}>
                    {S.length(m)}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <Menu label={S.nightMenu(W.every(day))} items={items} />
      </div>
      {night.raids.length !== 0 && (
        <ul>
          {night.raids.map((raid) => (
            <li key={raid.id} className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-2.5 first:border-t-0">
              <RaidTile raid={raid} />
              {editing === raid.id ? (
                <TitleForm
                  raid={raid}
                  onCancel={() => setEditing(undefined)}
                  onSave={(title) => void titleWeeklyRaidCall(raid.id, title).then((r) => onSettle(r, S.done.saved).then(() => setEditing(undefined)))}
                />
              ) : (
                <>
                  <span className="flex min-w-0 grow flex-col">
                    <span className="font-medium">
                      {raidTitle(raid)}
                      <span className="sr-only"> ({raid.size})</span>
                    </span>
                    <span className="text-[13px] text-muted">{S.raidSub(raid.size, false)}</span>
                  </span>
                  {data.can.manage && (
                    <>
                      <button type="button" className={smallButton} aria-label={W.editLabel(raidLabel(raid), day)} onClick={() => setEditing(raid.id)}>
                        {W.edit}
                      </button>
                      <button
                        type="button"
                        className={`${smallButton} text-red-300`}
                        aria-label={W.removeLabel(raidLabel(raid), day)}
                        onClick={() => void removeWeeklyRaidCall(raid.id).then((r) => onSettle(r, S.done.removed))}
                      >
                        {W.removeRaid}
                      </button>
                    </>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.can.manage && (
        <div className="flex flex-wrap gap-2 border-t border-line px-4 pt-2.5 pb-3.5">
          {adding ? (
            <>
              {data.instances.map((i) => (
                <button
                  key={i.code}
                  type="button"
                  className={`${smallButton} border-dashed text-indigo-200`}
                  aria-label={W.raidOptionLabel(i.name, i.size, day)}
                  onClick={() => void addWeeklyRaidCall(night.id, i.code).then((r) => onSettle(r, S.done.saved).then(() => setAdding(false)))}
                >
                  {W.raidOption(i.name, i.size)}
                </button>
              ))}
              <button type="button" className={smallButton} onClick={() => setAdding(false)}>
                {W.cancel}
              </button>
            </>
          ) : (
            <button type="button" className={`${smallButton} border-dashed text-indigo-200`} onClick={() => setAdding(true)}>
              {W.addRaid(day)}
            </button>
          )}
        </div>
      )}
    </article>
  );
}

function TitleForm({ raid, onSave, onCancel }: { raid: PageRaid | ScheduleData["weekly"][number]["raids"][number]; onSave: (title: string | null) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(raid.title ?? "");
  const id = useId();
  return (
    <form
      className="flex min-w-0 grow flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(title.trim() || null);
      }}
    >
      <span className="flex min-w-0 grow flex-col gap-1">
        <label htmlFor={id} className="text-[13px] text-muted">
          {S.weekly.titleLabel}
        </label>
        <input id={id} className="min-h-10 rounded-[9px] border border-line-strong bg-ground px-3 text-sm" value={title} maxLength={40} placeholder={raid.name} onChange={(e) => setTitle(e.target.value)} />
      </span>
      <button type="submit" className={smallButton}>
        {S.weekly.save}
      </button>
      <button type="button" className={smallButton} onClick={onCancel}>
        {S.weekly.cancel}
      </button>
    </form>
  );
}

export type ScheduleToast = Toast;
