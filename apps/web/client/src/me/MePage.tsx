import { AttendanceCard } from "../components/AttendanceCard.js";
import { useEffect, useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { buttonClass, Gate, ghostClass, secondaryClass, type GateControl } from "../App.js";
import { Chip } from "../components/Chip.js";
import { ROLE_STYLE, RoleBadge, type SpecRole } from "../components/RoleBadge.js";
import type { ChangeResult } from "../session.js";
import { editCall, getMe, type Saving, type SpecSave, type MyCharacter, type MyTeam, type Spec } from "./api.js";
import { text } from "../text.js";
import { MyNightRow, toggleMine } from "../schedule/MyNights.js";
import { ToastLine, useToast } from "../schedule/parts.js";
import { shortDate, type PageNight } from "../schedule/api.js";

// My character: the person's own characters with Main spec and Off-spec,
// Change specs (chips that save at once, with Undo) and Rename; then their
// coming nights on each team with a toggle, and the past four weeks'
// call-outs. Only their own data, from GET /api/me.

const M = text.me;
const N = text.night;

function refusalWords(sent: ChangeResult<unknown>): string {
  if (sent.status === "invalid") return sent.field === "first" || sent.field === "last" ? M.refusal.bad_name(sent.field) : M.refusal.bad_specs;
  if (sent.status === "nameTaken") return M.refusal.name_taken;
  if (sent.status === "notFound") return M.refusal.not_found;
  return M.refusal.failed;
}

export function MePage() {
  return <Gate wide open={(_person, control) => <Me control={control} />} />;
}

function Me({ control }: { control: GateControl }) {
  const queries = useQueryClient();
  const me = useQuery({ queryKey: ["me"], queryFn: getMe });
  const [toast, setToast] = useToast();
  useEffect(() => {
    if (me.data?.status === "signedOut") control.signedOut();
    if (me.data?.status === "closed") control.reload();
    // Only when the answer changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.data]);
  const refetch = () => queries.invalidateQueries({ queryKey: ["me"] });
  const header = (
    <header className="flex flex-col gap-1">
      <p className="text-sm font-medium text-indigo-300">{M.eyebrow}</p>
      <h2 className="text-2xl font-semibold">{M.title}</h2>
      <p className="text-muted">{M.intro}</p>
    </header>
  );
  if (!me.data || me.data.status !== "ok")
    return (
      <>
        {header}
        <p className="text-sm text-muted" role="status">
          {me.data && me.data.status === "unreachable" ? text.unreachable : text.loading}
        </p>
      </>
    );
  const data = me.data.data;
  const onToggle = async (night: PageNight) => {
    const done = await toggleMine(night);
    await refetch();
    if (!done) return setToast({ words: M.refusal.failed, tone: "problem" });
    setToast({
      words: done.words,
      tone: "done",
      undo: () => {
        setToast(undefined);
        void done.undo().then(refetch);
      },
    });
  };
  // Officers only: the server sends a team's card only to them.
  const several = data.teams.length > 1;
  const cards = data.teams.flatMap((t) => (t.attendance ? [{ teamId: t.teamId, data: t.attendance, zone: t.timezone, heading: several ? text.attendance.headingFor(t.teamName) : undefined }] : []));
  return (
    <>
      {header}
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-col gap-4 lg:flex-[7_1_0%]">
          {data.characters.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line-strong p-5 text-center text-muted">{M.noCharacter}</p>
          ) : (
            data.characters.map((c) => <CharacterCard key={c.id} character={c} specs={data.specs[c.class] ?? []} onSaved={refetch} setToast={setToast} />)
          )}
          {cards.map((c) => (
            <AttendanceCard key={c.teamId} data={c.data} zone={c.zone} heading={c.heading} />
          ))}
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:flex-[5_1_0%]">
          {data.teams.length === 0 ? (
            <section className="rounded-xl border border-line bg-surface p-4">
              <h3 className="text-[15px] font-semibold">{M.nights}</h3>
              <p className="mt-2 text-sm text-muted">{M.notPlaced}</p>
            </section>
          ) : (
            data.teams.map((t) => <TeamNights key={t.teamId} team={t} several={data.teams.length > 1} onToggle={(n) => void onToggle(n)} />)
          )}
        </div>
      </div>
      <ToastLine toast={toast} onClose={() => setToast(undefined)} />
    </>
  );
}

function SpecRow({ label, spec }: { label: string; spec: Spec | null }) {
  return (
    <div className="flex items-center gap-3 border-t border-line py-3">
      <span className="w-24 shrink-0 text-sm text-muted">{label}</span>
      {spec ? (
        <span className="flex items-center gap-2">
          <RoleBadge role={spec.role} off={null} />
          <span className={label === M.offSpec ? "text-zinc-400" : ROLE_STYLE[spec.role].words}>{M.roleSpec(N.role[spec.role], spec.spec)}</span>
        </span>
      ) : (
        <span className="text-muted">{M.none}</span>
      )}
    </div>
  );
}

function CharacterCard({
  character: c,
  specs,
  onSaved,
  setToast,
}: {
  character: MyCharacter;
  specs: Spec[];
  onSaved: Saving;
  setToast: (t: { words: string; tone: "done" | "problem"; undo?: () => void } | undefined) => void;
}) {
  const [mode, setMode] = useState<"view" | "specs" | "rename">("view");
  const name = `${c.firstName} ${c.lastName}`;
  const cls = N.classes[c.class] ?? c.class;
  const save = async (edit: { main?: string; off?: string | null }, words: string, back: { main?: string; off?: string | null }) => {
    const sent = await editCall(c.id, edit);
    await onSaved();
    if (sent.status !== "ok") return setToast({ words: refusalWords(sent), tone: "problem" });
    setToast({
      words,
      tone: "done",
      undo: () => {
        setToast(undefined);
        void editCall(c.id, back).then(onSaved);
      },
    });
  };
  return (
    <section className="flex flex-col rounded-xl border border-line bg-surface p-4" aria-labelledby={`char-${c.id}`}>
      <div className="flex items-center gap-3 pb-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-lg font-semibold text-indigo-200" aria-hidden="true">
          {[...c.firstName][0]}
        </span>
        <div className="flex min-w-0 flex-col">
          <h3 id={`char-${c.id}`} className="text-lg font-semibold">
            {name}
          </h3>
          <p className="text-sm text-muted">{[cls, c.main?.spec].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
      {mode === "specs" ? (
        <SpecEditor character={c} specs={specs} onSave={save} onDone={() => setMode("view")} />
      ) : (
        <>
          <SpecRow label={M.mainSpec} spec={c.main} />
          <SpecRow label={M.offSpec} spec={c.off} />
        </>
      )}
      {mode === "rename" && <Rename character={c} onCancel={() => setMode("view")} onSaved={onSaved} setToast={setToast} done={() => setMode("view")} />}
      {mode === "view" && (
        <div className="flex flex-wrap gap-2 border-t border-line pt-3">
          <button type="button" className={secondaryClass} onClick={() => setMode("specs")}>
            {M.changeSpecs}
          </button>
          <button type="button" className={secondaryClass} onClick={() => setMode("rename")}>
            {M.rename}
          </button>
        </div>
      )}
    </section>
  );
}

function SpecEditor({
  character: c,
  specs,
  onSave,
  onDone,
}: {
  character: MyCharacter;
  specs: Spec[];
  onSave: SpecSave;
  onDone: () => void;
}) {
  const id = useId();
  const main = c.main?.spec ?? null;
  const off = c.off?.spec ?? null;
  const offChoices = specs.filter((s) => s.spec !== main);
  return (
    <div className="flex flex-col gap-4 border-t border-line pt-3">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-medium">{M.mainSpec}</legend>
        <div className="flex flex-wrap gap-2">
          {specs.map((s) => (
            <Chip
              key={s.spec}
              type="radio"
              name={`${id}-main`}
              checked={main === s.spec}
              label={M.specChip(s.spec, N.role[s.role])}
              // Picking the off-spec as the main clears the off-spec, as core keeps them apart.
              onChange={() => void onSave(off === s.spec ? { main: s.spec, off: null } : { main: s.spec }, M.mainSaved(s.spec), off === s.spec ? { main: main ?? undefined, off } : { main: main ?? undefined })}
            />
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-medium">{M.offSpec}</legend>
        <div className="flex flex-wrap gap-2">
          <Chip type="radio" name={`${id}-off`} checked={off === null} label={M.none} onChange={() => void onSave({ off: null }, M.offSaved(null), { off })} />
          {offChoices.map((s) => (
            <Chip key={s.spec} type="radio" name={`${id}-off`} checked={off === s.spec} label={M.specChip(s.spec, N.role[s.role])} onChange={() => void onSave({ off: s.spec }, M.offSaved(s.spec), { off })} />
          ))}
        </div>
      </fieldset>
      <p className="text-sm text-muted">{M.specHint}</p>
      <div>
        <button type="button" className={secondaryClass} onClick={onDone}>
          {M.done}
        </button>
      </div>
    </div>
  );
}

function Rename({
  character: c,
  onCancel,
  onSaved,
  setToast,
  done,
}: {
  character: MyCharacter;
  onCancel: () => void;
  onSaved: Saving;
  setToast: (t: { words: string; tone: "done" | "problem"; undo?: () => void } | undefined) => void;
  done: () => void;
}) {
  const id = useId();
  const [first, setFirst] = useState(c.firstName);
  const [last, setLast] = useState(c.lastName);
  const [problem, setProblem] = useState<string>();
  const field = "min-h-11 w-full rounded-md border border-line-strong bg-zinc-900 px-3 text-base text-zinc-100";
  const submit = async () => {
    const sent = await editCall(c.id, { firstName: first, lastName: last });
    if (sent.status !== "ok") return setProblem(refusalWords(sent));
    await onSaved();
    setToast({ words: M.renamed(`${first.trim()} ${last.trim()}`), tone: "done" });
    done();
  };
  return (
    <form
      className="flex flex-col gap-3 border-t border-line pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="flex flex-col gap-3 sm:flex-row">
        <label className="flex grow flex-col gap-1 font-medium">
          {M.firstName}
          <input className={field} value={first} onChange={(e) => setFirst(e.target.value)} aria-describedby={`${id}-hint`} autoComplete="off" />
        </label>
        <label className="flex grow flex-col gap-1 font-medium">
          {M.lastName}
          <input className={field} value={last} onChange={(e) => setLast(e.target.value)} aria-describedby={`${id}-hint`} autoComplete="off" />
        </label>
      </div>
      <p id={`${id}-hint`} className={`text-[13px] ${problem ? "text-amber-200" : "text-muted"}`} role={problem ? "alert" : undefined}>
        {problem ?? M.nameHint}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={buttonClass}>
          {M.save}
        </button>
        <button type="button" className={ghostClass} onClick={onCancel}>
          {M.cancel}
        </button>
      </div>
    </form>
  );
}

function TeamNights({ team, several, onToggle }: { team: MyTeam; several: boolean; onToggle: (n: PageNight) => void }) {
  return (
    <section className="flex flex-col rounded-xl border border-line bg-surface p-4" aria-labelledby={`nights-${team.teamId}`}>
      <h3 id={`nights-${team.teamId}`} className="border-b border-line pb-3 text-[15px] font-semibold">
        {several ? M.nightsFor(team.teamName) : M.nights}
      </h3>
      {team.nights.length === 0 ? (
        <p className="py-3 text-sm text-muted">{M.noNights}</p>
      ) : (
        <ul>
          {team.nights.map((n) => (
            <MyNightRow key={n.id} night={n} zone={team.timezone} onToggle={onToggle} />
          ))}
        </ul>
      )}
      <h4 className="mt-3 border-t border-line pt-3 text-sm font-semibold text-muted">{M.past}</h4>
      {team.pastCallOuts.length === 0 ? (
        <p className="pt-2 text-sm text-muted">{M.pastNone}</p>
      ) : (
        <ul className="flex flex-col gap-1 pt-2 text-sm text-muted">
          {team.pastCallOuts.map((p) => (
            <li key={p.id}>{M.pastLine(shortDate(p.startsAt, team.timezone))}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
