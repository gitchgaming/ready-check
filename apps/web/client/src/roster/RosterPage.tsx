import { CLASS_TINT, classBg, classText } from "../components/classColors.js";
import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Gate, type GateControl } from "../App.js";
import { UpdatedJustNow } from "../LiveUpdates.js";
import { PAGES } from "../pages.js";
import { fetchHome, siteFeatures, type ApiResult, type Person } from "../session.js";
import { text } from "../text.js";
import { getArchive, getRoster, getTeams, type RosterData, type RosterPlace, type TeamsData } from "./api.js";
import { ICON_LARGE_SPOT, ROLE_STYLE, RoleBadge, RoleIcon, type SpecRole } from "../components/RoleBadge.js";
import { RANK_STYLE, RankedName, RankIcon, rankOf, type Rank } from "../components/RankBadge.js";
import { PageHeader } from "../components/PageHeader.js";
import { getRequests } from "../requests/api.js";
import { AddButton, AddForm, UndoLine, type LastChange } from "./Manage.js";
import { altLine } from "./wording.js";
import { GroupBySwitch, RosterPanels, useGrouping, type PanelSection } from "../components/RosterPanels.js";
import { useDismiss } from "../components/useDismiss.js";
import { useMedia } from "../schedule/NightWho.js";
import { focusOn, QuickLook, type QuickPerson } from "./QuickLook.js";
import { StripSpace, type StripLevel } from "../components/BottomStrip.js";

// E6.1: a team's roster, for officers (roster.view) until E10. The guild and
// team live in the address bar; live updates refetch through the guild's
// query keys (["guild", id, …]), so the picked team and focus stay put.

const T = text.roster;
const selectClass = "min-h-11 rounded-md border border-line-strong bg-zinc-900 px-3 text-zinc-100";

export function RosterPage() {
  return <Gate wide tight open={(person, control) => <Roster person={person} control={control} />} />;
}

function Loading() {
  return (
    <p className="text-sm text-muted" role="status">
      {text.loading}
    </p>
  );
}

function Unreachable() {
  return (
    <p className="text-zinc-300" role="alert">
      {text.unreachable}
    </p>
  );
}

