import { useEffect, useId, useState } from "react";
import { Link, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { buttonClass, Gate, secondaryClass, type GateControl } from "../App.js";
import { Menu, type MenuItem } from "../components/Menu.js";
import { UpdatedJustNow } from "../LiveUpdates.js";
import { PAGES } from "../pages.js";
import { text } from "../text.js";
import {
  dayOf,
  getNight,
  mineCall,
  nightStateCall,
  personCall,
  raidStateCall,
  refusedCode,
  removeNightCall,
  shortDate,
  clockOf,
  weekdayOf,
  zoneName,
  type NightData,
  type NightPerson,
  type Sent,
  type Settle,
  type SpecRole,
} from "./api.js";
import { ChangeNightDialog } from "./Changes.js";
import { AfterNightDialog } from "./AfterNight.js";
import { RaidTile, Range, Tag, ToastLine, raidLabel, useToast } from "./parts.js";
import { ROLE_STYLE, RoleBadge } from "../components/RoleBadge.js";
import { ClassColorsButton, rowTint, useClassColors } from "../components/ClassColors.js";

// The Night page: one night's raids, and one list of who's coming, by role
// (Tanks, Healers, Damage, A to Z), each row with a role badge and its role
// in words. Officers change anyone's state, the night's day or time, and
// move or cancel a raid; a raider sees their own row on top with one big
// button. Off-night raids list who signed up instead of who called out.

const N = text.night;
const S = text.schedule;
const ROLES: SpecRole[] = ["TANK", "HEALER", "DAMAGE"];
type Filter = "everyone" | "yes" | "no";

export function NightPage() {
  return <Gate wide open={(_person, control) => <Night control={control} />} />;
}

function Night({ control }: { control: GateControl }) {
  const search = useSearch({ from: "/night" });
  const id = search.id ?? "00000000-0000-0000-0000-000000000000";
  const first = useQuery({ queryKey: ["night", id], queryFn: () => getNight(id), enabled: search.id !== undefined });
  const result = first.data;
  useEffect(() => {
    if (!result) return;
    if (result.status === "signedOut") control.signedOut();
    if (result.status === "closed" && result.reason !== "not_allowed") control.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);
  // No night in the address: nothing to look up.
  if (search.id === undefined) return <Gone />;
  if (!result || result.status === "signedOut") return <Loading />;
  if (result.status === "notFound") return <Gone />;
  if (result.status === "closed") return result.reason === "not_allowed" ? <p className="text-zinc-300">{N.noAccess}</p> : <Loading />;
  if (result.status !== "ok") return <p role="alert">{text.unreachable}</p>;
  return <LiveNight key={id} id={id} guildId={result.data.guildId} control={control} />;
}

function Loading() {
  return (
    <p className="text-sm text-muted" role="status">
      {text.loading}
    </p>
  );
}

function Gone() {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-zinc-300">{N.gone}</p>
      <Link to={PAGES.schedule} className={secondaryClass}>
        {N.back}
      </Link>
    </div>
  );
}

/** The night under its guild's key, so live updates refetch it. */
function LiveNight({ id, guildId, control }: { id: string; guildId: string; control: GateControl }) {
  const queries = useQueryClient();
  const key = ["guild", guildId, "night", id];
  const night = useQuery({ queryKey: key, queryFn: () => getNight(id) });
  const [toast, setToast] = useToast();
  const [open, setOpen] = useState<{ kind: "change" | "after" }>();
  const [filter, setFilter] = useState<Filter>("everyone");
  const [classMode, toggleClassMode] = useClassColors();
  const chips = useId();
  const result = night.data;
  useEffect(() => {
    if (result?.status === "signedOut") control.signedOut();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);
  if (!result) return <Loading />;
  if (result.status === "notFound") return <Gone />;
  if (result.status !== "ok") return <p className="text-zinc-300">{result.status === "closed" ? N.noAccess : text.unreachable}</p>;
  const data: NightData = result.data;
  const n = data.night;
  const zone = data.timezone;
  const off = n.kind === "OFF_NIGHT";
  const live = !n.started;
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
  const yes = (p: NightPerson) => (off ? p.signedUp : !p.out);
  const shown = data.people.filter((p) => filter === "everyone" || (filter === "yes" ? yes(p) : !yes(p)));
  const me = data.people.find((p) => p.me);
  const inPeople = data.people.filter(yes);
  const roleCount = (r: SpecRole) => inPeople.filter((p) => p.role === r).length;
  const counts = { everyone: data.people.length, yes: inPeople.length, no: data.people.length - inPeople.length };
  const expects = !n.cancelled && n.raids.some((r) => !r.cancelled);
  const manage = data.can.manage && live;
  const nightItems: MenuItem[] = !manage
    ? []
    : n.cancelled
      ? [{ label: N.restoreNight, onPick: () => void nightStateCall(n.id, "restore").then((r) => settle(r, N.done.restored)) }]
      : [
          { label: N.cancelNight, onPick: () => void nightStateCall(n.id, "cancel").then((r) => settle(r, N.done.cancelled)) },
          ...(off && data.can.removeOffNight ? [{ label: N.removeOffNight, danger: true, onPick: () => void removeNightCall(n.id).then((r) => settle(r, N.done.removed)) }] : []),
        ];
  const title = `${dayOf(n.startsAt, zone)}`;

  return (
    <section className="flex flex-col gap-5" aria-labelledby="night-title">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm font-medium text-indigo-300">{N.eyebrow(data.teamName)}</p>
            <UpdatedJustNow guildId={data.guildId} />
          </div>
          <h2 id="night-title" className={`flex flex-wrap items-baseline gap-x-3 text-2xl font-semibold ${n.cancelled ? "text-muted line-through" : ""}`}>
            <span>{title}</span>
            <span className="text-xl font-normal text-zinc-300">
              <Range startsAt={n.startsAt} endsAt={n.endsAt} zone={zone} />
            </span>
          </h2>
          <div className="flex flex-wrap gap-2">
            {off && <Tag tone="off">{S.offNightTag}</Tag>}
            {n.cancelled && <Tag tone="muted">{S.cancelledTag}</Tag>}
            {n.movedFrom && !off && <Tag tone="warn">{S.movedFrom(weekdayOf(n.movedFrom, zone))}</Tag>}
            {n.started && <Tag tone="muted">{S.started}</Tag>}
          </div>
          <Link to={PAGES.schedule} search={{ guild: data.guildId, team: data.teamId }} className="inline-flex min-h-11 items-center text-indigo-300 underline">
            {N.back}
          </Link>
        </div>
        <div className="flex items-center gap-2">
          {data.marks && !n.cancelled && expects && (
            <button type="button" className={secondaryClass} onClick={() => setOpen({ kind: "after" })}>
              {N.after.button}
            </button>
          )}
          {manage && !n.cancelled && (
            <button type="button" className={secondaryClass} onClick={() => setOpen({ kind: "change" })}>
              {off ? N.editOffNight : N.changeDay}
            </button>
          )}
          <Menu label={S.nightMenu(title)} items={nightItems} />
        </div>
      </header>

      <div className="grid gap-5 lg:grid-cols-12 lg:items-start">
        <section
          aria-label={N.raidsLabel}
          tabIndex={0}
          className="flex flex-col gap-3 lg:sticky lg:top-20 lg:col-span-5 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto lg:overscroll-contain"
        >
          <h3 className="text-lg font-semibold">{N.raidsHeading}</h3>
          {n.raids.length === 0 ? (
            <p className="text-muted">{N.noRaids}</p>
          ) : (
            n.raids.map((raid) => {
              const items: MenuItem[] =
                !manage || n.cancelled
                  ? []
                  : raid.cancelled
                    ? [{ label: N.restoreRaid, onPick: () => void raidStateCall(raid.id, "restore").then((r) => settle(r, N.done.restored)) }]
                    : [
                        { label: N.cancelRaid, onPick: () => void raidStateCall(raid.id, "cancel").then((r) => settle(r, N.done.cancelled)) },
                      ];
              return (
                <article key={raid.id} aria-label={raidLabel(raid)} className="flex items-center gap-3 rounded-xl border border-line bg-surface p-3">
                  <RaidTile raid={raid} />
                  <div className={`flex min-w-0 flex-1 flex-col ${raid.cancelled ? "text-muted line-through" : ""}`}>
                    <span className="font-medium">{raid.title ?? `${raid.name} (${raid.size})`}</span>
                    {raid.title && <span className="text-sm text-muted">{`${raid.name} (${raid.size})`}</span>}
                  </div>
                  {raid.cancelled && <Tag tone="muted">{S.cancelledTag}</Tag>}
                  <Menu label={N.raidMenu(raidLabel(raid))} items={items} />
                </article>
              );
            })
          )}
        </section>

        <section aria-labelledby="who-title" className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-4 lg:col-span-7">
          <h3 id="who-title" className="text-lg font-semibold">
            {off ? N.whoOff : N.who}
          </h3>
          <div className="flex flex-col gap-2">
            <Bar part={counts.yes} whole={counts.everyone} off={off} />
            <p className="font-medium">{off ? N.barOff(counts.yes, counts.everyone) : N.bar(counts.yes, counts.no)}</p>
            <p className="text-sm text-zinc-300">{N.roles(roleCount("TANK"), roleCount("HEALER"), roleCount("DAMAGE"))}</p>
            <p className="text-sm text-muted">{off ? N.ruleOff : N.rule}</p>
          </div>
          <div className="flex flex-wrap items-start justify-between gap-2">
          <fieldset className="flex flex-wrap gap-2">
            <legend className="sr-only">{N.filters.label}</legend>
            {(["everyone", "yes", "no"] as const).map((f) => {
              const label = f === "everyone" ? N.filters.everyone : f === "yes" ? (off ? N.filters.signedUp : N.filters.in) : off ? N.filters.notSignedUp : N.filters.out;
              return (
                <label
                  key={f}
                  className="relative flex min-h-11 cursor-pointer items-center rounded-full border border-line-strong bg-zinc-900 px-3 has-checked:border-indigo-400 has-checked:bg-accent-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-indigo-300"
                >
                  <input type="radio" name={chips} className="absolute inset-0 m-0 size-full cursor-pointer appearance-none rounded-full opacity-0" checked={filter === f} onChange={() => setFilter(f)} />
                  {N.filterCount(label, counts[f])}
                </label>
              );
            })}
          </fieldset>
          <ClassColorsButton on={classMode} onToggle={toggleClassMode} />
          </div>
          {me && <MyRow person={me} data={data} onSettle={settle} classMode={classMode} />}
          {shown.length === 0 ? (
            <p className="text-muted">{N.nobody}</p>
          ) : (
            ROLES.map((role) => {
              const group = shown.filter((p) => p.role === role && !p.me);
              if (group.length === 0) return null;
              return (
                <div key={role} className="flex flex-col gap-2">
                  <p className={`flex items-center gap-2 border-t pt-2 text-xs font-semibold uppercase tracking-wide ${ROLE_STYLE[role].divider}`}>
                    {`${N.group[role]} ${group.length}`}
                  </p>
                  <ul className="flex flex-col gap-2">
                    {group.map((p) => (
                      <PersonRow key={p.teamMemberId} person={p} data={data} expects={expects} onSettle={settle} classMode={classMode} />
                    ))}
                  </ul>
                </div>
              );
            })
          )}
        </section>
      </div>

      {open?.kind === "change" && (
        <ChangeNightDialog
          night={{ id: n.id, kind: n.kind, startsAt: n.startsAt, lengthMinutes: n.lengthMinutes }}
          zone={zone}
          weekDays={data.weekDays}
          onClose={() => setOpen(undefined)}
          onDone={(w) => void finish(w)}
        />
      )}
      {open?.kind === "after" && <AfterNightDialog data={data} onClose={() => setOpen(undefined)} onChanged={refresh} />}
      <ToastLine toast={toast} onClose={() => setToast(undefined)} />
    </section>
  );
}

function RoleLine({ person }: { person: NightPerson }) {
  return (
    <span className="text-sm">
      <span className={ROLE_STYLE[person.role].words}>{N.role[person.role]}</span>
      {person.offRole && <span className="text-muted">{` · OS ${N.role[person.offRole]}${person.offSpec ? ` (${person.offSpec})` : ""}`}</span>}
    </span>
  );
}

const nameOf = (p: NightPerson) => p.name ?? N.noMain;

function stateLine(p: NightPerson, data: NightData) {
  const zone = data.timezone;
  const when = (iso: string) => `${shortDate(iso, zone)}, ${clockOf(iso, zone)} ${zoneName(zone)}`;
  if (data.night.kind === "OFF_NIGHT") return p.signedUp && p.signedUpAt ? N.signedUpAt(when(p.signedUpAt)) : N.notSignedUp;
  if (p.out && p.outByMe) return N.markedByYou;
  return p.out && p.outAt ? N.calledOut(when(p.outAt)) : null;
}

function PersonRow({ person, data, expects, onSettle, classMode }: { person: NightPerson; data: NightData; expects: boolean; onSettle: Settle; classMode: boolean }) {
  const off = data.night.kind === "OFF_NIGHT";
  const line = stateLine(person, data);
  const detail = N.detail(person.wowClass ? (N.classes[person.wowClass] ?? person.wowClass) : "", person.spec, N.place[person.type]);
  return (
    <li className={`flex flex-wrap items-center gap-3 rounded-lg p-2 ${rowTint(classMode, person.wowClass, ROLE_STYLE[person.role].row)}`}>
      <RoleBadge role={person.role} off={person.offRole} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{nameOf(person)}</span>
        {line ? <span className={`text-sm ${off ? "text-indigo-200" : "text-amber-300"}`}>{line}</span> : <span className="text-sm text-muted">{detail}</span>}
        <RoleLine person={person} />
      </div>
      {data.can.attendance && expects && <StateSwitch person={person} data={data} onSettle={onSettle} />}
    </li>
  );
}

/** Two native radios drawn as a segmented control: In (green) and Out (amber), or Signed up and Not signed up. */
function StateSwitch({ person, data, onSettle }: { person: NightPerson; data: NightData; onSettle: Settle }) {
  const name = useId();
  const off = data.night.kind === "OFF_NIGHT";
  const yes = off ? person.signedUp : !person.out;
  const options = off
    ? [
        { value: true, label: N.states.up, on: "has-checked:bg-indigo-600" },
        { value: false, label: N.states.notUp, on: "has-checked:bg-zinc-600" },
      ]
    : [
        { value: true, label: N.states.in, on: "has-checked:bg-green-700" },
        { value: false, label: N.states.out, on: "has-checked:bg-amber-700" },
      ];
  return (
    <fieldset className="flex overflow-hidden rounded-lg border border-line-strong">
      <legend className="sr-only">{off ? N.signUpLabel(nameOf(person)) : N.stateLabel(nameOf(person))}</legend>
      {options.map((o) => (
        <label key={o.label} className={`relative flex min-h-11 cursor-pointer items-center px-3 text-sm font-medium has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-indigo-300 ${o.on}`}>
          <input
            type="radio"
            name={name}
            className="absolute inset-0 m-0 size-full cursor-pointer appearance-none opacity-0"
            checked={yes === o.value}
            onChange={() => void personCall(data.night.id, person.teamMemberId, off ? { signedUp: o.value } : { out: !o.value }).then((r) => onSettle(r, S.done.saved))}
          />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}

/** The raider's own row, on top, with one large button (sticky at the bottom on phones). */
function MyRow({ person, data, onSettle, classMode }: { person: NightPerson; data: NightData; onSettle: Settle; classMode: boolean }) {
  const n = data.night;
  const off = n.kind === "OFF_NIGHT";
  const yes = off ? person.signedUp : !person.out;
  const canChange = !n.started && !n.cancelled && n.raids.some((r) => !r.cancelled);
  const state = off ? (yes ? N.mine.up : N.mine.notUp) : yes ? N.mine.in : N.mine.out;
  const label = off ? (yes ? N.mine.cancelSignUp : N.mine.signUp) : yes ? N.mine.callOut : N.mine.imIn;
  return (
    <div className={`flex flex-wrap items-center gap-3 rounded-lg border border-accent-line p-3 ${rowTint(classMode, person.wowClass, ROLE_STYLE[person.role].row)}`}>
      <RoleBadge role={person.role} off={person.offRole} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{`${nameOf(person)} · ${N.you}`}</span>
        <span className={`text-sm ${yes ? "text-green-300" : "text-amber-300"}`}>{state}</span>
        <RoleLine person={person} />
      </div>
      {canChange && (
        <div className="fixed inset-x-0 bottom-16 z-20 border-t border-line bg-bar p-3 lg:static lg:border-0 lg:bg-transparent lg:p-0">
          <button
            type="button"
            className={`${buttonClass} w-full lg:w-auto`}
            onClick={() => void mineCall(n.id, off ? { signedUp: !yes } : { out: yes }).then((r) => onSettle(r, S.done.saved))}
          >
            {label}
          </button>
        </div>
      )}
    </div>
  );
}

function Bar({ part, whole, off }: { part: number; whole: number; off: boolean }) {
  return (
    <progress
      value={part}
      max={Math.max(whole, 1)}
      aria-hidden="true"
      className={`h-2 w-full overflow-hidden rounded-full bg-zinc-800 [&::-moz-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-zinc-800 [&::-webkit-progress-value]:rounded-full ${off ? "[&::-moz-progress-bar]:bg-indigo-500 [&::-webkit-progress-value]:bg-indigo-500" : "[&::-moz-progress-bar]:bg-green-500 [&::-webkit-progress-value]:bg-green-500"}`}
    />
  );
}
