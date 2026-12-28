import { useEffect, type ReactNode } from "react";
import { Link, useSearch } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Gate, SignedInBar, secondaryClass, type GateControl } from "../App.js";
import { UpdatedJustNow } from "../LiveUpdates.js";
import { PAGES } from "../pages.js";
import type { Person } from "../session.js";
import { text } from "../text.js";
import { getStagingRoster, type RosterResult, type StagingPlace, type StagingTeam, type StagingWaiting } from "./api.js";

// E2's "something to try" (staging only): every team's roster, read only.
// E6's real Pool and Roster pages replace it. Live updates refetch it.

const T = text.roster;

export function RosterPage() {
  return <Gate open={(person, control) => <Roster person={person} control={control} />} />;
}

function Roster({ person, control }: { person: Person; control: GateControl }) {
  const query = useQuery({ queryKey: ["stagingRoster"], queryFn: getStagingRoster });
  const search = useSearch({ from: "/roster" });
  const result: RosterResult = query.data ?? { status: "loading" };
  useEffect(() => {
    if (result.status === "signedOut") control.signedOut();
    if (result.status === "closed") control.reload();
    // Only when the answer changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  let body: ReactNode;
  if (result.status === "loading") {
    body = (
      <p className="text-sm text-zinc-400" role="status">
        {text.loading}
      </p>
    );
  } else if (result.status === "notFound") {
    body = <p className="text-zinc-300">{T.stagingOnly}</p>;
  } else if (result.status !== "ok") {
    body = (
      <p className="text-zinc-300" role="alert">
        {text.unreachable}
      </p>
    );
  } else if (result.data.guilds.length === 0) {
    body = <p className="text-zinc-300">{T.noGuilds}</p>;
  } else {
    // From a guild's card on the home page: that guild only, if this person can see it.
    const picked = result.data.guilds.filter((g) => g.id === search.guild);
    body = (picked.length ? picked : result.data.guilds).map((guild) => (
      <section key={guild.id} className="flex flex-col gap-4" aria-labelledby={`guild-${guild.id}`}>
        <h2 id={`guild-${guild.id}`} className="text-xl font-semibold">
          {guild.name}
        </h2>
        <UpdatedJustNow guildId={guild.id} />
        {guild.waiting && <Waiting guildId={guild.id} waiting={guild.waiting} />}
        {guild.teams.length === 0 ? <p className="text-zinc-300">{T.noTeams}</p> : guild.teams.map((team) => <Team key={team.id} team={team} />)}
      </section>
    ));
  }

  return (
    <>
      <h1 className="text-2xl font-semibold">{T.title}</h1>
      <p className="text-sm text-zinc-400">{T.note}</p>
      {body}
      <Link to={PAGES.home} className={secondaryClass}>
        {text.backHome}
      </Link>
      <SignedInBar name={person.displayName} />
    </>
  );
}

function Team({ team }: { team: StagingTeam }) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-zinc-700 p-4" aria-labelledby={`team-${team.id}`}>
      <h3 id={`team-${team.id}`} className="text-lg font-semibold">
        {team.name}
      </h3>
      <p className="text-sm text-zinc-300">{T.counts(team.counts.raiders, team.counts.trials, team.counts.freelancers)}</p>
      {team.roster.length === 0 ? (
        <p className="text-zinc-400">{T.empty}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {team.roster.map((place) => (
            <Place key={place.teamMemberId} place={place} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Place({ place }: { place: StagingPlace }) {
  const [main, ...alts] = place.characters;
  return (
    <li className="flex flex-col gap-1 border-t border-zinc-800 pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{main ? T.characterName(main.firstName, main.lastName) : place.displayName}</span>
        {place.type !== "RAIDER" && (
          <span className="rounded-full border border-sky-400 px-2 py-0.5 text-sm text-sky-200">{T.type[place.type]}</span>
        )}
        {place.reviewBy && <span className="text-sm text-zinc-400">{T.reviewBy(new Date(place.reviewBy).toLocaleDateString(undefined, { day: "numeric", month: "short" }))}</span>}
      </div>
      {main ? (
        <p className="text-sm text-zinc-300">{T.specs(T.className[main.class], main.main, main.off)}</p>
      ) : (
        <p className="text-sm text-zinc-400">{T.noCharacter}</p>
      )}
      {alts.map((alt) => (
        <p key={alt.id} className="text-sm text-zinc-400">
          {T.alt(T.characterName(alt.firstName, alt.lastName), T.className[alt.class], alt.main)}
        </p>
      ))}
    </li>
  );
}

function Waiting({ guildId, waiting }: { guildId: string; waiting: StagingWaiting[] }) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-zinc-700 p-4" aria-labelledby={`waiting-${guildId}`}>
      <h3 id={`waiting-${guildId}`} className="text-lg font-semibold">
        {T.waitingTitle}
      </h3>
      {waiting.length === 0 ? (
        <p className="text-zinc-400">{T.waitingNone}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {waiting.map((w) => {
            const [main, ...alts] = w.characters;
            return (
              <li key={w.memberId} className="flex flex-col gap-1 border-t border-zinc-800 pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{main ? T.characterName(main.firstName, main.lastName) : w.displayName}</span>
                  <span className="rounded-full border border-sky-400 px-2 py-0.5 text-sm text-sky-200">{T.commitment[w.commitment]}</span>
                  <span className="text-sm text-zinc-400">
                    {T.askedAt(new Date(w.requestedAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }))}
                  </span>
                </div>
                {main && <p className="text-sm text-zinc-300">{T.specs(T.className[main.class], main.main, main.off)}</p>}
                {alts.map((alt) => (
                  <p key={alt.id} className="text-sm text-zinc-400">
                    {T.alt(T.characterName(alt.firstName, alt.lastName), T.className[alt.class], alt.main)}
                  </p>
                ))}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