/** Signed out or the site closed underneath: the gate's own pages say why. */
function useGateOn(result: ApiResult<unknown> | { status: "notFound" } | undefined, control: GateControl, refusedIsAnswer: boolean) {
  useEffect(() => {
    if (!result) return;
    if (result.status === "signedOut") control.signedOut();
    if (result.status === "closed" && !(refusedIsAnswer && result.reason === "not_allowed")) control.reload();
    // Only when the answer changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);
}

function Roster({ person, control }: { person: Person; control: GateControl }) {
  const search = useSearch({ from: "/roster" });
  const navigate = useNavigate({ from: "/roster" });
  const home = useQuery({ queryKey: ["home"], queryFn: fetchHome });
  useGateOn(home.data, control, false);
  const guilds = home.data?.status === "ok" ? home.data.data.rosterGuilds : [];
  const guildId = guilds.find((g) => g.id === search.guild)?.id ?? guilds[0]?.id;

  const titled = (inner: ReactNode) => (
    <>
      <PageHeader title={T.title} />
      {inner}
    </>
  );
  let body: ReactNode;
  if (!home.data) body = titled(<Loading />);
  else if (home.data.status !== "ok") body = titled(home.data.status === "closed" || home.data.status === "signedOut" ? <Loading /> : <Unreachable />);
  else if (!guildId) body = titled(<p className="text-zinc-300">{T.officersOnly}</p>);
  else
    body = (
      <>
        {guilds.length > 1 && (
          <Picker
            label={T.guildLabel}
            value={guildId}
            options={guilds.map((g) => ({ value: g.id, label: g.name }))}
            onChange={(guild) => void navigate({ search: { guild } })}
          />
        )}
        <GuildRoster key={guildId} guildId={guildId} teamId={search.team} control={control} />
      </>
    );

  return <>{body}</>;
}

function Picker({ label, value, options, onChange, hideLabel = false }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; hideLabel?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className={hideLabel ? "sr-only" : "text-sm text-zinc-300"}>
        {label}
      </label>
      <select id={id} className={`${selectClass} max-w-full min-w-0 font-semibold`} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function GuildRoster({ guildId, teamId, control }: { guildId: string; teamId: string | undefined; control: GateControl }) {
  const navigate = useNavigate({ from: "/roster" });
  // Kept across a change of team, so the phone's sheet stays open with its picks (Engineering).
  const [tile, setTile] = useState<Tile>("everyone");
  const [query, setQuery] = useState("");
  const [cls, setCls] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(false);
  const view: RosterView = { tile, setTile, query, setQuery, cls, setCls, drawer, setDrawer };
  const teams = useQuery({ queryKey: ["guild", guildId, "teams"], queryFn: () => getTeams(guildId) });
  useGateOn(teams.data, control, true);
  const result = teams.data;
  const header = <PageHeader title={T.title} />;
  if (!result) return <>{header}<Loading /></>;
  if (result.status === "closed" && result.reason === "not_allowed") return <>{header}<p className="text-zinc-300">{T.officersOnly}</p></>;
  if (result.status !== "ok") return <>{header}{result.status === "unreachable" || result.status === "busy" ? <Unreachable /> : <Loading />}</>;
  const data: TeamsData = result.data;
  if (data.teams.length === 0)
    return (
      <>
        {header}
        <p className="text-zinc-300">{T.noTeams}</p>
        <WaitingList guildId={guildId} />
      </>
    );
  const first = data.teams[0]!;
  const picked = teamId ?? first.id;
  const known = data.teams.some((t) => t.id === picked);
  // The team's own people; the guild's Freelancers show on every team.
  const people = (c: { raiders: number; trials: number; freelancers: number }) => c.raiders + c.trials;
  // With one team there's no switcher (the spec); several teams get one under the header.
  const showPicker = data.teams.length > 1 || !known;
  const teamChoice: TeamChoice = showPicker
    ? {
        value: known ? picked : "",
        options: [...(known ? [] : [{ value: "", label: T.pickTeam }]), ...data.teams.map((t) => ({ value: t.id, label: T.teamOption(t.name, people(t.counts)) }))],
        onChange: (team) => void navigate({ search: { guild: guildId, team } }),
      }
    : null;
  return known ? (
    <TeamRoster key={picked} guildId={guildId} teamId={picked} control={control} teamChoice={teamChoice} view={view} />
  ) : (
    <>
      {header}
      {teamChoice && <Picker label={T.teamLabel} value={teamChoice.value} options={teamChoice.options} onChange={teamChoice.onChange} />}
      <TeamGone guildId={guildId} firstTeamId={first.id} />
      <WaitingList guildId={guildId} />
    </>
  );
}

function TeamGone({ guildId, firstTeamId }: { guildId: string; firstTeamId: string }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-zinc-300">{T.teamGone}</p>
      <Link to={PAGES.roster} search={{ guild: guildId, team: firstTeamId }} className="inline-flex min-h-11 items-center text-indigo-300 underline">
        {T.firstTeam}
      </Link>
    </div>
  );
}

type Tile = "everyone" | "leaders" | "officers" | "raiders" | "trials" | "freelancers" | "tanks" | "healers" | "damage";
const TILES: Tile[] = ["everyone", "leaders", "officers", "raiders", "trials", "freelancers", "tanks", "healers", "damage"];
const TILE_ROLE: Partial<Record<Tile, SpecRole>> = { tanks: "TANK", healers: "HEALER", damage: "DAMAGE" };
const TILE_RANK: Partial<Record<Tile, Rank>> = { leaders: "GUILD_LEADER", officers: "OFFICER", raiders: "RAIDER", trials: "TRIAL", freelancers: "FREELANCER" };
// Each tile shaded in its own colour (owner's pick, option A with large icons on
// the MVP canvas's "Quick filter tints", 2027-01-01): a faint wash and outline,
// picked a stronger wash with a bright edge. Over the surface, so the hex is
// exact; every label keeps 4.5:1 on both. Everyone keeps the accent.
const TILE_TINT: Record<Exclude<Tile, "everyone">, { rest: string; on: string }> = {
  leaders: { rest: "border-[#624e14] bg-[#27231a] hover:bg-[#312b19]", on: "border-[#fde047] bg-[#423717] ring-1 ring-[#fde047] ring-inset" },
  officers: { rest: "border-[#333842] bg-[#1d1e23] hover:bg-[#212328]", on: "border-[#cbd5e1] bg-[#272a31] ring-1 ring-[#cbd5e1] ring-inset" },
  raiders: { rest: "border-[#5c2865] bg-[#261b2a] hover:bg-[#2f1e34]", on: "border-[#f0abfc] bg-[#3f2145] ring-1 ring-[#f0abfc] ring-inset" },
  trials: { rest: "border-[#17504c] bg-[#182325] hover:bg-[#182b2c]", on: "border-[#5eead4] bg-[#173837] ring-1 ring-[#5eead4] ring-inset" },
  freelancers: { rest: "border-[#144963] bg-[#172229] hover:bg-[#172934]", on: "border-[#7dd3fc] bg-[#163444] ring-1 ring-[#7dd3fc] ring-inset" },
  tanks: { rest: "border-[#632729] bg-[#271b1e] hover:bg-[#321d20]", on: "border-[#fca5a5] bg-[#432123] ring-1 ring-[#fca5a5] ring-inset" },
  healers: { rest: "border-[#1c5532] bg-[#192420] hover:bg-[#192d23]", on: "border-[#86efac] bg-[#1a3b28] ring-1 ring-[#86efac] ring-inset" },
  damage: { rest: "border-[#243d68] bg-[#1a1f2a] hover:bg-[#1c2535]", on: "border-[#93c5fd] bg-[#1f2d47] ring-1 ring-[#93c5fd] ring-inset" },
};
const ROLES: SpecRole[] = ["TANK", "HEALER", "DAMAGE"];
const rankOfPlace = (p: RosterPlace) => rankOf(p.type, p.lead);
const roleOf = (p: RosterPlace): SpecRole => mainOf(p)?.mainRole ?? "DAMAGE";
// The rank tiles go by the rank mark, so each matches its Rank panel: Raiders no longer
// counts the Guild Leader and Officers (UX's Roster build spec, 2027-01-01).
const TILE_TEST: Record<Tile, (p: RosterPlace) => boolean> = {
  everyone: () => true,
  leaders: (p) => rankOfPlace(p) === "GUILD_LEADER",
  officers: (p) => rankOfPlace(p) === "OFFICER",
  raiders: (p) => rankOfPlace(p) === "RAIDER",
  trials: (p) => rankOfPlace(p) === "TRIAL",
  freelancers: (p) => rankOfPlace(p) === "FREELANCER",
  tanks: (p) => roleOf(p) === "TANK",
  healers: (p) => roleOf(p) === "HEALER",
  damage: (p) => roleOf(p) === "DAMAGE",
};
const reviewDate = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(new Date(iso));

function ReviewChip({ place }: { place: RosterPlace }) {
  if (place.type !== "TRIAL" || !place.reviewBy) return null;
  return (
    <span className={`ml-auto shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${place.reviewDue ? "border-amber-500 bg-warning-ground text-amber-200" : "border-amber-700 text-amber-200"}`}>
      {place.reviewDue ? T.reviewDue : T.reviewOn(reviewDate(place.reviewBy))}
    </span>
  );
}

/** The Roster's groupings (Role to start), remembered apart from the night page's. */
const ROSTER_GROUPINGS = ["role", "class", "rank"] as const;
type RosterGrouping = (typeof ROSTER_GROUPINGS)[number];
const RANKS: Rank[] = ["GUILD_LEADER", "OFFICER", "RAIDER", "TRIAL", "FREELANCER"];
const RANK_TILE: Record<Rank, Tile> = { GUILD_LEADER: "leaders", OFFICER: "officers", RAIDER: "raiders", TRIAL: "trials", FREELANCER: "freelancers" };
/** Rank's stacks (UX, 2027-01-01): Guild Leader over Officers, then Raiders with the spare columns, Trials, Freelancers. */
const RANK_SHAPE = { stacks: [["GUILD_LEADER", "OFFICER"], ["RAIDER"], ["TRIAL"], ["FREELANCER"]], grow: 1 };

/** The team picker's choices, drawn beside the title on a wide screen and in the drawer on a phone. */
type TeamChoice = { value: string; options: { value: string; label: string }[]; onChange: (team: string) => void } | null;

/** One filter tile: its count, its word and its icon, in its own tint. */
function TileButton({ tile: t, count: n, on, onPress }: { tile: Tile; count: number; on: boolean; onPress: () => void }) {
  const role = TILE_ROLE[t];
  const rank = TILE_RANK[t];
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onPress}
      className={`@container relative flex min-h-16 min-w-0 flex-col items-start justify-center rounded-xl border px-2.5 py-2 text-left sm:px-3 ${t === "everyone" ? (on ? "border-indigo-400 bg-indigo-950 ring-1 ring-indigo-400 ring-inset" : "border-line bg-surface hover:bg-zinc-900") : TILE_TINT[t][on ? "on" : "rest"]}`}
    >
      <span className="text-xl leading-tight font-semibold sm:text-2xl">{n}</span>{" "}
      <span className={`max-w-full text-xs leading-tight sm:text-[13px] ${role ? ROLE_STYLE[role].words : rank ? RANK_STYLE[rank].words : "text-muted"}`}>{T.tiles[t](n)}</span>
      {(role || rank) && <span className={ICON_LARGE_SPOT}>{role ? <RoleIcon role={role} large /> : <RankIcon rank={rank!} large />}</span>}
    </button>
  );
}

