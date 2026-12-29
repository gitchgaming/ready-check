import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { buttonClass, secondaryClass } from "../App.js";
import { siteFeatures, type ChangeResult, type GuildSetup } from "../session.js";
import { getTeams, type TeamSummary } from "../roster/api.js";
import { text } from "../text.js";
import { createTeamCall, getGuild, renameTeamCall, type NameAnswer, type NameSubmit, type Settle, type TeamCall, type TeamDone, type Toast, type UndoWith } from "./api.js";
import { Step } from "./parts.js";

// The plan's piece 2: the guild's teams, A to Z with their headcount, and
// (for team.manage: officers and guild leaders) Add a team and Rename.
// Core holds the rules; a refusal about the name shows by the box itself.

const T = text.setup.teams;
const inputClass = "min-h-11 rounded-md border border-zinc-600 bg-zinc-900 px-3 text-base text-zinc-100";

/** The name's refusal, worded for teams, or undefined for anything the page's settle handles. */
function nameProblem(result: ChangeResult<unknown>): string | undefined {
  if (result.status === "nameTaken") return T.nameTaken;
  if (result.status === "invalid") return T.invalidName;
  if (result.status === "notFound") return T.gone;
  return undefined;
}

export function Teams({
  guildId,
  settle,
  onToast,
  undoWith,
}: {
  guildId: string;
  settle: Settle;
  onToast: (toast: Toast | undefined) => void;
  undoWith: UndoWith;
}) {
  const guild = useQuery({ queryKey: ["guild", guildId], queryFn: () => getGuild(guildId) });
  const teams = useQuery({ queryKey: ["guild", guildId, "teams"], queryFn: () => getTeams(guildId) });
  const setup: GuildSetup | undefined = guild.data?.status === "ok" ? guild.data.data : undefined;
  // Only those who may see the guild's teams (roster.view) get the step.
  if (!setup || teams.data?.status !== "ok") return null;
  const can = setup.can.manageTeams;
  const list = [...teams.data.data.teams].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));

  /** Sends a change: true when it went through; a name refusal comes back as words. */
  const send = async (call: TeamCall, done: TeamDone): NameAnswer => {
    onToast(undefined);
    const result = await call();
    const problem = nameProblem(result);
    if (problem) return problem;
    if (!(await settle(result))) return true;
    if (result.status === "ok") onToast(done(result.data));
    return true;
  };

  const create = (name: string) =>
    send(
      () => createTeamCall(guildId, name),
      (saved) => ({ message: T.created(saved.team.name) }),
    );

  const rename = (team: TeamSummary, name: string) =>
    send(
      () => renameTeamCall(team.id, name),
      (saved) => ({
        message: T.renamed(team.name, saved.team.name),
        undo: undoWith(() => renameTeamCall(team.id, team.name), T.renamedBack(team.name)),
      }),
    );

  return (
    <Step title={text.setup.stepTeams}>
      {list.length === 0 ? (
        <p className="text-zinc-300">{T.none}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-zinc-700">
          {list.map((team) => (
            <TeamRow key={team.id} team={team} can={can} onRename={(name) => rename(team, name)} />
          ))}
        </ul>
      )}
      {/* While several teams are switched off, a guild has one team: Rename only, once it has it. */}
      {can && (siteFeatures().multipleTeams || list.length === 0) && <AddTeam onCreate={create} />}
      {!can && <p className="text-sm text-zinc-400">{T.onlyOfficers}</p>}
    </Step>
  );
}

function TeamRow({ team, can, onRename }: { team: TeamSummary; can: boolean; onRename: NameSubmit }) {
  const [editing, setEditing] = useState(false);
  const headcount = team.counts.raiders + team.counts.trials;
  return (
    <li className="flex flex-col gap-2 py-3">
      {editing ? (
        <NameForm
          label={T.newNameFor(team.name)}
          initial={team.name}
          submitLabel={T.save}
          onSubmit={async (name) => {
            const answer = await onRename(name);
            if (answer === true) setEditing(false);
            return answer;
          }}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex grow flex-col">
            <span className="font-medium break-words">{team.name}</span>
            <span className="text-sm text-zinc-400">{T.headcount(headcount)}</span>
          </div>
          {can && (
            <button type="button" className={secondaryClass} aria-label={T.renameLabel(team.name)} onClick={() => setEditing(true)}>
              {T.rename}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

function AddTeam({ onCreate }: { onCreate: NameSubmit }) {
  const [round, setRound] = useState(0);
  return (
    <div className="flex flex-col gap-2">
      <h4 className="font-medium">{T.add}</h4>
      <NameForm
        // A new, empty form after each team is added.
        key={round}
        label={T.newName}
        hint={T.nameHint}
        initial=""
        submitLabel={T.create}
        onSubmit={async (name) => {
          const answer = await onCreate(name);
          if (answer === true) setRound((r) => r + 1);
          return answer;
        }}
      />
    </div>
  );
}

function NameForm({
  label,
  hint,
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  label: string;
  hint?: string;
  initial: string;
  submitLabel: string;
  onSubmit: NameSubmit;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const answer = await onSubmit(name);
      setProblem(answer === true ? undefined : answer);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form className="flex flex-col gap-2" onSubmit={submit}>
      <label className="flex flex-col gap-1 text-sm font-medium text-zinc-300">
        {label}
        {hint && <span className="font-normal text-zinc-400">{hint}</span>}
        <input
          type="text"
          required
          minLength={2}
          maxLength={50}
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={problem ? true : undefined}
          className={inputClass}
        />
      </label>
      {problem && (
        <p className="text-amber-200" role="alert">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <button type="submit" className={buttonClass} disabled={saving}>
          {saving ? T.saving : submitLabel}
        </button>
        {onCancel && (
          <button type="button" className={secondaryClass} onClick={onCancel}>
            {T.cancel}
          </button>
        )}
      </div>
    </form>
  );
}
