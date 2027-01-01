import { useEffect, useState, type ReactNode } from "react";
import { RankedName, rankOf } from "../components/RankBadge.js";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { buttonClass, Gate, secondaryClass, type GateControl } from "../App.js";
import { Menu, type MenuItem } from "../components/Menu.js";
import { PageHeader } from "../components/PageHeader.js";
import { UpdatedJustNow } from "../LiveUpdates.js";
import { PAGES } from "../pages.js";
import { text } from "../text.js";
import {
  dayOf,
  fromNow,
  getNight, lockoutGone,
  mineCall,
  nightStateCall,
  refusedCode,
  removeNightCall,
  weekdayOf,
  type NightData,
  type NightPerson,
  type Sent,
  type Settle,
  type UndoCall,
  type SpecRole,
} from "./api.js";
import { ChangeNightDialog } from "./Changes.js";
import { TakeAttendanceDialog } from "./TakeAttendance.js";
import { useRaidControls } from "./Lockout.js";
import { NightWhen, Tag, ToastLine, useToast, wantedOn } from "./parts.js";
import { RoleBadge } from "../components/RoleBadge.js";
import { classText } from "../components/classColors.js";
import { CalledOutCard, RaidList, RaidStrip, Results, RoleSections, SearchBox, StateSwitch, matches, nameOf, useMedia } from "./NightWho.js";

// The Night page: one night's raids, and one list of who's coming, by role
// (Tanks, Healers, Damage, A to Z), each row with a role badge and its role
// in words. Officers change anyone's state, the night's day or time, and
// move or cancel a raid; a raider sees their own row on top with one big
// button. An Optional night lists who signed up instead of who called out.
// Once it has started, its raids' results take the raids' place.