/** One class pill (All classes with `c` null), in the class's tint. `tight` closes it up so nine fit on one line at 1440. */
function ClassPill({ c, count: n, on, onPress, fill = false }: { c: string | null; count: number; on: boolean; onPress: () => void; fill?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onPress}
      className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-full border text-sm whitespace-nowrap ${fill ? "justify-center px-3" : "px-3.5 max-[1599px]:gap-1.5 max-[1599px]:px-[9px] max-[1599px]:text-[13px]"} ${c === null || !CLASS_TINT[c] ? (on ? "border-[#818cf8] bg-[#1e1b4b] ring-1 ring-[#818cf8] ring-inset" : "border-line-strong bg-surface hover:bg-zinc-900") : CLASS_TINT[c][on ? "on" : "rest"]}`}
    >
      {c !== null && <span aria-hidden="true" className={`size-2.5 rounded-full ${classBg(c)}`} />}
      <span className={c === null ? "text-zinc-100" : classText(c)}>{c === null ? T.classes.all : className(c)}</span> <span className="text-muted">{n}</span>
    </button>
  );
}

/** The page's filters and the phone's sheet, held by GuildRoster so a change of team keeps them. */
type RosterView = {
  tile: Tile;
  setTile: (t: Tile) => void;
  query: string;
  setQuery: (q: string) => void;
  cls: string | null;
  setCls: (c: string | null) => void;
  drawer: boolean;
  setDrawer: (open: boolean) => void;
};

function TeamRoster({ guildId, teamId, control, teamChoice, view }: { guildId: string; teamId: string; control: GateControl; teamChoice: TeamChoice; view: RosterView }) {
  const [adding, setAdding] = useState(false);
  const addPanel = useId();
  const [last, setLast] = useState<LastChange | null>(null);
  const { tile, setTile, query, setQuery, cls, setCls, drawer, setDrawer } = view;
  const [folded, setFolded] = useState<string[]>([]);
  const [grouping, setGrouping] = useGrouping("rc-roster-group", ROSTER_GROUPINGS);
  const phone = !useMedia("(min-width: 1024px)");
  const searchId = useId();
  const foldIds = useId();
  const filterButton = useRef<HTMLButtonElement>(null);
  // The quick look: who's picked, and how far its drawer is open (UX's drawer spec).
  const [picked, setPicked] = useState<string | null>(null);
  const [level, setLevel] = useState<StripLevel>("closed");
  // The picked card stays in view above the drawer as the drawer takes its height (QA), but only just after a pick or
  // a change of level: a live update later never pulls the page back to it (UX).
  useEffect(() => {
    const strip = document.querySelector(".bottom-strip");
    if (!picked || !strip) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = new ResizeObserver(() => {
      revealCard(picked);
      clearTimeout(timer);
      timer = setTimeout(() => revealCard(picked), 320);
    });
    watch.observe(strip);
    // Long enough for the quick look to load and slide.
    const stop = setTimeout(() => watch.disconnect(), 1500);
    return () => {
      watch.disconnect();
      clearTimeout(timer);
      clearTimeout(stop);
    };
  }, [picked, level]);
  const roster = useQuery({ queryKey: ["guild", guildId, "roster", teamId], queryFn: () => getRoster(teamId) });
  useGateOn(roster.data, control, true);
  const result = roster.data;
  const picker = teamChoice && <Picker label={T.teamLabel} value={teamChoice.value} options={teamChoice.options} onChange={teamChoice.onChange} />;
  const header = <PageHeader title={T.title} />;
  if (!result) return <>{header}{picker}<Loading /></>;
  if (result.status === "notFound" || (result.status === "closed" && result.reason === "not_allowed")) return <>{header}{picker}<p className="text-zinc-300">{T.teamGone}</p></>;
  if (result.status !== "ok") return <>{header}{picker}{result.status === "unreachable" || result.status === "busy" ? <Unreachable /> : <Loading />}</>;
  // Freelancers are ordinary cards in their role, told apart only by their rank mark (owner, 2026-12-31).
  const { team, roster: placed, canManage }: RosterData = result.data;
  const firstNames = placed.map((p) => mainOf(p)?.firstName).filter((n): n is string => n !== undefined);
  const sharedFirstNames = new Set(firstNames.filter((n, i) => firstNames.indexOf(n) !== i));
  const needle = query.trim().toLocaleLowerCase();
  const matches = (p: RosterPlace) => !needle || nameOf(p).toLocaleLowerCase().includes(needle);
  const classOf = (p: RosterPlace): string | null => mainOf(p)?.class ?? null;
  // Classes on the team, A to Z; one with nobody isn't offered.
  const classes = [...new Set(placed.map(classOf).filter((c): c is string => c !== null))].sort((a, b) => className(a).localeCompare(className(b), "en"));
  const pickedClass = cls && classes.includes(cls) ? cls : null;
  const filtered = placed.filter(TILE_TEST[tile]).filter((p) => !pickedClass || classOf(p) === pickedClass);
  const shown = filtered.filter(matches);
  const picks = Number(tile !== "everyone") + Number(pickedClass !== null);
  const filterWords = [tile !== "everyone" ? T.tiles[tile](2) : null, pickedClass ? T.classPlural(className(pickedClass)) : null].filter((w) => w !== null).join(" · ");
  const clear = () => {
    setTile("everyone");
    setCls(null);
  };
  const byName = (a: RosterPlace, b: RosterPlace) => nameOf(a).localeCompare(nameOf(b), "en");
  const byRole = (a: RosterPlace, b: RosterPlace) => ROLES.indexOf(roleOf(a)) - ROLES.indexOf(roleOf(b)) || byName(a, b);
  // Trials by review date, soonest first, then those with none (the dates only reach officers).
  const byReview = (a: RosterPlace, b: RosterPlace) =>
    Number(a.reviewBy === null) - Number(b.reviewBy === null) || (a.reviewBy ?? "").localeCompare(b.reviewBy ?? "") || byRole(a, b);
  const heading = (title: string, tone: string, n: number) => (
    <>
      <span className={`text-xs font-bold tracking-[0.05em] uppercase ${tone}`}>{title}</span>
      <span className="text-xs text-muted">{n}</span>
    </>
  );
  const section = (key: string, title: string, tone: string, people: RosterPlace[]): PanelSection<RosterPlace> => ({
    key,
    label: T.sectionLabel(title, people.length),
    heading: heading(title, tone, people.length),
    items: people,
    size: people.length,
    empty: T.noMatch,
  });
  let sections: PanelSection<RosterPlace>[];
  if (grouping === "role") sections = ROLES.map((role) => section(role, T.roleGroup[role], ROLE_STYLE[role].words, shown.filter((p) => roleOf(p) === role).sort(byName)));
  else if (grouping === "class")
    sections = [...new Set(shown.map((p) => classOf(p) ?? "~"))]
      .sort((a, b) => Number(a === "~") - Number(b === "~") || (a === "~" ? "" : className(a)).localeCompare(b === "~" ? "" : className(b), "en"))
      .map((c) => section(c, c === "~" ? T.noCharacter : T.classPlural(className(c)), c === "~" ? "text-muted" : classText(c), shown.filter((p) => (classOf(p) ?? "~") === c).sort(byRole)));
  else
    sections = RANKS.map((rank) => {
      const people = shown.filter((p) => rankOfPlace(p) === rank).sort(rank === "TRIAL" ? byReview : byRole);
      return section(rank, T.tiles[RANK_TILE[rank]](people.length), RANK_STYLE[rank].words, people);
    });
  // A filter or search leaves out whoever it hides, and a panel with nobody goes.
  sections = sections.filter((s) => s.items.length > 0);
  // The quick look steps through the roster as shown, section by section.
  const titles = new Map<string, string>();
  if (grouping === "role") ROLES.forEach((role) => titles.set(role, T.roleGroup[role]));
  else if (grouping === "rank") RANKS.forEach((rank) => titles.set(rank, T.tiles[RANK_TILE[rank]](2)));
  // A folded section has no cards to outline, so ‹ › skip it (UX).
  const quickPeople: QuickPerson[] = sections.filter((sec) => !folded.includes(sec.key)).flatMap((sec) =>
    sec.items
      .filter((p) => p.teamMemberId || p.memberId)
      .map((p) => ({
        key: quickKey(p),
        ref: p.teamMemberId ? { id: p.teamMemberId } : { member: p.memberId! },
        memberId: p.memberId,
        name: nameOf(p),
        section: titles.get(sec.key) ?? (sec.key === "~" ? T.noCharacter : T.classPlural(className(sec.key))),
      })),
  );
  const pick = (key: string | null, byKeyboard = false) => {
    setPicked(key);
    if (key === null) return;
    if (level === "closed") setLevel("half");
    // Opened from the keyboard: focus goes to the strip, or its buttons are 40 tabs away (UX).
    if (byKeyboard) setTimeout(() => focusOn('[data-strip-button="more"], [data-strip-button="less"]'), 50);
    requestAnimationFrame(() => revealCard(key));
  };
  const quick = placed.length > 0 && (
    <>
      <StripSpace />
      <QuickLook guildId={guildId} people={quickPeople} picked={picked} level={level} onPick={pick} onLevel={setLevel} phone={phone} />
    </>
  );
  const toggle = (key: string) => setFolded((f) => (f.includes(key) ? f.filter((k) => k !== key) : [...f, key]));
  const groupBy = <GroupBySwitch choices={ROSTER_GROUPINGS.map((g) => ({ value: g, label: text.rosterPanels.grouping[g] }))} grouping={grouping} onChange={setGrouping} />;
  const search = (
    <div className={`flex min-w-0 flex-col ${phone ? "flex-1" : "w-64 min-[2200px]:w-80"}`}>
      <label htmlFor={searchId} className="sr-only">
        {T.search}
      </label>
      <input
        id={searchId}
        type="search"
        placeholder={T.search}
        className="min-h-11 rounded-[10px] border border-line-strong bg-ground px-3.5 text-base text-zinc-100 placeholder:text-zinc-500 lg:text-sm"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoComplete="off"
      />
    </div>
  );
  const count = (t: Tile) => placed.filter(TILE_TEST[t]).length;
  const classCount = (c: string) => placed.filter((p) => classOf(p) === c).length;
  const nobody = placed.length === 0 && <p className="rounded-xl border border-dashed border-line-strong p-5 text-center text-muted">{T.empty(team.name)}</p>;
  const noMatch = sections.length === 0 && <p className="text-muted">{T.noMatch}</p>;
  const panels = nobody || noMatch || (
    <RosterPanels
      sections={sections}
      shape={grouping === "role" ? "row" : grouping === "class" ? "rows" : RANK_SHAPE}
      least={1}
      item={(place) => <RosterRow key={place.teamMemberId ?? place.personId} place={place} sharedFirstNames={sharedFirstNames} picked={picked === quickKey(place)} onPick={(byKeyboard) => pick(quickKey(place), byKeyboard)} />}
      stackedList={ROSTER_CARDS}
      fold={{ closed: folded, toggle, ids: foldIds, always: true }}
      stickyHeads={phone}
    />
  );
  const addForm = (
    <>
      <div id={addPanel} className="empty:hidden">{canManage && adding && <AddForm guildId={guildId} teamId={team.id} teamName={team.name} close={() => setAdding(false)} onChange={setLast} />}</div>
      {last && <UndoLine key={`${last.kind}-${last.at}`} guildId={guildId} change={last} onDone={() => undefined} />}
    </>
  );
  // How many match, read out as filters and the search change (Engineering): always there, filled only while filtering.
  const status = (
    <p role="status" className="sr-only">
      {picks > 0 || needle ? T.matchCount(shown.length, placed.length) : ""}
    </p>
  );
  const add = canManage && <AddButton open={adding} panelId={addPanel} onToggle={() => setAdding(!adding)} />;

  if (phone)
    return (
      <section className="flex flex-col gap-3" aria-label={T.regionLabel(team.name)}>
        <header className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col">
            <h2 id={`team-${team.id}`} className="text-[24px] leading-tight font-bold">
              {T.title}
            </h2>
            <p className="text-[13px] text-muted">{T.teamBy(team.name, text.rosterPanels.grouping[grouping])}</p>
            <UpdatedJustNow guildId={guildId} />
          </div>
          {add}
        </header>
        {addForm}
        <div className="flex gap-2">
          {search}
          <FilterButton ref={filterButton} picks={picks} open={drawer} onOpen={() => setDrawer(true)} />
        </div>
        {picks > 0 && (
          <p className="flex min-h-11 items-center gap-2 text-sm">
            <span className="font-semibold">{filterWords}</span>
            <span className="text-muted">{T.ofTotal(shown.length, placed.length)}</span>
            <button
              type="button"
              onClick={() => {
                clear();
                // The line goes with the filters, so focus goes to Filter rather than the page.
                filterButton.current?.focus();
              }}
              className="ml-auto inline-flex min-h-11 items-center px-1 font-semibold text-indigo-300"
            >
              {T.clear}
            </button>
          </p>
        )}
        {status}
        {panels}
        {canManage && <ArchiveCard guildId={guildId} className="flex" />}
        {quick}
        {drawer && (
          <FilterDrawer
            onClose={() => {
              setDrawer(false);
              // After a change of team the sheet reopened in a new page, so the browser has no Filter to go back to.
              requestAnimationFrame(() => filterButton.current?.focus());
            }}
            onClear={clear} showing={shown.length} of={placed.length}>
            {teamChoice && (
              <label className="flex items-center justify-between gap-3 text-sm text-zinc-300">
                {T.teamLabel}
                <select className={`${selectClass} min-w-0 flex-1 font-semibold`} value={teamChoice.value} onChange={(e) => teamChoice.onChange(e.target.value)}>
                  {teamChoice.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {groupBy}
            <div role="group" aria-label={T.tiles.label} className="flex flex-col gap-4">
              <DrawerGroup label={T.drawer.rank}>
                {RANKS.map((r) => RANK_TILE[r]).map((t) => (
                  <TileButton key={t} tile={t} count={count(t)} on={tile === t} onPress={() => setTile(tile === t ? "everyone" : t)} />
                ))}
              </DrawerGroup>
              <DrawerGroup label={T.drawer.role}>
                {(["tanks", "healers", "damage"] as const).map((t) => (
                  <TileButton key={t} tile={t} count={count(t)} on={tile === t} onPress={() => setTile(tile === t ? "everyone" : t)} />
                ))}
              </DrawerGroup>
              {classes.length > 1 && (
                <DrawerGroup label={T.drawer.classes}>
                  {classes.map((c) => (
                    <ClassPill key={c} c={c} count={classCount(c)} on={pickedClass === c} onPress={() => setCls(pickedClass === c ? null : c)} fill />
                  ))}
                </DrawerGroup>
              )}
            </div>
          </FilterDrawer>
        )}
      </section>
    );

  return (
    <section className="flex flex-col gap-3" aria-label={T.regionLabel(team.name)}>
      <header className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id={`team-${team.id}`} className="text-[21px] leading-7 font-bold">
          {T.title}
        </h2>
        {teamChoice ? (
          <Picker label={T.teamLabel} value={teamChoice.value} options={teamChoice.options} onChange={teamChoice.onChange} hideLabel />
        ) : (
          <span className="text-sm font-semibold text-zinc-300">{team.name}</span>
        )}
        <UpdatedJustNow guildId={guildId} />
        {canManage && (
          <div className="ml-auto flex flex-wrap items-center gap-2.5">
            <WaitingBit guildId={guildId} />
            <ArchiveButton guildId={guildId} />
            {add}
          </div>
        )}
      </header>
      {addForm}
      <div role="group" aria-label={T.tiles.label} className="grid grid-cols-5 gap-2 xl:grid-cols-9">
        {TILES.map((t) => (
          <TileButton key={t} tile={t} count={count(t)} on={tile === t} onPress={() => setTile(tile === t ? "everyone" : t)} />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {classes.length > 1 && (
          <div role="group" aria-label={T.classes.label} className="flex flex-wrap items-center gap-2 max-[1599px]:gap-1.5">
            <span aria-hidden="true" className="mr-1 text-xs font-bold tracking-[0.05em] text-muted">
              {T.classes.short}
            </span>
            {[null, ...classes].map((c) => (
              <ClassPill key={c ?? "all"} c={c} count={c === null ? placed.length : classCount(c)} on={pickedClass === c} onPress={() => setCls(c)} />
            ))}
          </div>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-3">
          {groupBy}
          {search}
        </div>
      </div>
      {status}
      {panels}
      {quick}
    </section>
  );
}

/** Phones: Filter, indigo with the number of picks once there are any. */
type FilterButtonProps = { picks: number; open: boolean; onOpen(): void; ref: Ref<HTMLButtonElement> };
function FilterButton({ picks, open, onOpen, ref }: FilterButtonProps) {
  return (
    <button
      ref={ref}
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={onOpen}
      className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-[10px] border px-3.5 text-sm font-semibold ${picks > 0 ? "border-indigo-400 bg-indigo-950 text-indigo-100" : "border-line-strong text-zinc-100 hover:bg-zinc-900"}`}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d="M4 7h16M7 12h10M10 17h4" />
      </svg>
      {picks > 0 ? T.filterCount(picks) : T.filter}
    </button>
  );
}

