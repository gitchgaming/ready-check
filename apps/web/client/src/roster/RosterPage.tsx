import { ClassColorsButton, rowTint, useClassColors } from "../components/ClassColors.js";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Gate, type GateControl } from "../App.js";
import { UpdatedJustNow } from "../LiveUpdates.js";
import { PAGES } from "../pages.js";
import { fetchHome, siteFeatures, type ApiResult, type Person } from "../session.js";
import { text } from "../text.js";
import { getRoster, getTeams, type RosterData, type RosterPlace, type TeamsData } from "./api.js";
import { ROLE_STYLE, RoleBadge, type SpecRole } from "../components/RoleBadge.js";
import { getRequests } from "../requests/api.js";
import { NoTeamFreelancers } from "./NoTeamFreelancers.js";
import { AddPanel, MakeFreelancerPanel, ManageRow, UndoLine, type LastChange } from "./Manage.js";
import { alsoOnLine, altLine, limitedLine, trialWeek } from "./wording.js";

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
  const guilds = home.data?.status === "ok" ? home.data.data.guilds.filter((g) => g.canViewRoster) : [];
  const guildId = guilds.find((g) => g.id === search.guild)?.id ?? guilds[0]?.id;

  let body: ReactNode;
  if (!home.data) body = <Loading />;
  else if (home.data.status !== "ok") body = home.data.status === "closed" || home.data.status === "signedOut" ? <Loading /> : <Unreachable />;
  else if (!guildId) body = <p className="text-zinc-300">{T.officersOnly}</p>;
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

  return (
    <>
      <h2 className="text-2xl font-semibold">{T.title}</h2>
      {body}
    </>
  );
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

