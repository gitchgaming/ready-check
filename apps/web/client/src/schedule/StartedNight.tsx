import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { buttonClass, secondaryClass } from "../App.js";
import { Dialog } from "../components/Dialog.js";
import { Menu, type MenuItem } from "../components/Menu.js";
import { RankedName, rankOf } from "../components/RankBadge.js";
import { ROLE_STYLE, RoleBadge } from "../components/RoleBadge.js";
import { GroupBySwitch, RosterPanels, useGrouping, type PanelSection } from "../components/RosterPanels.js";
import { columnsThatFit, MIN_SIDE_BY_SIDE, rowsOf, shareColumns } from "../components/rosterPanels.js";
import { useWidth } from "../components/useWidth.js";
import { useDismiss } from "../components/useDismiss.js";
import { classText } from "../components/classColors.js";
import { text } from "../text.js";
import {
  fillRaidCall,
  getNightWho,
  markCall,
  nightWhoCall,
  personCall,
  rowKey,
  type Mark,
  type NightData,
  type NightPerson,
  type NightWho,
  type NightWhoRaid,
  type PageRaid,
  type Sent,
  type Settle,
} from "./api.js";
import { BossCount, ResultTag, type RaidControls } from "./Lockout.js";
import { RaidTile, raidLabel } from "./parts.js";
import { BENCH_EDGE, byRoleOrder, classKey, className_, Highlight, matches, NAME_ROW, NAME_WORDS, nameOf, PEOPLE_CARDS, ROLES, SearchBox, specClass, useResultPicks } from "./NightWho.js";

// A night that has started (UX's started-night build spec, in
// /mnt/project-files/reviews/ux-after-night/; the owner 2027-01-01 and
// 2027-01-02): one panel per raid with who was in it, each person's mark for
// the night on one button, subs with Filled, and the night's other boxes
// (Not in a raid and Called out; or Signed up, no spot) in the last column.
// Attendance is the guild's to see (the owner, 2027-01-02), so raiders get the
// same panels and marks, with no buttons. Each press sends one change, and the
// server refuses one made from a page that's out of date.

const N = text.night;
const St = text.night.started;
const S = text.schedule;
const R = text.schedule.result;

export const STARTED_GROUPINGS = ["raid", "role", "class"] as const;
type Grouping = (typeof STARTED_GROUPINGS)[number];

/** One person on the page: their row on the night (or one made from Who was in's answer) and their key, their membership. */
type Who = {
  key: string;
  person: NightPerson;
  mark: Mark;
  excusable: boolean;
  saves: { raidId: string; raidName: string; instance: string }[];
};
type Raid = NightWhoRaid & { page: PageRaid | undefined; label: string };

/** Someone the night's answer doesn't list (left since, or a Freelancer who never signed up): enough to draw them. */
function stand(key: string, w: NightWho["people"][string]): NightPerson {
  return {
    teamMemberId: w.teamMemberId,
    memberId: w.teamMemberId ? null : key,
    name: w.name,
    wowClass: w.wowClass,
    type: w.teamMemberId ? "RAIDER" : "FREE_LANCER",
    broughtIn: false,
    lead: null,
    role: "DAMAGE",
    spec: w.spec,
    offRole: null,
    offSpec: null,
    out: false,
    outAt: null,
    outByMe: false,
    signedUp: false,
    signedUpAt: null,
    me: false,
    left: false,
    placeEnded: false,
  };
}

/** Everything the page draws, from the night and its Who was in. */
function model(data: NightData, w: NightWho) {
  const mandatory = data.night.kind === "MANDATORY";
  const officer = w.canChange;
  const keyOfPlace = new Map(Object.values(w.people).flatMap((p) => (p.teamMemberId ? [[p.teamMemberId, p.key] as const] : [])));
  const keyOf = (p: NightPerson) => p.memberId ?? (p.teamMemberId ? keyOfPlace.get(p.teamMemberId) : undefined) ?? rowKey(p);
  const people = new Map<string, Who>();
  const add = (key: string, person: NightPerson) => {
    const wp = w.people[key];
    people.set(key, {
      key,
      person,
      mark: data.marks?.[rowKey(person)] ?? "THERE",
      excusable: wp?.excusable ?? false,
      saves: wp?.saves ?? [],
    });
  };
  for (const p of data.people) add(keyOf(p), p);
  for (const [key, wp] of Object.entries(w.people)) if (!people.has(key)) add(key, stand(key, wp));
  const raids: Raid[] = w.raids.map((r) => {
    const page = data.night.raids.find((p) => p.id === r.raidId);
    return {
      ...r,
      page,
      label: page ? raidLabel(page) : `${r.name} (${r.size})`,
    };
  });
  const inRaids = new Map<string, Raid[]>();
  for (const r of raids) for (const k of r.in) inRaids.set(k, [...(inRaids.get(k) ?? []), r]);
  const subs = new Set(raids.flatMap((r) => r.subs));
  const onBench = (p: NightPerson) => mandatory && p.memberId !== null && !p.broughtIn;
  // Who came: on a raid night everyone who didn't call out (less the bench), on an Optional night who signed up; and anyone in a raid.
  const came = (p: NightPerson) => (mandatory ? !p.out && !onBench(p) : p.signedUp);
  const present = [...people.values()].filter((x) => inRaids.has(x.key) || (data.people.includes(x.person) && came(x.person)));
  const calledOut = mandatory ? data.people.filter((p) => p.out && !inRaids.has(keyOf(p))).map((p) => people.get(keyOf(p))!) : [];
  // Officers: those who came and aren't in a raid or a sub of one; raiders: everyone else who came, in one box, A to Z.
  const notIn = present.filter((x) => !inRaids.has(x.key) && !(officer && subs.has(x.key)));
  const byName = (a: Who, b: Who) => nameOf(a.person).localeCompare(nameOf(b.person));
  const counts = {
    there: present.filter((x) => x.mark === "THERE").length,
    noShows: present.filter((x) => x.mark === "NO_SHOW").length,
    excused: present.filter((x) => x.mark === "EXCUSED").length,
    calledOut: calledOut.length,
  };
  return {
    mandatory,
    officer,
    people,
    raids,
    inRaids,
    present,
    calledOut: calledOut.sort(byName),
    notIn: notIn.sort(byName),
    counts,
  };
}
type Model = ReturnType<typeof model>;