function DrawerGroup({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="text-xs font-bold tracking-[0.05em] text-muted uppercase">
        {label}
      </h3>
      <div className="grid grid-cols-3 gap-2">{children}</div>
    </div>
  );
}

/**
 * "View and filter" (the owner's drawer, 2027-01-01): a modal sheet from the bottom. It closes by the cross, a tap
 * outside, Escape or a swipe down, and the browser gives focus back to Filter. Clear and Show stay put while the rest
 * scrolls. The list behind updates with every pick; Show closes it.
 */
function FilterDrawer({ onClose, onClear, showing, of, children }: { onClose: () => void; onClear: () => void; showing: number; of: number; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const startY = useRef<number | null>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const close = () => {
    ref.current?.close();
    onClose();
  };
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        // A tap on the backdrop lands on the dialog itself.
        if (e.target === ref.current) close();
      }}
      className="fixed inset-x-0 top-auto bottom-0 m-0 flex max-h-[88dvh] w-full max-w-none flex-col rounded-t-[18px] border border-line bg-surface p-0 text-zinc-100 backdrop:bg-black/60 motion-safe:animate-[rc-sheet-up_180ms_ease-out]"
    >
      {/* A swipe down closes it from the handle or the title row. */}
      <div
        className="touch-none"
        onPointerDown={(e) => {
          startY.current = e.clientY;
        }}
        onPointerUp={(e) => {
          if (startY.current !== null && e.clientY - startY.current > 60) close();
          startY.current = null;
        }}
        onPointerCancel={() => {
          startY.current = null;
        }}
      >
      <div className="flex justify-center pt-2.5 pb-1">
        <span aria-hidden="true" className="h-1 w-10 rounded-full bg-zinc-600" />
      </div>
      <div className="flex items-center justify-between gap-3 px-4 pb-2">
        <h2 id={titleId} className="text-lg font-bold">
          {T.drawer.title}
        </h2>
        <button type="button" aria-label={T.drawer.close} onClick={close} className="inline-flex size-11 items-center justify-center rounded-lg text-zinc-300 hover:bg-zinc-800">
          <span aria-hidden="true" className="text-xl">
            ×
          </span>
        </button>
      </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-3">{children}</div>
      <div className="flex gap-2.5 border-t border-line px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <button type="button" onClick={onClear} className="inline-flex min-h-12 items-center justify-center rounded-[10px] border border-line-strong px-4 text-sm font-semibold text-zinc-100 hover:bg-zinc-800">
          {T.clear}
        </button>
        <button type="button" onClick={close} className="inline-flex min-h-12 flex-1 items-center justify-center rounded-[10px] bg-accent px-4 text-sm font-semibold text-white hover:bg-indigo-500">
          {showing === of ? T.drawer.showAll(of) : T.drawer.show(showing)}
        </button>
      </div>
    </dialog>
  );
}