function GuildRoster({ guildId, teamId, control }: { guildId: string; teamId: string | undefined; control: GateControl }) {
  const navigate = useNavigate({ from: "/roster" });
  const teams = useQuery({ queryKey: ["guild", guildId, "teams"], queryFn: () => getTeams(guildId) });
  useGateOn(teams.data, control, true);
  const result = teams.data;
  if (!result) return <Loading />;
  if (result.status === "closed" && result.reason === "not_allowed") return <p className="text-zinc-300">{T.officersOnly}</p>;
  if (result.status !== "ok") return result.status === "unreachable" || result.status === "busy" ? <Unreachable /> : <Loading />;
  const data: TeamsData = result.data;
  if (data.teams.length === 0)
    return (
      <>
        <p className="text-zinc-300">{T.noTeams}</p>
        {siteFeatures().freelancers && <NoTeamFreelancers guildId={guildId} hasTeams={false} control={control} />}
        <WaitingList guildId={guildId} />
      </>
    );
  const first = data.teams[0]!;
  const picked = teamId ?? first.id;
  const known = data.teams.some((t) => t.id === picked);
  // The team's own people; the guild's Freelancers belong to every team (feature 3).
  const people = (c: { raiders: number; trials: number; freelancers: number }) => c.raiders + c.trials;
  return (
    <>
      <Picker
        label={T.teamLabel}
        value={known ? picked : ""}
        options={[...(known ? [] : [{ value: "", label: T.pickTeam }]), ...data.teams.map((t) => ({ value: t.id, label: T.teamOption(t.name, people(t.counts)) }))]}
        onChange={(team) => void navigate({ search: { guild: guildId, team } })}
      />
      <UpdatedJustNow guildId={guildId} />
      {known ? (
        <TeamRoster key={picked} guildId={guildId} guildName={data.guild.name} teamId={picked} control={control} />
      ) : (
        <TeamGone guildId={guildId} firstTeamId={first.id} />
      )}
      {siteFeatures().freelancers && <NoTeamFreelancers guildId={guildId} hasTeams control={control} />}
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

type Tile = "everyone" | "raiders" | "trials" | "tanks" | "healers" | "damage";
const TILES: Tile[] = ["everyone", "raiders", "trials", "tanks", "healers", "damage"];
const ROLES: SpecRole[] = ["TANK", "HEALER", "DAMAGE"];
const roleOf = (p: RosterPlace): SpecRole => mainOf(p)?.mainRole ?? "DAMAGE";
const TILE_TEST: Record<Tile, (p: RosterPlace) => boolean> = {
  everyone: () => true,
  raiders: (p) => p.type === "RAIDER",
  trials: (p) => p.type === "TRIAL",
  tanks: (p) => roleOf(p) === "TANK",
  healers: (p) => roleOf(p) === "HEALER",
  damage: (p) => roleOf(p) === "DAMAGE",
};
const reviewDate = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(new Date(iso));

function TeamRoster({ guildId, guildName, teamId, control }: { guildId: string; guildName: string; teamId: string; control: GateControl }) {
  const [last, setLast] = useState<LastChange | null>(null);
  const [tile, setTile] = useState<Tile>("everyone");
  const [query, setQuery] = useState("");
  const [classMode, toggleClassMode] = useClassColors();
  const searchId = useId();
  const roster = useQuery({ queryKey: ["guild", guildId, "roster", teamId], queryFn: () => getRoster(teamId) });
  useGateOn(roster.data, control, true);
  const result = roster.data;
  if (!result) return <Loading />;
  if (result.status === "notFound" || (result.status === "closed" && result.reason === "not_allowed")) return <p className="text-zinc-300">{T.teamGone}</p>;
  if (result.status !== "ok") return result.status === "unreachable" || result.status === "busy" ? <Unreachable /> : <Loading />;
  const { team, roster: places, canManage }: RosterData = result.data;
  const firstNames = places.map((p) => mainOf(p)?.firstName).filter((n): n is string => n !== undefined);
  const sharedFirstNames = new Set(firstNames.filter((n, i) => firstNames.indexOf(n) !== i));
  // The team's own places; the guild's Freelancers aren't on it (feature 3) and sit in their fold.
  const placed = places.filter((p) => !p.freelancer && p.type !== "FREE_LANCER");
  const freelancers = places.filter((p) => p.freelancer || p.type === "FREE_LANCER");
  const needle = query.trim().toLocaleLowerCase();
  const matches = (p: RosterPlace) => !needle || nameOf(p).toLocaleLowerCase().includes(needle) || p.displayName.toLocaleLowerCase().includes(needle);
  const shown = placed.filter(TILE_TEST[tile]).filter(matches);
  const tileLabel = T.tiles[tile];
  return (
    <section className="flex flex-col gap-4" aria-labelledby={`team-${team.id}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <h3 id={`team-${team.id}`} className="text-lg font-semibold">
          {team.name}
        </h3>
        {canManage && <AddPanel primary guildId={guildId} teamId={team.id} teamName={team.name} onChange={setLast} />}
      </div>
      {last && <UndoLine key={`${last.kind}-${last.at}`} guildId={guildId} change={last} onDone={() => undefined} />}
      <div role="group" aria-label={T.tiles.label} className="grid grid-cols-3 gap-2 lg:grid-cols-6">
        {TILES.map((t) => {
          const n = placed.filter(TILE_TEST[t]).length;
          const on = tile === t;
          return (
            <button
              key={t}
              type="button"
              aria-pressed={on}
              onClick={() => setTile(on ? "everyone" : t)}
              className={`flex min-h-16 flex-col items-start justify-center rounded-xl border px-3 py-2 text-left ${on ? "border-accent-line bg-accent-soft" : "border-line bg-surface hover:bg-zinc-900"}`}
            >
              <span className="text-2xl font-semibold">{n}</span>{" "}
              <span className="text-[13px] text-muted">{T.tiles[t]}</span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={searchId} className="text-sm font-medium text-zinc-300">
          {T.search}
        </label>
        <input id={searchId} type="search" className="min-h-11 rounded-md border border-line-strong bg-zinc-900 px-3 text-base text-zinc-100" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-[15px] font-semibold" aria-live="polite">
          {T.showing(tileLabel, shown.length)}
        </h4>
        <div className="flex flex-wrap items-center gap-3">
          {canManage && <span className="text-sm text-muted">{T.pickSomeone}</span>}
          <ClassColorsButton on={classMode} onToggle={toggleClassMode} />
        </div>
      </div>
      {!placed.length && <p className="rounded-xl border border-dashed border-line-strong p-5 text-center text-muted">{T.empty(team.name)}</p>}
      {placed.length !== 0 && !shown.length && <p className="text-muted">{T.noMatch}</p>}
      {shown.length !== 0 && (
        <div className="flex flex-col gap-3">
          {ROLES.map((role) => {
            const group = shown.filter((p) => roleOf(p) === role).sort((a, b) => nameOf(a).localeCompare(nameOf(b), "en"));
            if (group.length === 0) return null;
            const headingId = `role-${team.id}-${role}`;
            return (
              <section key={role} aria-labelledby={headingId} className="flex flex-col gap-1">
                <p id={headingId} className={`flex items-center gap-2 border-t pt-2 text-xs font-semibold uppercase tracking-wide ${ROLE_STYLE[role].divider}`}>
                  {`${T.roleGroup[role]} · ${group.length}`}
                </p>
                <ul className="flex flex-col gap-1" aria-labelledby={headingId}>
                  {group.map((place) => (
                    <RosterRow key={place.teamMemberId ?? place.personId} place={place} canManage={canManage} sharedFirstNames={sharedFirstNames} classMode={classMode} />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
      {siteFeatures().freelancers && freelancers.length > 0 && (
        // Feature 3: the guild's Freelancers, last and folded, with their count in the heading.
        <details className="flex flex-col gap-2">
          <summary id={`group-${team.id}-free`} className="flex min-h-11 cursor-pointer items-center text-lg font-semibold">
            {T.freelancersHeading(freelancers.length)}
          </summary>
          <p className="text-sm text-zinc-300">{T.freelancersLine}</p>
          {canManage && <MakeFreelancerPanel guildId={guildId} onChange={setLast} />}
          <ul className="gap-x-8 lg:columns-2" aria-labelledby={`group-${team.id}-free`}>
            {freelancers.map((place) => (
              <Place key={place.teamMemberId ?? `f-${place.personId}`} place={place} now={new Date()} sharedFirstNames={sharedFirstNames}>
                {canManage && <ManageRow guildId={guildId} guildName={guildName} place={place} name={nameOf(place)} onChange={setLast} />}
              </Place>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** One person: a link to their player page for officers (no Manage buttons on rows), plain for everyone else. */
function RosterRow({ place, canManage, sharedFirstNames, classMode }: { place: RosterPlace; canManage: boolean; sharedFirstNames: Set<string>; classMode: boolean }) {
  const main = mainOf(place);
  const name = nameOf(place);
  const alts = siteFeatures().alts && main ? place.characters.filter((c) => c !== main) : [];
  const off = main?.offRole ?? null;
  const inner = (
    <>
      <RoleBadge role={roleOf(place)} off={off && off !== roleOf(place) ? off : null} />
      <span className="flex min-w-0 grow flex-col lg:flex-row lg:items-center lg:gap-4">
        <span className="flex min-w-0 flex-col lg:w-56 lg:shrink-0">
          <span className="truncate font-semibold">{name}</span>
          <span className="truncate text-sm">
            <span className={ROLE_STYLE[roleOf(place)].words}>{text.night.role[roleOf(place)]}</span>
            {off && off !== roleOf(place) && <span className="text-muted">{` · OS ${text.night.role[off]}`}</span>}
          </span>
        </span>
        <span className="truncate text-sm text-muted lg:grow">
          {[main ? T.className[main.class] : T.noCharacter, main?.main, text.manage.place[place.type as "RAIDER" | "TRIAL"]].filter(Boolean).join(" · ")}
        </span>
        {alts.map((alt) => (
          <span key={alt.id} className="truncate text-sm text-muted">
            {altLine(alt, main!, { className: T.className[alt.class], fullMain: sharedFirstNames.has(main!.firstName) })}
          </span>
        ))}
      </span>
      {place.type === "TRIAL" && place.reviewBy && (
        <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium ${place.reviewDue ? "border-amber-500 bg-warning-ground text-amber-200" : "border-amber-700 text-amber-200"}`}>
          {place.reviewDue ? T.reviewDue : T.reviewOn(reviewDate(place.reviewBy))}
        </span>
      )}
      {canManage && (
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-muted" aria-hidden="true">
          <path d="m9 6 6 6-6 6" />
        </svg>
      )}
    </>
  );
  const row = `flex min-h-14 items-center gap-3 rounded-lg px-2 py-2 ${rowTint(classMode, main?.class, ROLE_STYLE[roleOf(place)].row)}`;
  return (
    <li>
      {canManage && place.teamMemberId ? (
        <Link to={PAGES.player} search={{ id: place.teamMemberId }} className={`${row} hover:bg-zinc-900`}>
          {inner}
        </Link>
      ) : (
        <div className={row}>{inner}</div>
      )}
    </li>
  );
}