/** Tanks, then healers, then damage, each in the list's order. */
const byRole = (list: Who[]) =>
  list
    .map((x, i) => ({ x, i }))
    .sort((a, b) => ROLES.indexOf(a.x.person.role) - ROLES.indexOf(b.x.person.role) || a.i - b.i)
    .map(({ x }) => x);
const inCount = (r: Raid, m: Model) => r.in.filter((k) => m.people.get(k)?.mark === "THERE").length;
const markWord = (mark: Mark) => N.after.states[mark];

export function StartedNight({ data, settle, controls, at, onAt, phone }: { data: NightData; settle: Settle; controls: RaidControls; at: string | undefined; onAt: () => void; phone: boolean }) {
  const n = data.night;
  const who = useQuery({
    queryKey: ["guild", data.guildId, "night", n.id, "who"],
    queryFn: () => getNightWho(n.id),
  });
  const [grouping, setGrouping] = useGrouping<Grouping>("rc-night-started-group", STARTED_GROUPINGS);
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState<Raid>();
  const [ringed, setRinged] = useState<string>();
  const [tabOf, setTab] = useState<string>();
  const page = useRef<HTMLDivElement>(null);
  // A phone's one column: cards fill the panel (UX, PR 136).
  const cards = phone ? "grid grid-cols-1 gap-2" : PEOPLE_CARDS;
  // After a move: focus follows the person to their new place.
  const follow = useRef<{ key: string; raidId: string; from: string; near: string | null } | null>(null);
  const w = who.data?.status === "ok" ? who.data.data : undefined;
  const m = useMemo(() => (w ? model(data, w) : undefined), [data, w]);

  useEffect(() => {
    if (!m || !follow.current) return;
    const { key, raidId, from, near } = follow.current;
    follow.current = null;
    const there = page.current?.querySelector<HTMLElement>(`[data-card="${raidId}:${key}"] button`);
    // In another tab on a phone: the person who was next to them (UX), else that panel's first, else its + Add someone.
    const beside = near ? page.current?.querySelector<HTMLElement>(`[data-card="${near}"] button`) : null;
    const next = there ?? beside ?? page.current?.querySelector<HTMLElement>(`[data-card^="${from}:"] button`) ?? page.current?.querySelector<HTMLElement>(`[data-add="${from}"]`);
    next?.focus();
  }, [m]);
  // `/night?id=&raid=`: to that raid's panel, ringed for 2 s (a phone opens its tab).
  useEffect(() => {
    if (!at || !m) return;
    if (m.raids.some((r) => r.raidId === at)) {
      setTab(at);
      setGrouping("raid");
      // After the tab or grouping has drawn: scroll to it, and focus its boss picker where there is one.
      setTimeout(() => {
        const panel = page.current?.querySelector<HTMLElement>(`[data-raid-panel="${at}"]`);
        panel?.scrollIntoView({ block: "start" });
        panel?.querySelector("select")?.focus({ preventScroll: true });
      }, 50);
      setRinged(at);
    }
    onAt();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, m !== undefined]);
  useEffect(() => {
    if (!ringed) return;
    const timer = setTimeout(() => setRinged(undefined), 2000);
    return () => clearTimeout(timer);
  }, [ringed]);

  if (!m || !w) {
    if (who.data && who.data.status !== "ok") return <p className="text-zinc-300">{text.unreachable}</p>;
    return (
      <p className="text-sm text-muted" role="status">
        {text.loading}
      </p>
    );
  }
  const name = (x: Who) => nameOf(x.person);
  const act = {
    mark: (x: Who, mark: Mark) => void markCall(n.id, x.person, mark).then((r) => settle(r, St.marked(name(x), mark), undefined, true)),
    /** A call-out ended as Was there, or then marked No-show. */
    backIn: async (x: Who, mark: Mark) => {
      const back = await personCall(n.id, x.person, { out: false });
      if (back.status !== "ok" || mark === "THERE") return settle(back, St.marked(name(x), "THERE"), undefined, true);
      return settle(await markCall(n.id, x.person, mark), St.marked(name(x), mark), undefined, true);
    },
    move: async (x: Who, from: Raid | null, to: Raid | null) => {
      const fromId = from?.raidId ?? "none";
      // Who's after them where they are now (before them if they're last), remembered before the page redraws (UX).
      const around = [...(page.current?.querySelectorAll(`[data-card^="${fromId}:"]`) ?? [])].map((e) => e.getAttribute("data-card"));
      const at = around.indexOf(`${fromId}:${x.key}`);
      const near = at < 0 ? null : (around[at + 1] ?? around[at - 1] ?? null);
      follow.current = { key: x.key, raidId: to?.raidId ?? "none", from: fromId, near };
      // A filled person counts as there (UX, PR 136): a mark goes first, as its own change.
      if (!from && to && x.mark !== "THERE") {
        const back = await markCall(n.id, x.person, "THERE");
        if (back.status !== "ok") return settle(back, "");
      }
      return nightWhoCall(n.id, x.key, from?.raidId ?? null, to?.raidId ?? null).then((r: Sent) =>
        settle(r, to && from ? St.moved(name(x), to.label) : to ? St.added(name(x), to.label) : St.tookOut(name(x), from!.label), undefined, true),
      );
    },
    fill: (r: Raid) => void fillRaidCall(n.id, r.raidId).then((sent) => settle(sent, St.filledAll(r.label), undefined, true)),
  };
  const shown = (x: Who) => matches(x.person, q);
  const card = (x: Who, r: Raid | null, control: ReactNode) => <PersonCard key={`${r?.raidId ?? "none"}:${x.key}`} x={x} raidId={r?.raidId ?? "none"} q={q} control={control} />;
  const markControl = (x: Who, r: Raid | null): ReactNode => {
    if (m.officer) return <MarkButton x={x} raid={r} m={m} act={act} />;
    if (x.mark !== "THERE") return <MarkLabel mark={x.mark} />;
    return null;
  };

  const totalLine = (
    <p className="flex flex-wrap items-baseline gap-x-3 text-[13px] font-semibold">
      <span className="text-[#4ade80]">{St.there(m.counts.there)}</span>
      {m.counts.noShows !== 0 && <span className="text-red-300">{St.noShows(m.counts.noShows)}</span>}
      {m.counts.excused !== 0 && <span className="text-zinc-300">{St.excused(m.counts.excused)}</span>}
      {m.counts.calledOut !== 0 && <span className="text-amber-300">{St.calledOut(m.counts.calledOut)}</span>}
    </p>
  );
  const groupBy = (
    <GroupBySwitch
      quiet
      choices={STARTED_GROUPINGS.map((g) => ({
        value: g,
        label: St.grouping[g],
      }))}
      grouping={grouping}
      onChange={setGrouping}
    />
  );
  const everyone = [...m.people.values()];
  const searchBox = <SearchBox q={q} setQ={setQ} shown={everyone.filter(shown).length} of={everyone.length} wide={!phone} />;
  const title = (
    <h3 id="started-title" className="text-base font-bold whitespace-nowrap">
      {m.officer ? St.heading : St.headingGuild}
    </h3>
  );
  // Phones: the heading with View ▾ (Group by and search) at its right, the counts under them.
  const heading = phone ? (
    <section aria-labelledby="started-title" className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-3">
        {title}
        <ViewButton>
          {groupBy}
          {searchBox}
        </ViewButton>
      </div>
      {totalLine}
    </section>
  ) : (
    <section aria-labelledby="started-title" className="flex min-h-10 flex-wrap items-center gap-x-5 gap-y-2">
      {title}
      {totalLine}
      <div className="ml-auto flex flex-wrap items-center gap-3">
        {groupBy}
        {searchBox}
      </div>
    </section>
  );

  /** The night's other boxes: Not in a raid and Called out, or an Optional night's Signed up, no spot. */
  const boxes: {
    key: string;
    title: string;
    hint?: string;
    list: Who[];
    control: (x: Who) => ReactNode;
  }[] = [];
  const filled = (x: Who): ReactNode => {
    if (!m.officer) return markControl(x, null);
    // Someone with a spot at the start can still be marked here: their no-show counts (QA, PR 136).
    return <FilledButton x={x} m={m} act={act} marks={m.mandatory || x.excusable} />;
  };
  const subControl = (x: Who, r: Raid): ReactNode => {
    if (!m.officer) return null;
    return <FilledButton x={x} m={m} act={act} marks={m.mandatory} first={r} />;
  };
  const calledOutControl = (x: Who): ReactNode => {
    if (!m.officer) return null;
    return <CalledOutButton x={x} m={m} act={act} />;
  };
  if (m.notIn.length !== 0)
    boxes.push(
      m.officer && !m.mandatory
        ? {
            key: "none",
            title: St.noSpot,
            // Not while someone here had a spot at the start, whose no-show would count (QA).
            ...(m.notIn.some((x) => x.excusable) ? {} : { hint: St.noSpotHint }),
            list: m.notIn,
            control: filled,
          }
        : { key: "none", title: St.notInRaid, list: m.notIn, control: filled },
    );
  if (m.calledOut.length !== 0)
    boxes.push({
      key: "out",
      title: St.calledOutBox,
      list: m.calledOut,
      control: calledOutControl,
    });

  const boxNode = (b: (typeof boxes)[number], list: string) => (
    <section key={b.key} aria-label={b.title} className="flex min-w-0 flex-col rounded-[14px] border border-line bg-surface">
      <h4 className="flex items-center gap-2 px-3 pt-3 pb-2">
        <span className="text-xs font-bold tracking-[0.05em] text-muted uppercase">{b.title}</span>
        <span className="text-xs text-muted">{b.list.length}</span>
      </h4>
      {b.hint && <p className="-mt-1.5 px-3 pb-2 text-xs text-muted">{b.hint}</p>}
      <div className="px-3 pb-3">
        {b.list.filter(shown).length === 0 ? <p className="text-sm text-muted">{N.noMatch}</p> : <ul className={list}>{b.list.filter(shown).map((x) => card(x, null, b.control(x)))}</ul>}
      </div>
    </section>
  );

  const raidPanel = (r: Raid, columns: number | null) => {
    const list = byRole(r.in.map((k) => m.people.get(k)!).filter(Boolean));
    const rows = rowsOf(list.length, columns ?? 1);
    const subs = r.subs.map((k) => m.people.get(k)!).filter(Boolean);
    const grid = columns === null ? cards : `grid gap-2 grid-cols-${columns} ${rows <= 80 ? `read-down-${rows}` : ""}`;
    const state = !r.shown ? "hidden" : list.length === 0 && !r.lineup && m.officer ? "noLineup" : list.length === 0 ? "nobody" : list.filter(shown).length === 0 ? "noMatch" : "list";
    const content = (
      <>
        {state === "hidden" && <p className="text-sm text-muted">{St.notFilled}</p>}
        {state === "noLineup" && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-muted">{St.noLineup}</p>
            <button type="button" className={`${secondaryClass} min-h-11`} onClick={() => act.fill(r)}>
              {m.mandatory ? St.fillMandatory : St.fillOptional}
            </button>
          </div>
        )}
        {state === "nobody" && <p className="text-sm text-muted">{St.nobodyHere}</p>}
        {state === "noMatch" && <p className="text-sm text-muted">{N.noMatch}</p>}
        {state === "list" && <ul className={grid}>{list.filter(shown).map((x) => card(x, r, markControl(x, r)))}</ul>}
      </>
    );
    return (
      <RaidPanel key={r.raidId} r={r} m={m} data={data} settle={settle} controls={controls} columns={columns} compact={columns === 1 || phone} ringed={ringed === r.raidId}>
        {content}
        {subs.length !== 0 && (
          <div className="mt-3 flex flex-col gap-2">
            <p className="text-[11px] font-bold tracking-[0.05em] text-muted uppercase">{St.sub}</p>
            <ul className={columns === null ? cards : `grid gap-2 grid-cols-${columns}`}>
              {subs.filter(shown).map((x) => card(x, r, subControl(x, r)))}
            </ul>
          </div>
        )}
        {m.officer && (
          <button
            type="button"
            data-add={r.raidId}
            onClick={() => setAdding(r)}
            className="mt-3 inline-flex min-h-11 items-center self-start rounded-md border border-dashed border-indigo-400/60 px-3 text-sm font-medium text-indigo-200 hover:bg-indigo-950/40"
          >
            {St.add}
          </button>
        )}
      </RaidPanel>
    );
  };

  let body: ReactNode;
  if (grouping === "raid" && phone) {
    const tabs = [
      ...m.raids.map((r) => ({
        id: r.raidId,
        label: r.name,
        count: inCount(r, m),
      })),
      ...(boxes.length
        ? [
            {
              id: "none",
              label: St.noRaidTab,
              count: boxes.reduce((s, b) => s + b.list.length, 0),
            },
          ]
        : []),
    ];
    const tab = tabs.find((t) => t.id === tabOf)?.id ?? tabs[0]?.id;
    const raid = m.raids.find((r) => r.raidId === tab);
    body = (
      <PhoneTabs tabs={tabs} tab={tab} onTab={setTab}>
        {raid ? raidPanel(raid, null) : <div className="flex flex-col gap-3">{boxes.map((b) => boxNode(b, cards))}</div>}
      </PhoneTabs>
    );
  } else if (grouping === "raid") body = <RaidRow raids={m.raids} boxes={boxes.length !== 0} panel={raidPanel} side={(list) => boxes.map((b) => boxNode(b, list))} />;
  else {
    // By role or class: everyone who came, with their marks, and nobody left out.
    const list = m.present;
    const keys = grouping === "role" ? ROLES.map(String) : [...new Set(list.map((x) => classKey(x.person)))].sort((a, b) => className_(a).localeCompare(className_(b)));
    const sections: PanelSection<Who>[] = keys.map((key) => {
      const all = list.filter((x) => (grouping === "role" ? x.person.role : classKey(x.person)) === key).sort((a, b) => byRoleOrder(a.person, b.person));
      const role = grouping === "role" ? (key as (typeof ROLES)[number]) : null;
      const title = role ? N.group[role] : className_(key);
      return {
        key,
        label: N.roleSection(title, all.length),
        heading: (
          <>
            <span className={`text-xs font-bold tracking-[0.05em] uppercase ${role ? ROLE_STYLE[role].words : classText(key === "~" ? null : key)}`}>{title}</span>
            <span className="text-xs text-muted">{all.length}</span>
          </>
        ),
        items: all.filter(shown),
        size: all.length,
        empty: all.length === 0 ? N.nobody : N.noMatch,
      };
    });
    body = <RosterPanels sections={sections} shape={grouping === "role" ? "row" : "rows"} item={(x) => card(x, null, markControl(x, null))} stackedList={cards} />;
  }

  return (
    <div ref={page} className="flex flex-col gap-3">
      <MyRecord data={data} m={m} />
      {heading}
      {body}
      {adding && (
        <AddSomeone
          raid={adding}
          m={m}
          data={data}
          onClose={() => {
            // Focus back on its + Add someone, however it closed (QA).
            const id = adding.raidId;
            setAdding(undefined);
            requestAnimationFrame(() => (document.querySelector(`[data-add="${id}"]`) as HTMLElement | null)?.focus());
          }}
          onAdd={(x) => act.move(x, null, adding)}
        />
      )}
    </div>
  );
}