/** "Restoration Druid · OS Damage": the main's spec and class, and an off-spec role that differs. */
function specLine(place: RosterPlace): string {
  const main = mainOf(place);
  if (!main) return T.noCharacter;
  const off = main.offRole && main.offRole !== roleOf(place) ? `OS ${text.night.role[main.offRole]}` : null;
  return [[main.main, T.className[main.class]].filter(Boolean).join(" "), off].filter(Boolean).join(" · ");
}

/**
 * Stacked panels (a laptop or phone): cards 288 to 340 px, as many as fit, as on the night page; a phone's take the
 * whole width.
 */
const ROSTER_CARDS = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,288px),1fr))] gap-2 *:max-w-[340px] max-[439px]:*:max-w-none";

/**
 * Scrolls the page so a card sits between what covers the top (the top bar, and on a phone its section's sticky
 * heading) and the strip's real top. Where it can't fit (320 px), its top stays in view, as the name is there (QA).
 */
function revealCard(key: string) {
  const el = document.querySelector(`[data-quick="${key}"]`);
  const card = el?.getBoundingClientRect();
  if (!el || !card) return;
  const stripTop = document.querySelector(".bottom-strip")?.getBoundingClientRect().top ?? innerHeight;
  let coverBottom = document.querySelector("body header")?.getBoundingClientRect().bottom ?? 0;
  const head = el.closest("section")?.querySelector("h4");
  // Once the page scrolls to the card, its heading sticks under the top bar: count its height there, stuck or not yet.
  if (head && getComputedStyle(head).position === "sticky") coverBottom += head.getBoundingClientRect().height;
  const room = stripTop - coverBottom;
  if (card.top < coverBottom + 8 || card.height + 16 > room) scrollBy({ top: card.top - coverBottom - 8 });
  else if (card.bottom > stripTop - 8) scrollBy({ top: card.bottom - stripTop + 12 });
}