const N = text.night;
const S = text.schedule;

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
  return <LiveNight key={id} id={id} raid={search.raid} guildId={result.data.guildId} control={control} />;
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
function LiveNight({ id, raid, guildId, control }: { id: string; raid: string | undefined; guildId: string; control: GateControl }) {
  const queries = useQueryClient();
  const key = ["guild", guildId, "night", id];
  const night = useQuery({ queryKey: key, queryFn: () => getNight(id) });
  const [toast, setToast] = useToast();
  const [open, setOpen] = useState<{ kind: "change" | "after" }>();
  const [q, setQ] = useState("");
  const navigate = useNavigate();
  // Opened at its raid once: a refresh or Back doesn't jump there again.
  const cameAt = () => void navigate({ to: PAGES.night, search: { id }, replace: true, resetScroll: false });
  const phone = !useMedia("(min-width: 1024px)");
  const wide = useMedia("(min-width: 1280px)");
  const huge = useMedia("(min-width: 2200px)");
  const big = useMedia("(min-width: 1760px)");
  const cells = huge ? 4 : big ? 3 : 2;
  const result = night.data;
  const refresh = () => queries.invalidateQueries({ queryKey: key });
  // A change's toast; a cancel's comes with Undo, which restores it.
  const settle = async (sent: Sent, done: string, undo?: UndoCall) => {
    const code = refusedCode(sent);
    // A switch shows what it saved, so it sends no words and gets no toast, only a refusal (option B).
    if (!code && done === "") {
      await refresh();
      return;
    }
    setToast(
      code
        ? { words: S.refusal(code), tone: "problem" }
        : {
            words: done,
            tone: "done",
            // A state switched back easily: only a brief "Saved ✓" (UX, Night D).
            ...(done === S.done.saved && !undo ? { brief: true } : {}),
            ...(undo
              ? {
                  undo: () => {
                    setToast(undefined);
                    // Refused (the night was cancelled meanwhile): say why, as any other change does.
                    void undo().then((back) => settle(back, ""));
                  },
                }
              : {}),
          },
    );
    await refresh();
  };
  const loaded = result?.status === "ok" ? result.data : undefined;
  const controls = useRaidControls({
    nights: loaded?.nights ?? [],
    weekDays: loaded?.weekDays ?? [],
    zone: loaded?.timezone ?? "UTC",
    manage: loaded?.can.manage ?? false,
    canRemove: loaded?.can.removeOffNight ?? false,
    settle: (sent, done, undo) => settle(sent, done, undo),
  });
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
  const finish = async (words: string) => {
    setOpen(undefined);
    setToast({ words, tone: "done" });
    await refresh();
  };
  // On a Mandatory night a signed-up Freelancer waits on the bench until an officer brings them in; from then on
  // they're an ordinary row. An Optional night has no bench: everyone there signed up.
  const onBench = (p: NightPerson) => !off && p.memberId !== null && !p.broughtIn;
  const benched = data.people.filter(onBench);
  const people = data.people.filter((p) => !onBench(p));
  // True while anyone's brought in, so the page keeps its layout when the last one is and only the bench closes.
  const withBench = !off && data.people.some((p) => p.memberId !== null);
  const yes = (p: NightPerson) => (off ? p.signedUp : !p.out);
  const me = data.people.find((p) => p.me);
  const inPeople = people.filter(yes);
  const roleCount = (r: SpecRole) => inPeople.filter((p) => p.role === r).length;
  const counts = { everyone: people.length, yes: inPeople.length, no: people.length - inPeople.length };
  // Your own row is on top for a quick Call out, and you're listed with everyone else too, marked You,
  // so the sections add up to the counts and search finds you (owner, 2026-12-30). On a raid night
  // nobody moves: those out stay in their role, dimmed, and Called out lists them (option B).
  const notIn = people.filter((p) => !yes(p));
  const others = off ? inPeople : people;
  const expects = !n.cancelled && n.raids.some((r) => !r.cancelled);
  // Owner, 2026-12-30 and 12-31: a raid night is measured against 40, the biggest raid size, whatever
  // its raids, since a raid night needs the whole roster;
  // an Optional one against its raids' sizes added up. Green at the target, yellow from 75%, red below.
  const liveRaids = n.cancelled ? [] : n.raids.filter((r) => !r.cancelled);
  const target = liveRaids.length === 0 ? null : wantedOn(n);
  const level = target === null ? null : barLevel(counts.yes, target);
  const manage = data.can.manage && live;
  const nightItems: MenuItem[] = !manage
    ? []
    : n.cancelled
      ? [{ label: N.restoreNight, onPick: () => void nightStateCall(n.id, "restore").then((r) => settle(r, N.done.restored)) }]
      : [
          { label: N.cancelNight, onPick: () => void nightStateCall(n.id, "cancel").then((r) => settle(r, N.done.cancelled, () => nightStateCall(n.id, "restore"))) },
          ...(!n.weekly && data.can.removeOffNight ? [{ label: N.removeNight, danger: true, onPick: () => void removeNightCall(n.id).then((r) => settle(r, N.done.removed)) }] : []),
        ];
  const title = `${dayOf(n.startsAt, zone)}`;
  const ran = n.started && !n.cancelled && n.raids.length !== 0;
  const Raids = wide ? RaidStrip : RaidList;
  const raids = ran ? <Results data={data} settle={settle} controls={controls} at={raid} onAt={cameAt} /> : <Raids data={data} settle={settle} controls={controls} />;
  const whoCard = (
    <section aria-labelledby="who-title" className="flex flex-col gap-2 rounded-[14px] border border-line bg-surface px-4 pt-3.5 pb-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="who-title" className="text-base font-bold">
          {off ? N.whoOff : N.who}
        </h3>
        <p className="text-[13px] font-semibold">
          {/* Out of the night's spots, as on the Schedule page. Called out has its own card. */}
          <span className={level ? LEVEL_TEXT[level] : off ? "text-indigo-200" : "text-[#4ade80]"}>{target !== null ? N.countOf(counts.yes, target) : off ? N.countUp(counts.yes) : N.countIn(counts.yes)}</span>
          {benched.length !== 0 && <span className="text-[#7dd3fc]">{` · ${N.onBench(benched.length)}`}</span>}
        </p>
      </div>
      <Bar part={counts.yes} whole={target ?? counts.everyone} bench={n.started ? 0 : benched.length} level={level} off={off} />
      <p className="text-[13px] text-muted">
        {target !== null && level !== "full" && level !== null && (
          <span className={`font-semibold ${LEVEL_TEXT[level]}`}>{`${N.short(target - counts.yes, target)} `}</span>
        )}
        {off ? N.ruleOff : `${N.ofThoseIn(N.roles(roleCount("TANK"), roleCount("HEALER"), roleCount("DAMAGE")))}${expects && !n.started ? ` ${N.rule}` : ""}`}
      </p>
      <SearchBox q={q} setQ={setQ} shown={data.people.filter((p) => matches(p, q)).length} of={data.people.length} wide={wide} />
    </section>
  );

  // Your own card sits in the narrow rail on a wide raid night, unless the bench takes its room.
  const rail = wide && !off && (!withBench || big);
  const freelancing = n.mine?.freelancer && <MyFreelancerRow data={data} onSettle={settle} rail={rail} />;
  const myRow = me ? <MyRow person={me} data={data} onSettle={settle} rail={rail} /> : freelancing;
  const bench = withBench ? { people: benched, side: wide } : undefined;
  // Called out leads a raid night; an Optional one leads with who signed up (owner, 2026-12-31).
  const outCells = off ? cells : rail ? 1 : 3;
  const notInCard = <CalledOutCard people={notIn} data={data} expects={expects} onSettle={settle} q={q} cells={wide ? outCells : 1} />;

  let body: ReactNode;
  // Wide, Not signed up would be most of the team in a narrow rail, its names cut to a letter: it goes below, in cells.
  if (wide && off) body = (
        <>
          {raids}
          {myRow}
          {whoCard}
          <RoleSections people={others} data={data} expects={expects} onSettle={settle} q={q} cells={cells} foldable={false} />
          {notInCard}
        </>
  );
  else if (wide && !rail) body = (
        // The bench needs the rail's room below 1760 px, so your row and Called out sit above the roles.
        <>
          {raids}
          {myRow}
          {whoCard}
          {notInCard}
          <RoleSections people={others} data={data} expects={expects} onSettle={settle} q={q} cells={2} foldable={false} bench={bench} />
        </>
  );
  else if (wide) body = (
        <>
          {raids}
          <div className="grid items-start gap-4 [--rail:300px] min-[1440px]:[--rail:330px] min-[1760px]:[--rail:372px] min-[2200px]:[--rail:400px] xl:grid-cols-[var(--rail)_minmax(0,1fr)]">
            <div className="flex flex-col gap-4 xl:sticky xl:top-20">
              {myRow}
              {notInCard}
            </div>
            <div className="flex min-w-0 flex-col gap-4">
              {whoCard}
              <RoleSections people={others} data={data} expects={expects} onSettle={settle} q={q} cells={withBench ? (huge ? 3 : 2) : cells} foldable={false} bench={bench} />
            </div>
          </div>
        </>
  );
  else if (phone) body = (
        <>
          {raids}
          {myRow}
          {whoCard}
          {!off && notInCard}
          <RoleSections people={others} data={data} expects={expects} onSettle={settle} q={q} cells={1} foldable bench={bench} />
          {off && notInCard}
        </>
  );
  else body = (
        <div className="grid grid-cols-12 items-start gap-5">
          {/* Results need the width; the raids before the night don't. */}
          <div className={ran ? "col-span-12" : "col-span-5 flex flex-col gap-4 lg:sticky lg:top-20"}>{raids}</div>
          <div className={`${ran ? "col-span-12" : "col-span-7"} flex flex-col gap-4`}>
            {myRow}
            {whoCard}
            {!off && notInCard}
            <RoleSections people={others} data={data} expects={expects} onSettle={settle} q={q} cells={1} foldable={false} bench={bench} />
            {off && notInCard}
          </div>
        </div>
  );

  return (
    <section className="flex flex-col gap-5" aria-labelledby="night-title">
      <PageHeader
        id="night-title"
        above={
          <Link to={PAGES.schedule} search={{ guild: data.guildId, team: data.teamId, ...(lockoutGone(data.weekStart) ? { tab: "past" as const } : {}) }} className="inline-flex min-h-8 items-center self-start pointer-coarse:min-h-11 text-sm text-indigo-300 hover:underline">
            {N.backLink}
          </Link>
        }
        eyebrow={N.eyebrow(data.teamName)}
        title={
          <span className={n.cancelled ? "text-muted line-through" : ""}>
            <NightWhen startsAt={n.startsAt} endsAt={n.endsAt} zone={zone} />
          </span>
        }
        intro={
          <div className="flex flex-col gap-2">
            {!n.started && <p>{N.soon(fromNow(n.startsAt))}</p>}
            <div className="flex flex-wrap gap-2">
              {off ? <Tag tone="off">{S.offNightTag}</Tag> : <Tag tone="muted">{S.mandatoryTag}</Tag>}
              {n.cancelled && <Tag tone="muted">{S.cancelledTag}</Tag>}
              {n.movedFrom && <Tag tone="warn">{S.movedFrom(weekdayOf(n.movedFrom, zone, "short"))}</Tag>}
              {n.started && <Tag tone="muted">{n.ended ? S.ended : S.started}</Tag>}
            </div>
            <UpdatedJustNow guildId={data.guildId} />
          </div>
        }
        actions={
          <>
            {data.marks && !n.cancelled && expects && (
              <button type="button" className={secondaryClass} onClick={() => setOpen({ kind: "after" })}>
                {N.after.button}
              </button>
            )}
            {manage && !n.cancelled && (
              <button type="button" className={secondaryClass} onClick={() => setOpen({ kind: "change" })}>
                {N.editNight}
              </button>
            )}
            {nightItems.length > 0 && (
              <span className="max-sm:hidden">
                <Menu label={S.nightMenu(title)} items={nightItems} />
              </span>
            )}
          </>
        }
        titleAction={nightItems.length > 0 && <Menu label={S.nightMenu(title)} items={nightItems} />}
      />

      {body}

      {open?.kind === "change" && (
        <ChangeNightDialog
          night={{ ...n, signedUp: n.counts.signedUp }}
          zone={zone}
          weekDays={data.weekDays}
          onClose={() => setOpen(undefined)}
          onDone={(w) => void finish(w)}
        />
      )}
      {open?.kind === "after" && <TakeAttendanceDialog data={data} onClose={() => setOpen(undefined)} onChanged={refresh} />}
      {controls.dialog}
      <ToastLine toast={toast} onClose={() => setToast(undefined)} />
    </section>
  );
}