type Done = Promise<void>;
type Act = {
  mark: (x: Who, mark: Mark) => void;
  backIn: (x: Who, mark: Mark) => Done;
  move: (x: Who, from: Raid | null, to: Raid | null) => Done;
  fill: (r: Raid) => void;
};

/** The raids side by side, each with columns for its people, and one more column for the boxes; stacked under 5 columns. */
function RaidRow({ raids, boxes, panel, side }: { raids: Raid[]; boxes: boolean; panel: (r: Raid, columns: number | null) => ReactNode; side: (list: string) => ReactNode }) {
  const [outer, width] = useWidth<HTMLDivElement>();
  const panels = raids.length + (boxes ? 1 : 0);
  const total = width === 0 ? 0 : columnsThatFit(width, panels);
  const sideBySide = total >= Math.max(MIN_SIDE_BY_SIDE, panels);
  const columns = sideBySide
    ? shareColumns(
        raids.map((r) => Math.max(1, r.in.length)),
        total - (boxes ? 1 : 0),
        // Two columns each before any raid gets a third, so every heading fits on one line (UX, PR 136).
        2,
      )
    : [];
  return (
    <div ref={outer} className="min-w-0">
      {sideBySide ? (
        <div className="flex min-w-0 items-start gap-3">
          {raids.map((r, i) => panel(r, columns[i]!))}
          {boxes && <div className="flex min-w-0 flex-col gap-3 panel-cols-1">{side("grid gap-2 grid-cols-1")}</div>}
        </div>
      ) : (
        <div className="flex min-w-0 flex-col gap-3">
          {raids.map((r) => panel(r, null))}
          {side(PEOPLE_CARDS)}
        </div>
      )}
    </div>
  );
}

