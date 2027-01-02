import { CLASS_TINT, classBg, classText } from "../components/classColors.js";
import { useEffect, useId, useState, type ReactNode } from "react";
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

// E6.1: a team's roster, for officers (roster.view) until E10. The guild and
// team live in the address bar; live updates refetch through the guild's
// query keys (["guild", id, …]), so the picked team and focus stay put.

const T = text.roster;
const selectClass = "min-h-11 rounded-md border border-line-strong bg-zinc-900 px-3 text-zinc-100";

export function RosterPage() {
  return <Gate wide open={(person, control) => <Roster person={person} control={control} />} />;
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

function Picker({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="text-sm text-zinc-300">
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
  const picker = showPicker ? (
      <Picker
        label={T.teamLabel}
        value={known ? picked : ""}
        options={[...(known ? [] : [{ value: "", label: T.pickTeam }]), ...data.teams.map((t) => ({ value: t.id, label: T.teamOption(t.name, people(t.counts)) }))]}
        onChange={(team) => void navigate({ search: { guild: guildId, team } })}
      />
    ) : null;
  return (
    <>
      {known ? (
        <TeamRoster key={picked} guildId={guildId} teamId={picked} control={control} picker={picker} />
      ) : (
        <>
          {header}
          {picker}
          <TeamGone guildId={guildId} firstTeamId={first.id} />
        </>
      )}
      {!known && <WaitingList guildId={guildId} />}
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
const roleOf = (p: RosterPlace): SpecRole => mainOf(p)?.mainRole ?? "DAMAGE";
const TILE_TEST: Record<Tile, (p: RosterPlace) => boolean> = {
  everyone: () => true,
  leaders: (p) => p.type !== "TRIAL" && p.lead === "GUILD_LEADER",
  officers: (p) => p.type !== "TRIAL" && p.lead === "OFFICER",
  // Guild leaders and officers count as Raiders too (rank badges' rule).
  raiders: (p) => p.type === "RAIDER",
  trials: (p) => p.type === "TRIAL",
  freelancers: (p) => p.type === "FREE_LANCER",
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

function TeamRoster({ guildId, teamId, control, picker }: { guildId: string; teamId: string; control: GateControl; picker: ReactNode }) {
  const [adding, setAdding] = useState(false);
  const addPanel = useId();
  const [last, setLast] = useState<LastChange | null>(null);
  const [tile, setTile] = useState<Tile>("everyone");
  const [query, setQuery] = useState("");
  const [cls, setCls] = useState<string | null>(null);
  const [folded, setFolded] = useState<Partial<Record<SpecRole, boolean>>>({});
  const searchId = useId();
  const roster = useQuery({ queryKey: ["guild", guildId, "roster", teamId], queryFn: () => getRoster(teamId) });
  useGateOn(roster.data, control, true);
  const result = roster.data;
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
  const shown = placed.filter(TILE_TEST[tile]).filter(matches).filter((p) => !pickedClass || classOf(p) === pickedClass);
  const tileLabel = pickedClass ? T.withClass(T.tiles[tile](2), className(pickedClass)) : T.tiles[tile](2);
  // Trials with a review date, soonest first (the date is only sent to officers).
  const reviews = placed.filter((p) => p.type === "TRIAL" && p.reviewBy).sort((a, b) => a.reviewBy!.localeCompare(b.reviewBy!));
  const groups = ROLES.map((role) => ({ role, people: shown.filter((p) => roleOf(p) === role).sort((a, b) => nameOf(a).localeCompare(nameOf(b), "en")) })).filter((g) => g.people.length > 0);
  const sectionId = (role: SpecRole) => `role-${team.id}-${role}`;
  const jump = (role: SpecRole) => {
    setFolded((f) => ({ ...f, [role]: false }));
    document.getElementById(sectionId(role))?.scrollIntoView({ block: "start" });
  };
  const search = (
    <div className="flex min-w-0 grow flex-col max-xl:basis-full xl:max-w-64">
      <label htmlFor={searchId} className="sr-only">
        {T.search}
      </label>
      <input
        id={searchId}
        type="search"
        placeholder={T.search}
        className="min-h-11 rounded-[10px] border border-line-strong bg-ground px-3.5 text-base text-zinc-100 placeholder:text-zinc-500"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoComplete="off"
      />
    </div>
  );
  return (
    <section className="flex flex-col gap-4" aria-labelledby={`team-${team.id}`}>
      <PageHeader
        id={`team-${team.id}`}
        eyebrow={team.name}
        title={T.title}
        intro={<UpdatedJustNow guildId={guildId} />}
        actions={canManage && <AddButton open={adding} panelId={addPanel} onToggle={() => setAdding(!adding)} />}
      />
      {picker}
      <div id={addPanel}>{canManage && adding && <AddForm guildId={guildId} teamId={team.id} teamName={team.name} close={() => setAdding(false)} onChange={setLast} />}</div>
      {last && <UndoLine key={`${last.kind}-${last.at}`} guildId={guildId} change={last} onDone={() => undefined} />}
      <div role="group" aria-label={T.tiles.label} className="grid grid-cols-3 gap-2 lg:grid-cols-5 xl:grid-cols-9">
        {TILES.map((t) => {
          const n = placed.filter(TILE_TEST[t]).length;
          const on = tile === t;
          const role = TILE_ROLE[t];
          const rank = TILE_RANK[t];
          return (
            <button
              key={t}
              type="button"
              aria-pressed={on}
              onClick={() => setTile(on ? "everyone" : t)}
              className={`@container relative flex min-h-16 min-w-0 flex-col items-start justify-center rounded-xl border px-2.5 py-2 text-left sm:px-3 ${t === "everyone" ? (on ? "border-indigo-400 bg-indigo-950 ring-1 ring-indigo-400 ring-inset" : "border-line bg-surface hover:bg-zinc-900") : TILE_TINT[t][on ? "on" : "rest"]}`}
            >
              <span className="text-xl leading-tight font-semibold sm:text-2xl">{n}</span>{" "}
              <span className={`max-w-full text-xs leading-tight sm:text-[13px] ${role ? ROLE_STYLE[role].words : rank ? RANK_STYLE[rank].words : "text-muted"}`}>{T.tiles[t](n)}</span>
              {(role || rank) && (
                <span className={ICON_LARGE_SPOT}>
                  {role ? <RoleIcon role={role} large /> : <RankIcon rank={rank!} large />}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {classes.length > 1 && (
        <div role="group" aria-label={T.classes.label} className="flex items-center gap-2 max-lg:-mx-4 max-lg:overflow-x-auto max-lg:px-4 max-lg:[mask-image:linear-gradient(to_right,black_85%,transparent)] lg:flex-wrap">
          <span aria-hidden="true" className="mr-1 text-xs font-bold tracking-[0.05em] text-muted max-lg:hidden">
            {T.classes.short}
          </span>
          {[null, ...classes].map((c) => {
            const on = pickedClass === c;
            const n = c === null ? placed.length : placed.filter((p) => classOf(p) === c).length;
            const name = c === null ? T.classes.all : className(c);
            return (
              <button
                key={c ?? "all"}
                type="button"
                aria-pressed={on}
                onClick={() => setCls(c)}
                className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm whitespace-nowrap ${c === null || !CLASS_TINT[c] ? (on ? "border-[#818cf8] bg-[#1e1b4b] ring-1 ring-[#818cf8] ring-inset" : "border-line-strong bg-surface hover:bg-zinc-900") : CLASS_TINT[c][on ? "on" : "rest"]}`}
              >
                {c !== null && <span aria-hidden="true" className={`size-2.5 rounded-full ${classBg(c)}`} />}
                <span className={c === null ? "text-zinc-100" : classText(c)}>{name}</span>{" "}
                <span className="text-muted">{n}</span>
              </button>
            );
          })}
        </div>
      )}
      {/* From 1280 px: a rail (Trial reviews, waiting requests) beside the role sections in two columns (the canvas's Roster boards). */}
      <div className="flex flex-col gap-4 xl:grid xl:grid-cols-[20rem_minmax(0,1fr)] xl:items-start xl:gap-5">
        <div className="flex flex-col gap-4">
          {canManage && reviews.length > 0 && <TrialReviews reviews={reviews} />}
          <WaitingCard guildId={guildId} />
          {canManage && <ArchiveCard guildId={guildId} className="hidden xl:flex" />}
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          {!placed.length && <p className="rounded-xl border border-dashed border-line-strong p-5 text-center text-muted">{T.empty(team.name)}</p>}
          {placed.length !== 0 && (
            <>
              {/* Phones and narrow windows: jump to a role. */}
              <nav aria-label={T.jumpLabel} className="sticky top-14 z-10 -mx-4 grid grid-cols-3 gap-1 border-b border-line bg-ground px-4 py-2 lg:top-16 xl:hidden">
                {ROLES.map((role) => (
                  <button key={role} type="button" onClick={() => jump(role)} className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg text-sm font-medium hover:bg-zinc-900 ${ROLE_STYLE[role].words}`}>
                    <RoleIcon role={role} />
                    {T.roleGroup[role]}
                  </button>
                ))}
              </nav>
              <div className="flex flex-col gap-3 xl:rounded-[14px] xl:border xl:border-line xl:bg-surface xl:p-4">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <div className="flex flex-wrap items-baseline gap-x-1.5">
                    <h3 className="text-[15px] font-semibold" aria-live="polite">
                      {tile === "raiders" || tile === "trials" ? T.panelTitle(tileLabel, team.name) : tileLabel} <span className="font-normal text-muted">{shown.length}</span>
                    </h3>
                    {canManage && <span className="text-[13px] text-muted max-sm:hidden">{`· ${T.pickSomeone}`}</span>}
                  </div>
                  {search}
                </div>
                {!shown.length && <p className="text-muted">{T.noMatch}</p>}
                {groups.map(({ role, people }) => {
                  const headingId = `${sectionId(role)}-h`;
                  const open = !folded[role];
                  return (
                    <section key={role} id={sectionId(role)} aria-labelledby={headingId} className="flex scroll-mt-32 flex-col gap-2 max-xl:rounded-[14px] max-xl:border max-xl:border-line max-xl:bg-surface max-xl:p-3">
                      <h4 id={headingId} className="m-0">
                        <button
                          type="button"
                          aria-expanded={open}
                          onClick={() => setFolded((f) => ({ ...f, [role]: open }))}
                          className={`flex min-h-11 w-full items-center gap-2 text-[11px] font-semibold tracking-[0.04em] uppercase ${ROLE_STYLE[role].words}`}
                        >
                          <span>
                            {T.roleGroup[role]}
                            <span className="sr-only">{T.groupDot}</span>
                          </span>
                          <span className="text-muted">{people.length}</span>
                          <span className={`h-px grow ${ROLE_STYLE[role].line}`} aria-hidden="true" />
                          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" className={`shrink-0 text-muted ${open ? "rotate-180" : ""}`} aria-hidden="true">
                            <path d="m6 9 6 6 6-6" />
                          </svg>
                        </button>
                      </h4>
                      {open && (
                        <ul className={ROSTER_CARDS} aria-labelledby={headingId}>
                          {people.map((place) => (
                            <RosterRow key={place.teamMemberId ?? place.personId} place={place} canManage={canManage} sharedFirstNames={sharedFirstNames} />
                          ))}
                        </ul>
                      )}
                    </section>
                  );
                })}
              </div>
            </>
          )}
          {canManage && <ArchiveCard guildId={guildId} className="flex xl:hidden" />}
        </div>
      </div>
    </section>
  );
}

/** Trials with a review date, soonest first: each opens their player page to keep, promote or let go. */
function TrialReviews({ reviews }: { reviews: RosterPlace[] }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col rounded-[14px] border border-line bg-surface">
      <h3 id={id} className="flex items-center gap-2 border-b border-line px-3 py-2.5 text-sm font-semibold">
        <RankIcon rank="TRIAL" />
        <span className="grow">{T.trialReviews}</span>
        <span className="font-normal text-muted">{reviews.length}</span>
      </h3>
      <ul className="flex flex-col">
        {reviews.map((place) => {
          const main = mainOf(place);
          return (
            <li key={place.teamMemberId ?? place.personId} className="border-b border-line last:border-b-0">
              <Link to={PAGES.player} search={{ id: place.teamMemberId! }} className="flex min-h-12 flex-wrap content-center items-center gap-x-2.5 gap-y-1 px-3 py-1.5 hover:bg-zinc-900">
                <RoleBadge role={roleOf(place)} off={null} />
                <span className="flex flex-[1_1_0] flex-col">
                  <span className={`text-sm leading-snug font-semibold break-words ${classText(main?.class)}`}>{nameOf(place)}</span>
                  <span className="text-xs text-muted max-xl:hidden">{specLine(place)}</span>
                </span>
                <ReviewChip place={place} />
              </Link>
            </li>
          );
        })}
      </ul>
      <p className="border-t border-line px-3 py-2 text-xs text-muted max-xl:hidden">{T.trialReviewsNote}</p>
    </section>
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
 * A wider browser gets more columns, not wider cards (owner, 2027-01-01): as many of at least 320 px as fit, sharing
 * the row so none of it is left empty. Two from 1280 px, where the rail leaves each a little less.
 */
const ROSTER_CARDS = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,320px),1fr))] gap-2 xl:max-[1439px]:grid-cols-2";

/** One person, as a card: a link to their player page for officers, plain for everyone else. */
function RosterRow({ place, canManage, sharedFirstNames }: { place: RosterPlace; canManage: boolean; sharedFirstNames: Set<string> }) {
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
  const card = `flex min-h-14 flex-wrap content-center items-center gap-x-3 gap-y-1 rounded-[10px] border px-3 py-2 ${due ? "border-amber-600" : "border-line"}`;
  return (
    <li>
      {canManage && (place.teamMemberId || place.memberId) ? (
        <Link to={PAGES.player} search={place.teamMemberId ? { id: place.teamMemberId } : { member: place.memberId! }} className={`${card} hover:bg-zinc-900`}>
          {inner}
        </Link>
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

/** Beside the roster: how many are waiting to join, with Review requests (only where join.decide passes). */
function WaitingCard({ guildId }: { guildId: string }) {
  const query = useQuery({ queryKey: ["guild", guildId, "requests"], queryFn: () => getRequests(guildId) });
  if (query.data?.status !== "ok") return null;
  const n = query.data.data.waiting.length;
  if (n === 0) return null;
  return (
    <div className="flex items-center justify-between gap-3 rounded-[14px] border border-line bg-surface px-3 py-3">
      <span className="flex flex-col">
        <span className="text-sm font-semibold">{T.waitingCard(n)}</span>
        <span className="text-xs text-muted">{T.waitingVia}</span>
      </span>
      <Link to={PAGES.requests} search={{ guild: guildId }} className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-line-strong px-3 text-sm font-semibold hover:bg-zinc-900">
        {T.reviewRequests}
      </Link>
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
