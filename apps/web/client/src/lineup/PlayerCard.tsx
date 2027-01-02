import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { text } from "../text.js";
import { shortDate } from "../schedule/api.js";
import { sizeTile } from "../schedule/parts.js";
import { getPlayerOnTeam } from "../roster/api.js";
import type { NightState } from "../components/attendance.js";
import type { LineupPerson, LineupRaid } from "./api.js";

// The player card at the top of the Bench, and at the top of a placed person's sheet on a phone (the owner,
// 2027-01-02; reviews/ux-drawers/build-spec.md → Lineup page). It reads the player page's own answer
// (roster.manage, officers only), so the officer note comes only where the server's note.view passes,
// never from this page. Less / More is remembered.

const T = text.lineup.playerCard;
const A = text.attendance;
const LESS_KEY = "rc-lineup-card-less";

const SQUARE: Record<NightState, string> = {
  THERE: "bg-green-600",
  CALLED_OUT: "bg-yellow-600",
  NO_SHOW: "bg-red-600",
  EXCUSED: "bg-zinc-500",
};

const pctColor = (p: number | null) => (p === null ? "text-muted" : p >= 90 ? "text-green-400" : p >= 75 ? "text-amber-400" : "text-red-400");

export function usePlayerCard(memberKey: string, teamId: string) {
  return useQuery({
    // Under "player", so live updates and a note saved on the player page refetch it.
    queryKey: ["player", memberKey, "lineup", teamId],
    queryFn: () => getPlayerOnTeam(memberKey, teamId),
    staleTime: 30_000,
  });
}

export function PlayerCardBody({ person, teamId, raids, zone }: { person: LineupPerson; teamId: string; raids: LineupRaid[]; zone: string }) {
  const [less, setLess] = useState(() => localStorage.getItem(LESS_KEY) === "1");
  const card = usePlayerCard(person.key, teamId);
  const data = card.data?.status === "ok" ? card.data.data : null;
  const att = data?.attendance;
  const sizes = new Map(raids.map((r) => [r.instance, r.size]));
  const toggle = () => {
    localStorage.setItem(LESS_KEY, less ? "0" : "1");
    setLess(!less);
  };
  return (
    <div className="flex flex-col gap-[7px] text-[12.5px] text-zinc-300" data-pc data-less={less ? "" : undefined}>
      {card.isPending && <p className="text-muted">{T.loading}</p>}
      {!card.isPending && !data && (
        <p className="flex flex-wrap items-center gap-x-2 text-muted" data-pc-failed>
          {T.failed}
          <button type="button" className="inline-flex min-h-11 min-w-11 items-center font-semibold text-indigo-300 hover:underline" onClick={() => void card.refetch()}>
            {T.retry}
          </button>
        </p>
      )}
      {att && (
        <div className="flex min-w-0 items-center gap-2" aria-label={T.showedUpLabel(att.showedUp, att.nights.length)} role="group">
          <span className={`text-lg leading-none font-bold ${pctColor(att.showedUp)}`} aria-hidden="true" data-pc-pct>
            {T.showedUp(att.showedUp)}
          </span>
          <ol className="flex flex-wrap gap-[3px]" aria-label={A.stripLabel}>
            {att.nights.map((n) => {
              // An Optional night shows only as a counted no-show (from the lineup): ringed, and said so.
              const optional = (n as { kind?: string }).kind === "OFF_NIGHT";
              const words = A.square(shortDate(n.startsAt, zone), A.states[n.state] ?? n.state) + (optional ? T.optionalNight : "");
              return <li key={n.id} className={`block size-[11px] rounded-[3px] ${SQUARE[n.state]} ${optional ? "ring-1 ring-red-300 ring-offset-1 ring-offset-surface" : ""}`} aria-label={words} title={words} data-pc-optional={optional ? "" : undefined} />;
            })}
          </ol>
        </div>
      )}
      {data && !att && data.signUps && (
        <p className="text-zinc-300" data-pc-freelancer>
          {T.freelancer(data.signUps.signedUp, data.signUps.noShows)}
        </p>
      )}
      {!less && (
        <>
          {att && (
            <p className="text-zinc-400" data-pc-counts>
              {T.counts(att.noShows, att.excused, att.calledOut) + (person.attendance.satOut ? T.satOut(person.attendance.satOut) : "")}
            </p>
          )}
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" data-pc-saved>
            {person.saved.length === 0 ? (
              <span className="text-zinc-400">{T.notSaved}</span>
            ) : (
              <>
                <span className="text-zinc-400">{T.saved}</span>
                {person.saved.map((s) => {
                  const size = sizes.get(s.instance);
                  return (
                    <span key={s.raidId} className="inline-flex items-center gap-1">
                      {size !== undefined && <span aria-hidden="true" className={`rounded px-1 text-[10px] font-bold ${sizeTile(size)}`}>{size}</span>}
                      {s.raidName}
                    </span>
                  );
                })}
              </>
            )}
          </p>
          {data?.can.note && (
            <div data-pc-note>
              <div className="text-[10.5px] font-semibold tracking-[0.06em] text-zinc-400 uppercase">{T.note}</div>
              <p className={data.note ? "line-clamp-2 break-words text-zinc-200" : "text-muted"}>{data.note?.text ?? T.noNote}</p>
            </div>
          )}
        </>
      )}
      <div className="flex items-center justify-between gap-2">
        <button type="button" className="inline-flex min-h-11 min-w-11 items-center font-semibold text-indigo-300 hover:underline" aria-expanded={!less} onClick={toggle} data-pc-toggle>
          {less ? T.more : T.less}
        </button>
        <Link to="/player" search={{ member: person.key }} className="inline-flex min-h-11 items-center font-semibold text-indigo-300 hover:underline" data-pc-open>
          {T.open}
        </Link>
      </div>
    </div>
  );
}