/** A raid's panel: size tile, name, the boss picker, its state, "19 in · saved" and its ···, then its people. */
function RaidPanel({
  r,
  m,
  data,
  settle,
  controls,
  columns,
  compact,
  ringed,
  children,
}: {
  r: Raid;
  m: Model;
  data: NightData;
  settle: Settle;
  controls: RaidControls;
  columns: number | null;
  /** Two fixed heading lines: one column, or a phone. */
  compact: boolean;
  ringed: boolean;
  children: ReactNode;
}) {
  const { picked, pick } = useResultPicks(data.night.id, settle);
  const raid = r.page;
  const canPick = m.officer && raid !== undefined && raid.result !== null && raid.bosses !== null;
  const floor = raid?.before ?? 0;
  const title = (
    <>
      <RaidTile raid={r} small />
      <span className="font-bold">{r.name}</span>
    </>
  );
  const result = (
    <>
      {canPick && (
        <span className="flex items-center gap-1.5 text-sm whitespace-nowrap text-zinc-300">
          <select
            aria-label={R.pick(r.label)}
            className="min-h-9 rounded-[9px] border border-line-strong bg-ground px-2 text-sm text-zinc-100 pointer-coarse:min-h-11"
            value={(picked.has(r.raidId) ? picked.get(r.raidId) : raid.down) ?? ""}
            onChange={(e) => pick(r.raidId, e.target.value === "" ? null : Number(e.target.value))}
          >
            <option value="">{R.blank}</option>
            {Array.from({ length: raid.bosses! - floor + 1 }, (_, i) => floor + i).map((down) => (
              <option key={down} value={down}>
                {down}
              </option>
            ))}
          </select>
          {R.ofBosses(raid.bosses!)}
        </span>
      )}
      {!canPick && raid && raid.result !== null && <BossCount down={raid.down} of={raid.bosses} className="text-sm" />}
      {/* Raiders can't fill it in, so it isn't amber for them (UX). */}
      {raid && (m.officer || raid.result !== "NOT_FILLED_IN") && <ResultTag raid={raid} zone={data.timezone} />}
      {raid && !m.officer && raid.result === "NOT_FILLED_IN" && <span className="text-[13px] text-muted">{R.notFilledIn}</span>}
      {raid?.closed && !raid.cancelled && raid.result !== "CLEARED" && <span className="text-[13px] text-muted">{R.closed}</span>}
    </>
  );
  const count = <span className="ml-auto text-[13px] whitespace-nowrap text-muted">{St.inRaid(inCount(r, m), r.kill)}</span>;
  const menu = m.officer && raid && <Menu label={S.raidMenu(r.label)} items={controls.more(raid, true)} />;
  return (
    <section
      data-raid-panel={r.raidId}
      aria-label={r.label}
      className={`flex min-w-0 scroll-mt-28 flex-col rounded-[14px] border border-line bg-surface px-3 pt-2.5 pb-3 ${columns !== null ? `panel-cols-${columns}` : ""} ${ringed ? "ring-2 ring-indigo-400" : ""}`}
    >
      {compact ? (
        // Short of room (one column, or a phone): two fixed lines, the name and ··· on the first (UX, PR 136).
        <h4 className="mb-2 flex flex-col gap-1">
          <span className="flex min-h-11 items-center gap-2.5">
            {title}
            <span className="ml-auto">{menu}</span>
          </span>
          <span className="flex min-h-9 flex-wrap items-center gap-x-2.5 gap-y-1">
            {result}
            {count}
          </span>
        </h4>
      ) : (
        <h4 className="mb-2 flex min-h-11 flex-wrap items-center gap-x-2.5 gap-y-1">
          {title}
          {result}
          {count}
          {menu}
        </h4>
      )}
      {children}
    </section>
  );
}