/** The quick look's name for a card: their place, else their membership. */
const quickKey = (p: RosterPlace) => p.teamMemberId ?? p.memberId ?? p.personId;

/** One person, as a card: pressing it opens the quick look (everyone who sees the Roster; officers reach the player page from there). */
function RosterRow({ place, sharedFirstNames, picked, onPick }: { place: RosterPlace; sharedFirstNames: Set<string>; picked: boolean; onPick: (byKeyboard: boolean) => void }) {
  const main = mainOf(place);
  const name = nameOf(place);
  const alts = siteFeatures().alts && main ? place.characters.filter((c) => c !== main) : [];
  const off = main?.offRole ?? null;
  const inner = (
    <>
      <RoleBadge role={roleOf(place)} off={off && off !== roleOf(place) ? off : null} />
      {/* Never narrower than the name's longest word, so the review chip goes under a name it would split. */}
      <span className="flex flex-[1_1_0] flex-col">
        {/* A long name or spec takes a second line rather than being cut. */}
        <span className="min-w-0 leading-snug">
          <RankedName rank={rankOf(place.type, place.lead)} className={`font-semibold ${classText(main?.class)}`}>
            {name}
          </RankedName>
        </span>
        <span className="text-[13px] leading-snug text-muted">{specLine(place)}</span>
        {alts.length > 0 && (
          // The first alt, then "+N more" when there are others: never several alts cut to two letters (UX).
          <span className="flex min-w-0 text-[13px] text-muted [contain:inline-size]" title={alts.map((alt) => altLine(alt, main!, { className: T.className[alt.class], fullMain: sharedFirstNames.has(main!.firstName) })).join("\n")}>
            <span className="truncate">{`${T.altsLabel} ${T.characterName(alts[0]!.firstName, alts[0]!.lastName)}, ${T.className[alts[0]!.class]}`}</span>
            {alts.length > 1 && <span className="shrink-0 whitespace-pre">{T.altsMore("", alts.length - 1)}</span>}
          </span>
        )}
      </span>
      <ReviewChip place={place} />
    </>
  );
  const due = place.type === "TRIAL" && place.reviewDue;
  const card = `flex min-h-14 w-full flex-wrap content-center items-center gap-x-3 gap-y-1 rounded-[10px] border px-3 py-2 text-left ${due ? "border-amber-600" : "border-line"} ${picked ? "outline-2 outline-offset-1 outline-indigo-400 bg-zinc-900" : ""}`;
  return (
    <li data-quick={quickKey(place)}>
      {place.teamMemberId || place.memberId ? (
        <button type="button" aria-pressed={picked} onClick={(e) => onPick(e.detail === 0)} className={`${card} cursor-pointer hover:bg-zinc-900`}>
          {inner}
        </button>
      ) : (
        <div className={card}>{inner}</div>
      )}
    </li>
  );
}

