import { useEffect, useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { buttonClass, secondaryClass, type GateControl } from "../App.js";
import { Chip } from "../components/Chip.js";
import { text } from "../text.js";
import { pickTeam, startFor, teamsToSend, type Pick } from "../requests/approveTeams.js";
import { getNoTeam, getTeams, pickTeams, type NoTeamFreelancer } from "./api.js";

// Pick now or Decide later (approve-team-checkboxes-contract.md): the
// guild's Freelancers with no team to sign up for (decided later, or every
// chosen team removed), on every roster, behind freelancer.manage (the list
// answers 403 to anyone else, and then nothing shows). Pick their teams
// follows Approve's Freelancer rules: every team selected to start, at least
// one kept, and "all" only when every team drawn is still selected and the
// teams haven't changed since they were drawn.

const T = text.roster;
const R = text.requests;

const nameOf = (f: NoTeamFreelancer) => f.character ?? f.member?.displayName ?? T.someone;

export function NoTeamFreelancers({ guildId, hasTeams, control }: { guildId: string; hasTeams: boolean; control: GateControl }) {
  const query = useQuery({ queryKey: ["guild", guildId, "freelancers", "no-team"], queryFn: () => getNoTeam(guildId) });
  const [open, setOpen] = useState<string | null>(null);
  const [done, setDone] = useState<string>();
  const headingId = useId();
  if (query.data?.status !== "ok") return null;
  const list = query.data.data.freelancers;
  // Once the last one has teams, only the result line stays.
  if (list.length === 0)
    return done ? (
      <p role="status" className="text-indigo-200">
        {done}
      </p>
    ) : null;
  return (
    <section className="flex flex-col gap-2" aria-labelledby={headingId}>
      <h4 id={headingId} className="text-lg font-semibold">
        {T.noTeamHeading(list.length)}
      </h4>
      {done && (
        <p role="status" className="text-indigo-200">
          {done}
        </p>
      )}
      {list.length > 0 && <p className="text-sm text-zinc-300">{hasTeams ? T.noTeamLine : T.noTeamAddFirst}</p>}
      <ul className="flex flex-col gap-2" aria-labelledby={headingId}>
        {list.map((f) => (
          <li key={f.guildFreelancerId} className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span>{nameOf(f)}</span>
              {f.member && <span className="text-sm text-zinc-400">{`@${f.member.username}`}</span>}
              {hasTeams && open !== f.guildFreelancerId && (
                <button type="button" className={secondaryClass} onClick={() => (setOpen(f.guildFreelancerId), setDone(undefined))} aria-label={T.pickTheirTeams(nameOf(f))}>
                  {T.pickTeamsButton}
                </button>
              )}
            </div>
            {open === f.guildFreelancerId && (
              <PickTeamsPanel
                guildId={guildId}
                freelancer={f}
                close={() => setOpen(null)}
                done={(line) => (setOpen(null), setDone(line))}
                control={control}
              />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function PickTeamsPanel({
  guildId,
  freelancer,
  close,
  done,
  control,
}: {
  guildId: string;
  freelancer: NoTeamFreelancer;
  close: () => void;
  done: (line: string) => void;
  control: GateControl;
}) {
  const queries = useQueryClient();
  const teams = useQuery({ queryKey: ["guild", guildId, "teams"], queryFn: () => getTeams(guildId) });
  const loaded = teams.data?.status === "ok";
  const live = teams.data?.status === "ok" ? [...teams.data.data.teams].sort((x, y) => x.name.localeCompare(y.name, "en", { sensitivity: "base" })) : [];
  const liveKey = live.map((t) => t.id).sort().join(",");
  // The teams as drawn: a change while open resets the picks and says so, as Approve does.
  const [drawn, setDrawn] = useState<{ key: string; teams: typeof live } | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  useEffect(() => {
    if (!loaded) return;
    if (drawn === null) return setDrawn({ key: liveKey, teams: live });
    if (drawn.key !== liveKey) {
      setDrawn({ key: liveKey, teams: live });
      setPick(null);
      setNotice(R.teamsChanged);
    }
    // Only when the live teams change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, liveKey, drawn === null]);
  const list = (drawn?.teams ?? live).map((t) => live.find((l) => l.id === t.id) ?? t);
  const ids = list.map((t) => t.id);
  const current: Pick = pick ?? startFor("FREE_LANCER", ids);
  const shown = current.teams.filter((id) => ids.includes(id));
  const groupName = useId();
  const hintId = useId();
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), [loaded]);
  const teamName = (id: string) => list.find((t) => t.id === id)?.name ?? "";
  const line = ids.every((id) => shown.includes(id)) ? R.anyTeamLine : R.someTeamsLine(shown.map(teamName));
  const name = freelancer.character ?? freelancer.member?.displayName ?? T.someone;

  const save = async () => {
    if (!loaded || drawn === null || drawn.key !== liveKey || shown.length === 0) return;
    setBusy(true);
    const fresh = await teams.refetch();
    const freshKey = fresh.data?.status === "ok" ? fresh.data.data.teams.map((t) => t.id).sort().join(",") : null;
    if (freshKey !== drawn.key) {
      setBusy(false);
      if (freshKey === null) setRefusal(R.unreachable);
      return;
    }
    const result = await pickTeams(guildId, freelancer.guildFreelancerId, freelancer.version, teamsToSend({ shown: ids, checked: shown }));
    setBusy(false);
    if (result.status === "signedOut") return control.signedOut();
    void queries.invalidateQueries({ queryKey: ["guild", guildId] });
    void queries.invalidateQueries({ queryKey: ["home"] });
    if (result.status === "ok") return done(T.teamsPicked(name, result.teams));
    if (result.status === "unreachable") return setRefusal(R.unreachable);
    if (result.code === "team_removed") {
      setPick(null);
      setDrawn(null);
    }
    setRefusal(T.pickTeamsRefusal(result.code));
  };

  return (
    <div role="group" aria-label={T.pickTheirTeams(name)} className="flex flex-col gap-3 rounded-md border border-zinc-600 p-3">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm text-zinc-300">{T.pickTeamsLegend}</legend>
          <div className="flex flex-wrap gap-2">
            {list.map((t, i) => {
              const last = shown.length === 1 && shown[0] === t.id;
              return (
                <Chip
                  key={t.id}
                  type="checkbox"
                  name={groupName}
                  inputRef={i === 0 ? first : undefined}
                  checked={shown.includes(t.id)}
                  onChange={() => setPick(pickTeam(current, t.id, ids))}
                  label={t.name}
                  describedBy={last ? hintId : undefined}
                  dim={last}
                />
              );
            })}
          </div>
          {shown.length === 1 && (
            <p id={hintId} className="text-sm text-zinc-400">
              {R.lastTeam}
            </p>
          )}
        </fieldset>
        {notice && (
          <p role="status" className="text-amber-200">
            {notice}
          </p>
        )}
        <p className="text-indigo-200" aria-live="polite">
          {line}
        </p>
        {refusal && (
          <p role="alert" className="text-amber-200">
            {refusal}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={buttonClass} disabled={busy || !loaded}>
            {busy ? T.saving : T.save}
          </button>
          <button type="button" className={secondaryClass} onClick={close}>
            {T.cancel}
          </button>
        </div>
      </form>
    </div>
  );
}