/** One person: role badge, name in class colour with the rank mark, spec, and at the right their button or mark. */
function PersonCard({ x, raidId, q, control }: { x: Who; raidId: string; q: string; control: ReactNode }) {
  const p = x.person;
  const tone = x.mark === "NO_SHOW" ? "border border-red-700 bg-red-950/40" : p.memberId !== null ? BENCH_EDGE : "border border-line";
  return (
    <li data-card={`${raidId}:${x.key}`} className={`rounded-[10px] px-2.5 py-1 ${tone}`}>
      <div className={`h-full min-h-11 gap-2 ${NAME_ROW}`}>
        <span className="origin-left scale-[0.82]">
          <RoleBadge role={p.role} off={p.offRole} />
        </span>
        <div className={`-ml-2 ${NAME_WORDS}`}>
          <span className="min-w-0 text-sm leading-[18px]">
            <RankedName rank={rankOf(p.type, p.lead)} className={`font-semibold ${classText(p.wowClass)}`}>
              <Highlight words={nameOf(p)} q={q} />
            </RankedName>
            {p.me && <span className="ml-1.5 inline-block rounded-full border border-indigo-400/60 px-1.5 text-[11px] leading-4 font-semibold text-indigo-200">{N.you}</span>}
          </span>
          <span className="block truncate text-xs text-muted">{specClass(p)}</span>
        </div>
        {control}
      </div>
    </li>
  );
}