const CLASS_NAMES: Record<string, string> = T.className;
const className = (c: string): string => CLASS_NAMES[c] ?? c;
const mainOf = (place: RosterPlace) => place.characters.find((c) => c.isMain) ?? place.characters[0];
const nameOf = (place: RosterPlace) => {
  const main = mainOf(place);
  return main ? T.characterName(main.firstName, main.lastName) : (place.displayName ?? T.someone);
};

/** The header's "6 waiting to join" and Review requests (only where join.decide passes, and only while anyone waits). */
function WaitingBit({ guildId }: { guildId: string }) {
  const query = useQuery({ queryKey: ["guild", guildId, "requests"], queryFn: () => getRequests(guildId) });
  if (query.data?.status !== "ok") return null;
  const n = query.data.data.waiting.length;
  if (n === 0) return null;
  return (
    <>
      <span className="text-[13px] text-muted">{T.waitingCard(n)}</span>
      <Link to={PAGES.requests} search={{ guild: guildId }} className="inline-flex min-h-11 shrink-0 items-center rounded-[10px] border border-line-strong px-3.5 text-sm font-semibold hover:bg-zinc-900">
        {T.reviewRequests}
      </Link>
    </>
  );
}

/** The header's Archive with its count: opens the Archive's list under it (hidden while it's empty). */
function ArchiveButton({ guildId }: { guildId: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  useDismiss(open, () => setOpen(false), panel, button);
  const query = useQuery({ queryKey: ["guild", guildId, "archive"], queryFn: () => getArchive(guildId) });
  if (query.data?.status !== "ok" || query.data.data.people.length === 0) return null;
  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-[10px] border border-line-strong px-3.5 text-sm font-semibold hover:bg-zinc-900"
      >
        {text.archive.title} <span className="font-normal text-muted">{query.data.data.people.length}</span>
        <span aria-hidden="true" className={`text-muted ${open ? "rotate-180" : ""}`}>
          ▾
        </span>
      </button>
      <div ref={panel} id={id} hidden={!open} className="absolute top-full right-0 z-20 mt-1.5 w-80 shadow-xl">
        {open && <ArchiveCard guildId={guildId} className="flex" />}
      </div>
    </div>
  );
}