const mainOf = (place: RosterPlace) => place.characters.find((c) => c.isMain) ?? place.characters[0];
const nameOf = (place: RosterPlace) => {
  const main = mainOf(place);
  return main ? T.characterName(main.firstName, main.lastName) : place.displayName;
};

function Place({ place, now, sharedFirstNames, children }: { place: RosterPlace; now: Date; sharedFirstNames: Set<string>; children?: ReactNode }) {
  const main = mainOf(place);
  // While alts are switched off, a roster shows mains only (alts from before stay stored).
  const alts = siteFeatures().alts ? place.characters.filter((c) => c !== main) : [];
  return (
    // break-inside-avoid: in two columns (filled left first, A to Z down each), a person never splits.
    <li className="flex break-inside-avoid flex-col gap-1 border-t border-zinc-800 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{main ? T.characterName(main.firstName, main.lastName) : place.displayName}</span>
        {place.type === "TRIAL" && <span className="rounded-full border border-sky-400 px-2 py-0.5 text-sm text-sky-200">{trialWeek(place.addedAt, now)}</span>}
        {place.reviewDue && <span className="rounded-full border border-amber-400 px-2 py-0.5 text-sm text-amber-200">{T.reviewDue}</span>}
      </div>
      {main ? <p className="text-sm text-zinc-300">{T.specs(T.className[main.class], main.main, main.off)}</p> : <p className="text-sm text-muted">{T.noCharacter}</p>}
      {main &&
        alts.map((alt) => (
          <p key={alt.id} className="text-sm text-muted">
            {altLine(alt, main, { className: T.className[alt.class], fullMain: sharedFirstNames.has(main.firstName) })}
          </p>
        ))}
      {place.limitedTo && place.limitedTo.length > 0 && <p className="text-sm text-zinc-300">{limitedLine(place.limitedTo)}</p>}
      {(place.alsoOn ?? []).map((a) => (
        <p key={`${a.teamName}-${a.type}`} className="text-sm text-muted">
          {alsoOnLine(a)}
        </p>
      ))}
      {children}
    </li>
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