const MARK_LOOK: Record<Mark, string> = {
  THERE: "border border-line-strong text-zinc-300 hover:bg-zinc-800",
  NO_SHOW: "bg-red-700 text-white hover:bg-red-600",
  EXCUSED: "bg-zinc-600 text-white hover:bg-zinc-500",
};
const MARK_BUTTON = "ml-auto inline-flex min-h-9 shrink-0 items-center gap-1 rounded-md px-2 text-[13px] font-semibold pointer-coarse:min-h-11";

/** Raiders: someone's mark in words, as the guild sees it. */
function MarkLabel({ mark }: { mark: Mark }) {
  return <span className={`${MARK_BUTTON} cursor-default ${MARK_LOOK[mark]}`}>{markWord(mark)}</span>;
}

/** Whether someone can go into a raid: not in it, nor in another copy of it that night (but `from`), nor saved to another copy (QA). */
function canJoin(x: Who, r: Raid, m: Model, from?: Raid): boolean {
  if (r.in.includes(x.key)) return false;
  if ((m.inRaids.get(x.key) ?? []).some((o) => o.instance === r.instance && o.raidId !== from?.raidId)) return false;
  return !x.saves.some((s) => s.instance === r.instance && s.raidId !== r.raidId && s.raidId !== from?.raidId);
}

/** What may be marked for someone: No-show where it counts or on a raid night, Excused where the server says. */
function markItems(x: Who, m: Model, pick: (mark: Mark) => void, mandatory: boolean): MenuItem[] {
  const counts = (mandatory && x.person.teamMemberId !== null) || x.excusable;
  const items: MenuItem[] = [
    {
      group: St.thatNight,
      label: markWord("THERE"),
      checked: x.mark === "THERE",
      onPick: () => pick("THERE"),
    },
  ];
  // A Freelancer who never signed up isn't marked on a raid night (the server refuses it, QA).
  if ((mandatory && (x.person.teamMemberId !== null || x.person.broughtIn)) || x.excusable)
    items.push({
      label: markWord("NO_SHOW"),
      checked: x.mark === "NO_SHOW",
      ...(counts ? { hint: St.hints.countsAgainst } : {}),
      onPick: () => pick("NO_SHOW"),
    });
  if (x.excusable)
    items.push({
      label: markWord("EXCUSED"),
      checked: x.mark === "EXCUSED",
      hint: m.mandatory ? St.hints.likeCallOut : St.hints.doesntCount,
      onPick: () => pick("EXCUSED"),
    });
  return items;
}

/** The button on each person: their mark for the night, and in a raid's panel, Move to and Take out. */
function MarkButton({ x, raid, m, act }: { x: Who; raid: Raid | null; m: Model; act: Act }) {
  const items = markItems(x, m, (mark) => mark !== x.mark && act.mark(x, mark), m.mandatory);
  if (raid) {
    const elsewhere = m.raids.filter((o) => o.raidId !== raid.raidId && canJoin(x, o, m, raid));
    elsewhere.forEach((o, i) =>
      items.push({
        ...(i === 0 ? { group: raid.name } : {}),
        label: St.moveTo(o.label),
        onPick: () => act.move(x, raid, o),
      }),
    );
    items.push({
      ...(elsewhere.length === 0 ? { group: raid.name } : {}),
      label: St.takeOut,
      onPick: () => act.move(x, raid, null),
    });
  }
  const label = St.markLabel(nameOf(x.person), raid?.name ?? null, markWord(x.mark));
  const trigger =
    x.mark === "THERE" ? (
      <>
        <span aria-hidden="true">✓</span>
        <span aria-hidden="true" className="text-[10px]">
          ▾
        </span>
      </>
    ) : (
      <>
        {markWord(x.mark)}
        <span aria-hidden="true" className="text-[10px]">
          ▾
        </span>
      </>
    );
  return (
    <div className="ml-auto">
      <Menu named label={label} items={items} trigger={trigger} triggerClass={`${MARK_BUTTON} ${MARK_LOOK[x.mark]}`} />
    </div>
  );
}