// E6.3: one line leading to the requests page when anyone is waiting.
function WaitingList({ guildId }: { guildId: string }) {
  const query = useQuery({ queryKey: ["guild", guildId, "requests"], queryFn: () => getRequests(guildId) });
  if (query.data?.status !== "ok") return null;
  const n = query.data.data.waiting.length;
  if (n === 0) return null;
  return (
    <p className="text-zinc-300">
      {T.waitingLine(n)} ·{" "}
      <Link to={PAGES.requests} search={{ guild: guildId }} className="inline-flex min-h-11 items-center text-indigo-300 underline">
        {T.reviewRequests}
      </Link>
    </p>
  );
}

/**
 * The guild's Archive (member.reinstate), each person opening their page with
 * Reinstate. Hidden while empty. From 1280 px it's in the rail; below that it
 * comes after the roster, so it never pushes the roster down (QA).
 */
function ArchiveCard({ guildId, className }: { guildId: string; className: string }) {
  const A = text.archive;
  const headingId = useId();
  const query = useQuery({ queryKey: ["guild", guildId, "archive"], queryFn: () => getArchive(guildId) });
  if (query.data?.status !== "ok" || query.data.data.people.length === 0) return null;
  const people = query.data.data.people;
  // In the guild's zone, as the person's own page says it.
  const zone = query.data.data.guild.timezone;
  const day = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: zone }).format(new Date(iso));
  return (
    <section aria-labelledby={headingId} className={`flex-col rounded-[14px] border border-line bg-surface ${className}`}>
      <div className="border-b border-line px-3 py-3">
        <h3 id={headingId} className="text-sm font-semibold">
          {A.title} <span className="font-normal text-muted">{people.length}</span>
        </h3>
        <p className="text-xs text-muted">{A.line}</p>
      </div>
      <ul className="flex flex-col">
        {people.map((p) => (
          <li key={p.memberId} className="border-b border-line last:border-b-0">
            <Link to={PAGES.player} search={{ member: p.memberId }} className="flex min-h-11 items-center justify-between gap-3 px-3 py-2 text-sm hover:bg-zinc-900">
              <span className="font-medium text-zinc-100">{p.characterName ?? p.member?.displayName ?? p.displayName}</span>
              <span className="text-xs text-muted">{A.archivedOn(day(p.archivedAt))}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