function RoleLine({ person }: { person: NightPerson }) {
  return (
    <span className="text-sm text-muted">
      <span>{N.role[person.role]}</span>
      {person.offRole && <span>{` · OS ${N.role[person.offRole]}${person.offSpec ? ` (${person.offSpec})` : ""}`}</span>}
    </span>
  );
}

/** A Freelancer who hasn't signed up isn't in the lists, so their own card carries only the switch. */
function MyFreelancerRow({ data, onSettle, rail }: { data: NightData; onSettle: Settle; rail: boolean }) {
  const n = data.night;
  if (n.started || n.cancelled || !n.raids.some((r) => !r.cancelled)) return null;
  const sign = async () => onSettle(await mineCall(n.id, { signedUp: true }), "");
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-accent-line p-3">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="min-w-0 font-medium">
          <RankedName rank="FREELANCER" className={classText(data.notUp?.wowClass ?? null)}>
            {data.notUp?.name ? `${data.notUp.name} · ${N.you}` : N.you}
          </RankedName>
        </span>
        <span className="text-sm text-muted">{N.mine.notUp}</span>
      </div>
      <button type="button" className={`${buttonClass} ${rail ? "w-full" : "max-lg:w-full"}`} onClick={() => void sign()}>
        {N.mine.signUp}
      </button>
    </div>
  );
}

