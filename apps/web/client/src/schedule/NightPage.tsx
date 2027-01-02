import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useDismiss } from "../components/useDismiss.js";
import { GroupBySwitch, useGrouping } from "../components/RosterPanels.js";
import { RankedName, rankOf } from "../components/RankBadge.js";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Gate, secondaryClass, type GateControl } from "../App.js";
import { Menu, type MenuItem } from "../components/Menu.js";
import { UpdatedJustNow } from "../LiveUpdates.js";
import { PAGES } from "../pages.js";
import { text } from "../text.js";
import {
  dayOf,
  fromNow,
  getNight, lockoutGone,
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
import { StartedNight } from "./StartedNight.js";
import { LineupButton, LineupNotes } from "../lineup/NightLineup.js";
import { TakeAttendanceDialog } from "./TakeAttendance.js";
import { useRaidControls } from "./Lockout.js";
import { barLevel, type BarLevel, LEVEL_FILL, NightWhen, ToastLine, useToast, wantedOn } from "./parts.js";
import { RoleBadge } from "../components/RoleBadge.js";
import { classText } from "../components/classColors.js";
import { CalledOutLine, NightRoster, OptionalRoster, RaidStrip, RaidsFolded, MySignUp, SearchBox, StateSwitch, matches, nameOf, NIGHT_GROUPINGS, useMedia, useOutLast } from "./NightWho.js";

// The Night page, layout B (owner and UX, 2027-01-01; build-spec.md in
// /mnt/project-files/reviews/ux-night-roster/): the roster first. One line
// with the night and its buttons, one with the raids (or, once it has started,
// their results) and your own card, one with who's coming, Called out, Group
// by and search, then the roster as panels by role or class. Officers change
// anyone's state, the night's day or time, and move or cancel a raid. An
// Optional night lists who signed up, with Not signed up below. Phones stack
// it, the raids folded into one line.

const N = text.night;
const S = text.schedule;

export function NightPage() {
  return <Gate wide tight open={(_person, control) => <Night control={control} />} />;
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
  return <LiveNight key={id} id={id} raid={search.raid} who={search.who === 1} guildId={result.data.guildId} control={control} />;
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
function LiveNight({ id, raid, who, guildId, control }: { id: string; raid: string | undefined; who: boolean; guildId: string; control: GateControl }) {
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
  const [grouping, setGrouping] = useGrouping("rc-night-group", NIGHT_GROUPINGS);
  // Phones, on an Optional night: which box the tabs show, for this night.
  const [tabOf, setTabOf] = useState<{ id: string; tab: "up" | "not" }>();
  const tab = tabOf?.id === id ? tabOf.tab : null;
  const setTab = (t: "up" | "not") => setTabOf({ id, tab: t });
  const tabsId = useId();
  const result = night.data;
  const refresh = () => queries.invalidateQueries({ queryKey: key });
  // A change's toast; a cancel's comes with Undo, which restores it.
  const settle = async (sent: Sent, done: string, undo?: UndoCall, brief = false) => {
    const code = refusedCode(sent);
    // A switch shows what it saved, so it sends no words and gets no toast, only a refusal (option B).
    // An earlier refusal goes, as it no longer holds; a toast with an Undo stays.
    if (!code && done === "") {
      setToast((t) => (t?.tone === "problem" ? undefined : t));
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
            ...(brief || (done === S.done.saved && !undo) ? { brief: true } : {}),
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
  // Those out go last as the page opened, and again when the grouping changes (owner, 2027-01-01).
  // Reset on a new grouping, and when Edit night changes the night's kind.
  const outLast = useOutLast(loaded?.people ?? [], loaded?.night.kind === "MANDATORY", `${grouping} ${loaded?.night.kind}`);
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
  // A started night with a raid still on it; with every raid cancelled there's nothing to mark (QA).
  const ran = n.started && !n.cancelled && n.raids.some((r) => !r.cancelled);
  // Once it has started: who was in each raid, with everyone's mark, in place of who's coming (UX's started-night spec).
  const started = ran ? <StartedNight data={data} settle={settle} controls={controls} at={raid} onAt={cameAt} phone={phone} /> : null;
  const freelancing = n.mine?.freelancer && <MyFreelancerRow data={data} onSettle={settle} />;
  const myRow = me ? <MyRow person={me} data={data} onSettle={settle} /> : freelancing;
  // The kind and when, then what happened to the night, in muted words on the top line (layout B).
  const kindWhen = N.kindWhen(off ? S.offNightTag : S.mandatoryTag, n.started ? null : fromNow(n.startsAt));
  const states = [n.cancelled ? S.cancelledTag : null, n.started ? (n.ended ? S.ended : S.started) : null].filter((w) => w !== null);
  const moved = n.movedFrom ? S.movedFrom(weekdayOf(n.movedFrom, zone, "short")) : null;
  const backLink = (
    <Link to={PAGES.schedule} search={{ guild: data.guildId, team: data.teamId, ...(lockoutGone(data.weekStart) ? { tab: "past" as const } : {}) }} className="inline-flex min-h-8 shrink-0 items-center text-sm text-indigo-300 hover:underline pointer-coarse:min-h-11">
      {N.backLink}
    </Link>
  );
  const heading = (
    <h2 id="night-title" className={`font-bold ${phone ? "text-[24px] leading-tight" : "text-[21px] leading-7 whitespace-nowrap"} ${n.cancelled ? "text-muted line-through" : ""}`}>
      <NightWhen startsAt={n.startsAt} endsAt={n.endsAt} zone={zone} />
    </h2>
  );
  const kindLine = (
    <span className="text-[13px] text-muted">
      {[kindWhen, ...states].join(" · ")}
      {moved && <span className="text-amber-300">{` · ${moved}`}</span>}
    </span>
  );
  const attendanceButton = !ran && data.can.attendance && data.marks && !n.cancelled && expects && (
    <button type="button" className={`${secondaryClass} min-h-11`} onClick={() => setOpen({ kind: "after" })}>
      {N.after.button}
    </button>
  );
  const editButton = !ran && manage && !n.cancelled && (
    <button type="button" className={`${secondaryClass} min-h-11 ${phone ? "w-full" : ""}`} onClick={() => setOpen({ kind: "change" })}>
      {N.editNight}
    </button>
  );
  const menu = nightItems.length > 0 && <Menu label={S.nightMenu(title)} items={nightItems} />;
  const search = <SearchBox q={q} setQ={setQ} shown={data.people.filter((p) => matches(p, q)).length} of={data.people.length} wide={!phone} />;
  const countWords = (
    <p className="text-[13px] font-semibold whitespace-nowrap">
      {/* Out of the night's spots, as on the Schedule page. */}
      <span className={level ? LEVEL_TEXT[level] : off ? "text-indigo-200" : "text-[#4ade80]"}>{target !== null ? N.countOf(counts.yes, target) : off ? N.countUp(counts.yes) : N.countIn(counts.yes)}</span>
      {benched.length !== 0 && <span className="text-[#7dd3fc]">{` · ${N.onBench(benched.length)}`}</span>}
    </p>
  );
  const short = target !== null && level !== "full" && level !== null && <span className={`text-[13px] font-semibold whitespace-nowrap ${LEVEL_TEXT[level]}`}>{off ? N.shortOff(target - counts.yes) : N.short(target - counts.yes, target)}</span>;
  const bar = <Bar part={counts.yes} whole={target ?? counts.everyone} bench={n.started ? 0 : benched.length} level={level} off={off} />;
  const groupBy = <GroupBySwitch quiet choices={NIGHT_GROUPINGS.map((g) => ({ value: g, label: text.rosterPanels.grouping[g] }))} grouping={grouping} onChange={setGrouping} />;
  // Called out is one line on a raid night; an Optional night's Not signed up is a panel under the roster.
  const outLine = !off && <CalledOutLine people={notIn} onShow={(p) => !matches(p, q) && setQ("")} />;
  // It opens on Signed up, or on Not signed up while nobody has, chosen once as the night loads, so a sign-up
  // (this page's or a live one) never moves the officer to the other tab (Engineering).
  const firstTab = inPeople.length > 0 ? "up" : "not";
  if (off && tab === null) setTab(firstTab);
  const shownTab = tab ?? firstTab;
  const roster = off ? (
    phone ? (
      <div role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${shownTab}`}>
        <OptionalRoster signedUp={inPeople} notUp={notIn} data={data} expects={expects} onSettle={settle} q={q} grouping={grouping} only={shownTab} />
      </div>
    ) : (
      <OptionalRoster signedUp={inPeople} notUp={notIn} data={data} expects={expects} onSettle={settle} q={q} grouping={grouping} />
    )
  ) : (
    <NightRoster people={others} data={data} expects={expects} onSettle={settle} q={q} grouping={grouping} outLast={outLast} phone={phone} bench={withBench ? benched : undefined} />
  );

  let body: ReactNode;
  if (phone)
    body = (
      <>
        <header className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            {backLink}
            {menu}
          </div>
          {heading}
          <p className="flex flex-wrap items-center gap-x-1">
            <span className="text-[13px] text-muted">{`${data.teamName} · `}</span>
            {kindLine}
          </p>
          <UpdatedJustNow guildId={data.guildId} />
          {(editButton || data.lineup?.state) && (
            <div className="grid grid-cols-2 gap-2.5">
              <LineupButton data={data} fill stateShown={false} />
              {editButton}
            </div>
          )}
          {attendanceButton}
          <LineupNotes data={data} warningsOnly={ran} />
        </header>
        {started ?? (
          <>
        <RaidsFolded data={data} settle={settle} controls={controls} />
        {myRow}
        {off ? (
          <>
            <UpTabs id={tabsId} tab={shownTab} onTab={setTab} up={<span className={level ? LEVEL_TEXT[level] : "text-indigo-200"}>{target !== null ? N.countOf(counts.yes, target) : counts.yes}</span>} notUp={notIn.length} />
            <div className="flex items-center gap-2.5">
              <div className="min-w-0 flex-1">{search}</div>
              <ViewMenu>{groupBy}</ViewMenu>
            </div>
          </>
        ) : (
        <section aria-labelledby="who-title" className="flex flex-col gap-2.5 rounded-[14px] border border-line bg-surface px-4 py-3.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 id="who-title" className="text-base font-bold">
              {off ? N.whoOff : N.who}
            </h3>
            {countWords}
          </div>
          {bar}
          {short}
          {/* Group by beside the search, so the first person is on the first screen (QA, 390 x 844). */}
          <div className="flex items-center gap-2.5">
            {groupBy}
            <div className="min-w-0 flex-1">{search}</div>
          </div>
          {outLine && <div className="border-t border-line pt-2.5">{outLine}</div>}
        </section>
        )}
        {roster}
          </>
        )}
      </>
    );
  else
    body = (
      <>
        <header className="flex flex-col gap-2">
          <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2">
            {backLink}
            {heading}
            <span className="text-xs font-bold tracking-[0.05em] whitespace-nowrap text-indigo-300 uppercase">{data.teamName}</span>
            {kindLine}
            <UpdatedJustNow guildId={data.guildId} />
            <div className="ml-auto flex flex-wrap items-center gap-2.5">
              {attendanceButton}
              {editButton}
              <LineupButton data={data} />
              {menu}
            </div>
          </div>
          <LineupNotes data={data} warningsOnly={ran} />
        </header>
        {started ?? (
          <>
        {/* Your own card at the right of the raids. */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-[1_1_480px]"><RaidStrip data={data} settle={settle} controls={controls} /></div>
          {myRow && <div className="ml-auto max-w-full">{myRow}</div>}
        </div>
        <section aria-labelledby="who-title" className="flex min-h-10 flex-wrap items-center gap-x-5 gap-y-2">
          <div className="flex items-center gap-3">
            <h3 id="who-title" className="text-base font-bold whitespace-nowrap">
              {off ? N.whoOff : N.who}
            </h3>
            {countWords}
            <div className="w-[100px] shrink-0 min-[1600px]:w-[200px]">{bar}</div>
            {short}
          </div>
          {outLine || <span className="flex-1" />}
          <div className="ml-auto flex flex-wrap items-center gap-3">
            {groupBy}
            {search}
          </div>
        </section>
        {roster}
          </>
        )}
      </>
    );

  return (
    <section className="flex flex-col gap-3" aria-labelledby="night-title">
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

/** Your own card's words: a set width beside the switch, so it's near your name and a press never moves it (owner, 2027-01-01). */
// Never narrower than the name's longest word (the rows' rule): where it doesn't fit, the button goes under, full width.
const mineWords = "flex flex-[1000_1_0] flex-col lg:flex-none lg:flex-row lg:items-center lg:gap-3";
/** The button's place: it takes none of the row beside the words, and the whole line once it wraps. */
const mineButton = "flex grow justify-end lg:grow-0";
/** Your own card: one row with the switch at the right (UX), one line on a wide screen as tall as the raid chips. */
const MINE = "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-accent-line px-3 py-2 lg:py-[3px]";
/** The state's own width beside the name on a wide screen, so a press never moves the switch. */
const mineState = "text-sm lg:w-[190px]";

/** A Freelancer who hasn't signed up isn't in the lists, so their own card carries only the switch. */
function MyFreelancerRow({ data, onSettle }: { data: NightData; onSettle: Settle }) {
  const n = data.night;
  if (n.started || n.cancelled || !n.raids.some((r) => !r.cancelled)) return null;
  return (
    <div className={MINE}>
      <div className={mineWords}>
        <span className="font-medium">
          <RankedName rank="FREELANCER" className={classText(data.notUp?.wowClass ?? null)}>
            {data.notUp?.name ? `${data.notUp.name} · ${N.you}` : N.you}
          </RankedName>
        </span>
        <span className={`${mineState} text-muted`}>{N.mine.notUp}</span>
      </div>
      <div className={mineButton}>
        <MySignUp data={data} signedUp={false} onSettle={onSettle} fill />
      </div>
    </div>
  );
}

/** The raider's own row, on top, with the In / Out switch one size up, or Sign up where they sign up (full width under the words on phones and in the rail). */
function MyRow({ person, data, onSettle }: { person: NightPerson; data: NightData; onSettle: Settle }) {
  const n = data.night;
  const off = n.kind === "OFF_NIGHT";
  const signsUp = off || person.memberId !== null;
  const yes = signsUp ? person.signedUp : !person.out;
  const waiting = !off && person.memberId !== null && !person.broughtIn;
  const canChange = !n.started && !n.cancelled && n.raids.some((r) => !r.cancelled);
  const state = waiting ? N.mine.bench : off ? (yes ? N.mine.up : N.mine.notUp) : yes ? N.mine.in : N.mine.out;
  return (
    <div className={MINE}>
      <RoleBadge role={person.role} off={person.offRole} />
      <div className={mineWords}>
        <span>
          <RankedName rank={rankOf(person.type, person.lead)} className={`font-medium ${classText(person.wowClass)}`}>{`${nameOf(person)} · ${N.you}`}</RankedName>
        </span>
        <span role="status" className={`${mineState} ${waiting ? "text-sky-300" : yes ? "text-green-300" : off ? "text-muted" : "text-amber-300"}`}>{state}</span>
      </div>
      {canChange && (
        // Inside the card, full width under the words on phones, never pinned over the page (UX).
        <div className={mineButton}>
          {signsUp ? <MySignUp data={data} signedUp={yes} onSettle={onSettle} fill /> : <StateSwitch person={person} data={data} onSettle={onSettle} mine />}
        </div>
      )}
    </div>
  );
}

const LEVEL_TEXT: Record<BarLevel, string> = { full: "text-[#4ade80]", near: "text-[#facc15]", low: "text-[#f87171]" };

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

/** Phones, on an Optional night: the two boxes as tabs, in place of the count and bar's card. */
function UpTabs({ id, tab, onTab, up, notUp }: { id: string; tab: "up" | "not"; onTab: (t: "up" | "not") => void; up: ReactNode; notUp: number }) {
  const tabClass = (on: boolean) =>
    `flex min-h-12 flex-1 items-center justify-center gap-1.5 border-b-2 text-[15px] font-semibold ${on ? "border-indigo-400 text-zinc-100" : "border-transparent text-muted"}`;
  return (
    <div role="tablist" aria-label={N.upTabs} className="flex border-b border-line">
      <button type="button" role="tab" id={`${id}-up`} aria-controls={`${id}-panel`} aria-selected={tab === "up"} onClick={() => onTab("up")} className={tabClass(tab === "up")}>
        {N.signedUpTitle} {up}
      </button>
      <button type="button" role="tab" id={`${id}-not`} aria-controls={`${id}-panel`} aria-selected={tab === "not"} onClick={() => onTab("not")} className={tabClass(tab === "not")}>
        {N.notSignedUpTitle} <span className="text-muted">{notUp}</span>
      </button>
    </div>
  );
}

/** Phones: View ▾, holding Group by, beside the search. */
function ViewMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  useDismiss(open, () => setOpen(false), panel, button);
  return (
    <div className="relative shrink-0">
      <button ref={button} type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} className={`${secondaryClass} min-h-11 gap-1`}>
        {N.view} <span aria-hidden="true">▾</span>
      </button>
      <div ref={panel} id={id} hidden={!open} className="absolute top-full right-0 z-20 mt-1.5 flex flex-col gap-2 rounded-[12px] border border-line-strong bg-surface p-3 shadow-xl">
        <p aria-hidden="true" className="text-xs font-bold tracking-[0.05em] text-muted uppercase">
          {text.rosterPanels.groupBy}
        </p>
        {children}
      </div>
    </div>
  );
}