/** Filled: into a raid (with one raid a plain button; with several a menu of them), and on a raid night No-show and Excused too. */
function FilledButton({ x, m, act, marks, first }: { x: Who; m: Model; act: Act; marks: boolean; first?: Raid }) {
  const into = m.raids.filter((r) => r.shown && canJoin(x, r, m));
  const ordered = first ? [...into.filter((r) => r.raidId === first.raidId), ...into.filter((r) => r.raidId !== first.raidId)] : into;
  const look = `${MARK_BUTTON} border border-line-strong text-zinc-200 hover:bg-zinc-800`;
  // Was there too once they're marked, so the box has a way back (UX and QA, PR 136).
  const all = marks || x.mark !== "THERE" ? markItems(x, m, (mark) => mark !== x.mark && act.mark(x, mark), m.mandatory) : [];
  const extra = x.mark === "THERE" ? all.slice(1) : all;
  if (ordered.length === 0) {
    if (x.mark === "THERE") return null;
    return (
      <div className="ml-auto">
        <Menu named label={St.markLabel(nameOf(x.person), null, markWord(x.mark))} items={all} trigger={<>{markWord(x.mark)}<span aria-hidden="true" className="text-[10px]">▾</span></>} triggerClass={`${MARK_BUTTON} ${MARK_LOOK[x.mark]}`} />
      </div>
    );
  }
  if (ordered.length === 1 && extra.length === 0)
    return (
      <button type="button" aria-label={St.filledLabel(nameOf(x.person))} onClick={() => act.move(x, null, ordered[0]!)} className={look}>
        {St.filled}
      </button>
    );
  const items: MenuItem[] = [
    ...ordered.map((r) => ({
      label: St.filledInto(r.label),
      onPick: () => act.move(x, null, r),
    })),
    ...extra.map((it, i) => (i === 0 ? { ...it, group: St.thatNight } : it)),
  ];
  const word = x.mark === "THERE" ? St.filled : markWord(x.mark);
  return (
    <div className="ml-auto">
      <Menu
        named
        label={St.filledLabel(nameOf(x.person))}
        items={items}
        trigger={
          <>
            {word}
            <span aria-hidden="true" className="text-[10px]">
              ▾
            </span>
          </>
        }
        triggerClass={x.mark === "THERE" ? look : `${MARK_BUTTON} ${MARK_LOOK[x.mark]}`}
      />
    </div>
  );
}

/** Called out: back to Was there, or No-show, or Filled into a raid (which ends the call-out too). */
function CalledOutButton({ x, m, act }: { x: Who; m: Model; act: Act }) {
  const into = m.raids.filter((r) => r.shown && canJoin(x, r, m));
  const items: MenuItem[] = [
    {
      group: St.thatNight,
      label: markWord("THERE"),
      onPick: () => void act.backIn(x, "THERE"),
    },
    {
      label: markWord("NO_SHOW"),
      hint: St.hints.countsAgainst,
      onPick: () => void act.backIn(x, "NO_SHOW"),
    },
    ...into.map((r, i) => ({
      ...(i === 0 ? { group: St.thisRaid } : {}),
      label: St.filledInto(r.label),
      onPick: () => act.move(x, null, r),
    })),
  ];
  return (
    <div className="ml-auto">
      <Menu
        named
        label={St.markLabel(nameOf(x.person), null, St.calledOutBox)}
        items={items}
        trigger={
          <>
            {St.calledOutBox}
            <span aria-hidden="true" className="text-[10px]">
              ▾
            </span>
          </>
        }
        triggerClass={`${MARK_BUTTON} border border-amber-700 text-amber-200 hover:bg-amber-950/40`}
      />
    </div>
  );
}