/** The raider's own row, on top, with the In / Out switch one size up (full width under the words on phones and in the rail). */
function MyRow({ person, data, onSettle, rail }: { person: NightPerson; data: NightData; onSettle: Settle; rail: boolean }) {
  const n = data.night;
  const off = n.kind === "OFF_NIGHT";
  const signsUp = off || person.memberId !== null;
  const yes = signsUp ? person.signedUp : !person.out;
  const waiting = !off && person.memberId !== null && !person.broughtIn;
  const canChange = !n.started && !n.cancelled && n.raids.some((r) => !r.cancelled);
  const state = waiting ? N.mine.bench : off ? (yes ? N.mine.up : N.mine.notUp) : yes ? N.mine.in : N.mine.out;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-accent-line p-3">
      <RoleBadge role={person.role} off={person.offRole} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="min-w-0">
          <RankedName rank={rankOf(person.type, person.lead)} className={`font-medium ${classText(person.wowClass)}`}>{`${nameOf(person)} · ${N.you}`}</RankedName>
        </span>
        <span className={`text-sm ${waiting ? "text-sky-300" : yes ? "text-green-300" : "text-amber-300"}`}>{state}</span>
        <RoleLine person={person} />
      </div>
      {canChange && (
        // Inside the card, full width under the words on phones, never pinned over the page (UX).
        <div className={rail ? "basis-full" : "max-lg:basis-full"}>
          <StateSwitch person={person} data={data} onSettle={onSettle} mine fill={rail} />
        </div>
      )}
    </div>
  );
}

