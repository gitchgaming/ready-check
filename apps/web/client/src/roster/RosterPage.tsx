import { useEffect, useId, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Gate, SignedInBar, type GateControl } from "../App.js";
import { UpdatedJustNow } from "../LiveUpdates.js";
import { PAGES } from "../pages.js";
import { fetchHome, siteFeatures, type ApiResult, type Person } from "../session.js";
import { text } from "../text.js";
import { getRoster, getTeams, type PlaceType, type RosterData, type RosterPlace, type TeamsData } from "./api.js";
import { getRequests } from "../requests/api.js";
import { NoTeamFreelancers } from "./NoTeamFreelancers.js";
import { AddPanel, MakeFreelancerPanel, ManageRow, UndoLine, type LastChange } from "./Manage.js";
import { alsoOnLine, altLine, limitedLine, rolesLine, summaryLine, trialWeek } from "./wording.js";

// E6.1: a team's roster, for officers (roster.view) until E10. The guild and
// team live in the address bar; live updates refetch through the guild's
// query keys (["guild", id, …]), so the picked team and focus stay put.

const T = text.roster;
const GROUPS: PlaceType[] = ["RAIDER", "TRIAL", "FREE_LANCER"];
const selectClass = "min-h-11 rounded-md border border-zinc-600 bg-zinc-900 px-3 text-zinc-100";

export function RosterPage() {
  return <Gate top wide open={(person, control) => <Roster person={person} control={control} />} />;
}

function Loading() {
  return (
    <p className="text-sm text-zinc-400" role="status">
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
      <SignedInBar name={person.displayName} />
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

function TeamRoster({ guildId, guildName, teamId, control }: { guildId: string; guildName: string; teamId: string; control: GateControl }) {
  const [last, setLast] = useState<LastChange | null>(null);
  const roster = useQuery({ queryKey: ["guild", guildId, "roster", teamId], queryFn: () => getRoster(teamId) });
  useGateOn(roster.data, control, true);
  const result = roster.data;
  if (!result) return <Loading />;
  if (result.status === "notFound" || (result.status === "closed" && result.reason === "not_allowed")) return <p className="text-zinc-300">{T.teamGone}</p>;
  if (result.status !== "ok") return result.status === "unreachable" || result.status === "busy" ? <Unreachable /> : <Loading />;
  const { team, roster: places }: RosterData = result.data;
  const now = new Date();
  const firstNames = places.map((p) => mainOf(p)?.firstName).filter((n): n is string => n !== undefined);
  const sharedFirstNames = new Set(firstNames.filter((n, i) => firstNames.indexOf(n) !== i));
  // Roles count the team's own places; the guild's Freelancers aren't on it (feature 3).
  const placed = places.filter((p) => !p.freelancer);
  return (
    <section className="flex flex-col gap-4" aria-labelledby={`team-${team.id}`}>
      <h3 id={`team-${team.id}`} className="text-xl font-semibold">
        {team.name}
      </h3>
      <p className="text-zinc-300">{summaryLine(siteFeatures().freelancers ? team.counts : { ...team.counts, freelancers: 0 }, team.name)}</p>
      {placed.length > 0 && <p className="text-zinc-300">{rolesLine(placed.map((p) => mainOf(p)?.mainRole ?? null))}</p>}
      {last && <UndoLine key={`${last.kind}-${last.at}`} guildId={guildId} change={last} onDone={() => undefined} />}
      <AddPanel guildId={guildId} teamId={team.id} teamName={team.name} onChange={setLast} />
      {GROUPS.map((type) => {
        // Trials with a review due first: they're what an officer opens that group for.
        const group = places.filter((p) => p.type === type).sort((a, b) => Number(b.reviewDue) - Number(a.reviewDue));
        if (group.length === 0) return null;
        const headingId = `group-${team.id}-${type}`;
        const items = group.map((place) => (
          <Place key={place.teamMemberId ?? `f-${place.personId}`} place={place} now={now} sharedFirstNames={sharedFirstNames}>
            <ManageRow guildId={guildId} guildName={guildName} place={place} name={nameOf(place)} onChange={setLast} />
          </Place>
        ));
        if (type === "FREE_LANCER") {
          // While Freelancers are switched off, the roster shows none of them.
          if (!siteFeatures().freelancers) return null;
          // Feature 3: the guild's Freelancers, last and folded, with their count in the heading.
          return (
            <details key={type} className="flex flex-col gap-2">
              <summary id={headingId} className="flex min-h-11 cursor-pointer items-center text-lg font-semibold">
                {T.freelancersHeading(group.length)}
              </summary>
              <p className="text-sm text-zinc-300">{T.freelancersLine}</p>
              <MakeFreelancerPanel guildId={guildId} onChange={setLast} />
              <ul className="gap-x-8 lg:columns-2" aria-labelledby={headingId}>
                {items}
              </ul>
            </details>
          );
        }
        return (
          <section key={type} className="flex flex-col gap-2" aria-labelledby={headingId}>
            <h4 id={headingId} className="text-lg font-semibold">
              {`${T.group[type]} (${group.length})`}
            </h4>
            <ul className="gap-x-8 lg:columns-2" aria-labelledby={headingId}>
              {items}
            </ul>
          </section>
        );
      })}
    </section>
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
      {main ? <p className="text-sm text-zinc-300">{T.specs(T.className[main.class], main.main, main.off)}</p> : <p className="text-sm text-zinc-400">{T.noCharacter}</p>}
      {main &&
        alts.map((alt) => (
          <p key={alt.id} className="text-sm text-zinc-400">
            {altLine(alt, main, { className: T.className[alt.class], fullMain: sharedFirstNames.has(main.firstName) })}
          </p>
        ))}
      {place.limitedTo && place.limitedTo.length > 0 && <p className="text-sm text-zinc-300">{limitedLine(place.limitedTo)}</p>}
      {(place.alsoOn ?? []).map((a) => (
        <p key={`${a.teamName}-${a.type}`} className="text-sm text-zinc-400">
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