/** "+ Add someone": a searchable list of everyone who could be added, each with where they are. */
function AddSomeone({ raid, m, data, onClose, onAdd }: { raid: Raid; m: Model; data: NightData; onClose: () => void; onAdd: (x: Who) => void }) {
  const [q, setQ] = useState("");
  const id = useId();
  // A Freelancer waiting on a raid night's bench wasn't brought in, so isn't offered (Engineering, PR 136).
  const people = [...m.people.values()].filter((x) => !raid.in.includes(x.key) && !(m.mandatory && x.person.memberId !== null && !x.person.broughtIn)).sort((a, b) => nameOf(a.person).localeCompare(nameOf(b.person)));
  const where = (x: Who): { words: string; can: boolean } => {
    const inRaids = m.inRaids.get(x.key) ?? [];
    const copy = inRaids.find((o) => o.instance === raid.instance);
    if (copy) return { words: St.whereOther(copy.name), can: false };
    const saved = x.saves.find((s) => s.instance === raid.instance && s.raidId !== raid.raidId);
    if (saved) return { words: St.whereSaved(saved.raidName), can: false };
    if (inRaids.length)
      return {
        words: St.inRaids(inRaids.map((o) => o.name).join(", ")),
        can: true,
      };
    const subIn = m.raids.find((o) => o.subs.includes(x.key));
    if (subIn) return { words: St.whereSub(subIn.name), can: true };
    if (m.mandatory && x.person.out) return { words: St.whereCalledOut, can: true };
    if (!m.mandatory && !x.person.signedUp) return { words: St.whereNoSignUp, can: true };
    return { words: St.whereNone, can: true };
  };
  const list = people.filter((x) => matches(x.person, q));
  return (
    <Dialog title={St.addTitle(raid.label)} onClose={onClose}>
      <label htmlFor={id} className="sr-only">
        {St.addSearch}
      </label>
      <input
        id={id}
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={St.addSearch}
        className="min-h-11 w-full rounded-[9px] border border-line-strong bg-ground px-3 text-sm text-zinc-100"
      />
      {(people.length === 0 || list.length === 0) && <p className="text-sm text-muted">{people.length === 0 ? St.nobodyToAdd : N.noMatch}</p>}
      {list.length !== 0 && (
        <ul className="flex max-h-[55dvh] flex-col overflow-y-auto">
          {list.map((x) => {
            const w = where(x);
            return (
              <li key={x.key} className="flex min-h-12 shrink-0 items-center gap-3 border-t border-line py-1.5 first:border-t-0">
                <RoleBadge role={x.person.role} off={x.person.offRole} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm leading-[18px]">
                    <RankedName rank={rankOf(x.person.type, x.person.lead)} className={`font-semibold ${classText(x.person.wowClass)}`}>
                      {nameOf(x.person)}
                    </RankedName>
                  </span>
                  <span className="text-xs text-muted">{w.words}</span>
                </span>
                {w.can && (
                  <button
                    type="button"
                    aria-label={St.addButton(nameOf(x.person))}
                    onClick={() => {
                      onClose();
                      onAdd(x);
                    }}
                    className={`${buttonClass} min-h-11`}
                  >
                    {St.filled}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}

/** Your own record for the night, where your own card was: only yours. */
function MyRecord({ data, m }: { data: NightData; m: Model }) {
  const me = [...m.people.values()].find((x) => x.person.me);
  if (!me) return null;
  const raids = m.inRaids.get(me.key) ?? [];
  let words: string;
  if (me.mark === "NO_SHOW") words = St.mine.noShow;
  else if (me.mark === "EXCUSED") words = St.mine.excused(data.night.kind === "OFF_NIGHT");
  else if (m.mandatory && me.person.out && raids.length === 0) words = St.mine.calledOut;
  else if (raids.length === 0) words = St.mine.noRaid;
  else
  {
    const saved = raids.filter((r) => r.kill);
    words = St.mine.inRaids(
      joinAnd(raids.map((r) => r.label)),
      saved.length === 0 ? null : saved.length === raids.length && raids.length > 1 ? (raids.length === 2 ? St.mine.savedBoth : St.mine.savedAll) : joinAnd(saved.map((r) => r.label)),
    );
  }
  return <p className={`rounded-lg border px-3 py-2 text-sm ${me.mark === "NO_SHOW" ? "border-red-700 text-red-200" : "border-accent-line text-zinc-200"}`}>{words}</p>;
}
function joinAnd(list: string[]): string {
  if (list.length <= 1) return list[0] ?? "";
  return St.and(list.slice(0, -1).join(", "), list.at(-1)!);
}

/** Phones: each raid a tab with its count, then No raid; past four they scroll sideways. */
function PhoneTabs({ tabs, tab, onTab, children }: { tabs: { id: string; label: string; count: number }[]; tab: string | undefined; onTab: (id: string) => void; children: ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-3">
      <div role="tablist" aria-label={St.headingGuild} className="flex overflow-x-auto border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`${id}-${t.id}`}
            aria-controls={`${id}-panel`}
            aria-selected={tab === t.id}
            onClick={() => onTab(t.id)}
            className={`flex min-h-12 shrink-0 items-center gap-1.5 border-b-2 px-3 text-[15px] font-semibold whitespace-nowrap ${tabs.length <= 4 ? "flex-1 justify-center" : ""} ${tab === t.id ? "border-indigo-400 text-zinc-100" : "border-transparent text-muted"}`}
          >
            {t.label} <span className="rounded-full bg-zinc-800 px-1.5 text-xs leading-5 text-zinc-300">{t.count}</span>
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`}>
        {children}
      </div>
    </div>
  );
}

/** Phones: View ▾, holding Group by and search, at the right of the heading's line. */
function ViewButton({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  // Esc or a tap outside closes it (QA).
  useDismiss(open, () => setOpen(false), panel, button);
  return (
    <div className="relative shrink-0">
      <button ref={button} type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} className={`${secondaryClass} min-h-11 gap-1`}>
        {St.view} <span aria-hidden="true">▾</span>
      </button>
      <div ref={panel} id={id} hidden={!open} className="absolute top-full right-0 z-20 mt-1.5 flex w-[min(92vw,340px)] flex-col gap-3 rounded-[12px] border border-line-strong bg-surface p-3 shadow-xl">
        {children}
      </div>
    </div>
  );
}