// The Who's coming bar's rule (owner, 2026-12-30). Fixed for now, named so they can become
// officers' settings later (docs/future-features.md).
/** Yellow from this share of the target (30 of 40); red below it. */
const NEAR_SHARE = 0.75;
type BarLevel = "full" | "near" | "low";
function barLevel(n: number, target: number): BarLevel {
  return n >= target ? "full" : n >= Math.ceil(target * NEAR_SHARE) ? "near" : "low";
}
const LEVEL_TEXT: Record<BarLevel, string> = { full: "text-[#4ade80]", near: "text-[#facc15]", low: "text-[#f87171]" };
const LEVEL_FILL: Record<BarLevel, string> = {
  full: "[&::-moz-progress-bar]:bg-[#22c55e] [&::-webkit-progress-value]:bg-[#22c55e]",
  near: "[&::-moz-progress-bar]:bg-[#facc15] [&::-webkit-progress-value]:bg-[#facc15]",
  low: "[&::-moz-progress-bar]:bg-[#ef4444] [&::-webkit-progress-value]:bg-[#ef4444]",
};

const STRIPES =
  "[&::-moz-progress-bar]:bg-[repeating-linear-gradient(45deg,#0284c7_0_5px,#0b2233_5px_10px)] [&::-webkit-progress-value]:bg-[repeating-linear-gradient(45deg,#0284c7_0_5px,#0b2233_5px_10px)]";

/** How full it is; after that, stripes for how much of the gap the bench could fill. The colour comes only from those in. */
function Bar({ part, whole, bench, level, off }: { part: number; whole: number; bench: number; level: BarLevel | null; off: boolean }) {
  const fill = level ? LEVEL_FILL[level] : off ? "[&::-moz-progress-bar]:bg-indigo-500 [&::-webkit-progress-value]:bg-indigo-500" : LEVEL_FILL.full;
  const max = Math.max(whole, 1);
  const striped = bench !== 0 && part < max;
  return (
    // Two bars, one over the other: a page can't set widths in style (the security policy), and a progress bar needs none.
    <div aria-hidden="true" className="relative h-2 overflow-hidden rounded-full bg-zinc-800">
      {striped && <progress value={Math.min(part + bench, max)} max={max} className={`absolute inset-0 block size-full bg-transparent [&::-webkit-progress-bar]:bg-transparent ${STRIPES}`} />}
      <progress
        value={Math.min(part, max)}
        max={max}
        className={`absolute inset-0 block size-full bg-transparent [&::-webkit-progress-bar]:bg-transparent ${striped ? "" : "[&::-moz-progress-bar]:rounded-full [&::-webkit-progress-value]:rounded-full"} ${fill}`}
      />
    </div>
  );
}
