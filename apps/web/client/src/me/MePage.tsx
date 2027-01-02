import { classText } from "../components/classColors.js";
import { PageHeader } from "../components/PageHeader.js";
import { RankPill, rankOf, type Rank } from "../components/RankBadge.js";
import { AttendanceCard } from "../components/AttendanceCard.js";
import { useEffect, useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { buttonClass, Gate, ghostClass, secondaryClass, type GateControl } from "../App.js";
import { Chip } from "../components/Chip.js";
import { OsBadge, ROLE_STYLE, RoleBadge, type SpecRole } from "../components/RoleBadge.js";
import { siteFeatures, type ChangeResult } from "../session.js";
import { editCall, getMe, type Saving, type SpecSave, type MyCharacter, type MyTeam, type Spec } from "./api.js";
import { text } from "../text.js";
import { MyNightRow, toggleMine } from "../schedule/MyNights.js";
import { ToastLine, useToast, type Toast } from "../schedule/parts.js";
import { InlineProblem, SavedFlash } from "../components/Saved.js";
import { shortDate, type PageNight } from "../schedule/api.js";

// My character: the person's own characters with Main spec and Off-spec,
// Change specs (chips that save at once, "Saved ✓" by the name) and Rename; then their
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
  return <Gate narrow open={(_person, control) => <Me control={control} />} />;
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
  const header = <PageHeader eyebrow={M.eyebrow} title={M.title} />;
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
  const onToggle = async (night: PageNight, zone: string) => {
    const done = await toggleMine(night, zone);
    await refetch();
    if (!done) return setToast({ words: M.refusal.failed, tone: "problem", quiet: "nights" });
    // The button is the confirmation: no Undo, "Saved ✓" by the heading (UX, 2026-12-30).
    setToast({ words: done.words, tone: "done", quiet: "nights" });
  };
  // With the Alts switch off, only their main shows (or their first character before they're on a team), as off over data hides it again.
  const mains = data.characters.filter((c) => c.isMain);
  const shown = siteFeatures().alts ? data.characters : mains.length ? mains : data.characters.slice(0, 1);
  // Officers only: the server sends a team's card only to them.
  const several = data.teams.length > 1;
  // On no team in any of their guilds: a Freelancer's nights are ones to sign up for.
  const free = data.teams.length !== 0 && data.teams.every((t) => t.type === "FREE_LANCER");
  const cards = data.teams.flatMap((t) => (t.attendance ? [{ teamId: t.teamId, data: t.attendance, zone: t.timezone, heading: several ? text.attendance.headingFor(t.teamName) : undefined }] : []));
  return (
    <>
      {header}
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-col gap-4 lg:flex-[4_1_0%]">
          {shown.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line-strong p-5 text-center text-muted">{M.noCharacter}</p>
          ) : (
            shown.map((c) => (
              <CharacterCard
                key={c.id}
                character={c}
                specs={data.specs[c.class] ?? []}
                place={c.onRoster && c.isMain && data.teams[0] ? M.onTeam(data.teams.map((t) => t.teamName).join(" · ")) : c.id === shown[0]?.id && data.teams.length === 0 ? M.noTeam : null}
                rank={(free ? c.id === shown[0]?.id : c.onRoster && c.isMain) && data.teams[0] ? rankOf(data.teams[0].type, data.teams[0].lead) : null}
                onSaved={refetch}
                setToast={setToast}
                saved={toast?.quiet === c.id ? toast : undefined}
              />
            ))
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:flex-[5_1_0%]">
          {data.teams.length === 0 ? (
            <section className="rounded-xl border border-line bg-surface p-4">
              <h3 className="text-[15px] font-semibold">{M.nights}</h3>
              <p className="mt-2 text-sm text-muted">{M.notPlaced}</p>
            </section>
          ) : (
            data.teams.map((t) => <TeamNights key={t.teamId} team={t} several={data.teams.length > 1} onToggle={(n) => void onToggle(n, t.timezone)} saved={toast?.quiet === "nights" ? toast : undefined} />)
          )}
        </div>
      </div>
      {cards.map((c) => (
        <AttendanceCard key={c.teamId} data={c.data} zone={c.zone} heading={c.heading} />
      ))}
      <ToastLine toast={toast} onClose={() => setToast(undefined)} />
    </>
  );
}

function SpecRow({ label, spec }: { label: string; spec: Spec | null }) {
  return (
    <div className="flex items-center gap-2.5">
      {spec ? <OsBadge role={spec.role} small /> : <span className="size-[30px] shrink-0 rounded-lg border border-line" aria-hidden="true" />}
      <span className="flex flex-col">
        <span className="text-xs text-muted">{label}</span>
        <span className="text-sm text-zinc-200">{spec ? M.roleSpec(N.role[spec.role], spec.spec) : M.none}</span>
      </span>
    </div>
  );
}

function CharacterCard({
  character: c,
  specs,
  place,
  rank,
  onSaved,
  setToast,
  saved,
}: {
  character: MyCharacter;
  specs: Spec[];
  place: string | null;
  /** Their rank on that team: the full pill by the name (owner, 2026-12-30). */
  rank: Rank | null;
  onSaved: Saving;
  setToast: (t: Toast | undefined) => void;
  saved: Toast | undefined;
}) {
  const [mode, setMode] = useState<"view" | "specs" | "rename">("view");
  const name = `${c.firstName} ${c.lastName}`;
  const cls = N.classes[c.class] ?? c.class;
  // The chips are the confirmation: no Undo, "Saved ✓" beside the specs (UX, 2026-12-30).
  const save = async (edit: { main?: string; off?: string | null }, words: string) => {
    const sent = await editCall(c.id, edit);
    await onSaved();
    if (sent.status !== "ok") return setToast({ words: refusalWords(sent), tone: "problem", quiet: c.id });
    setToast({ words, tone: "done", quiet: c.id });
  };
  return (
    <section className="flex flex-col gap-3 rounded-[14px] border border-line bg-surface p-4" aria-labelledby={`char-${c.id}`}>
      <div className="flex items-start gap-3">
        <span className={`flex size-11 shrink-0 items-center justify-center rounded-[10px] border-[1.5px] border-current bg-ground text-lg font-bold ${classText(c.class)}`} aria-hidden="true">
          {[...c.firstName][0]}
        </span>
        <div className="flex min-w-0 flex-col">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h3 id={`char-${c.id}`} className={`text-[17px] font-semibold ${classText(c.class)}`}>
              {name}
            </h3>
            {rank && <RankPill rank={rank} />}
          </span>
          <p className="text-[13px] text-muted">{[cls, c.main?.spec, place].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
      {/* MS and OS stay in view while editing; the chips open in an inset box below, as the spec draws it. */}
      <div className="relative flex flex-col gap-2">
        {/* In the corner, out of the flow: by the name its empty space took a line of its own on a phone. */}
        <span className="absolute top-0 right-0">
          <SavedFlash when={saved?.tone === "done" ? saved : undefined} />
        </span>
        <SpecRow label={M.mainSpec} spec={c.main} />
        <SpecRow label={M.offSpec} spec={c.off} />
      </div>
      {mode === "specs" && <SpecEditor character={c} specs={specs} onSave={save} onDone={() => setMode("view")} />}
      <InlineProblem words={saved?.tone === "problem" ? saved.words : undefined} />
      {mode === "rename" && <Rename character={c} onCancel={() => setMode("view")} onSaved={onSaved} setToast={setToast} done={() => setMode("view")} />}
      {mode === "view" && (
        <div className="flex flex-wrap gap-2 pt-1">
          <button type="button" className={`${secondaryClass} px-3 text-sm`} onClick={() => setMode("specs")}>
            {M.changeSpecs}
          </button>
          <button type="button" className={`${secondaryClass} px-3 text-sm`} onClick={() => setMode("rename")}>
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
    <div className="flex flex-col gap-4 rounded-[10px] border border-line bg-ground p-3">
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

function TeamNights({ team, several, onToggle, saved }: { team: MyTeam; several: boolean; onToggle: (n: PageNight) => void; saved: Toast | undefined }) {
  return (
    <section className="flex flex-col rounded-xl border border-line bg-surface p-4" aria-labelledby={`nights-${team.teamId}`}>
      <div className="flex items-baseline justify-between gap-3 border-b border-line pb-3">
        <h3 id={`nights-${team.teamId}`} className="text-[15px] font-semibold">
          {several ? M.nightsFor(team.teamName) : M.nights}
        </h3>
        <SavedFlash when={saved?.tone === "done" ? saved : undefined} />
      </div>
      {team.nights.length === 0 ? (
        <p className="py-3 text-sm text-muted">{M.noNights}</p>
      ) : (
        <ul>
          {team.nights.map((n) => (
            <MyNightRow key={n.id} night={n} zone={team.timezone} onToggle={onToggle} />
          ))}
        </ul>
      )}
      <InlineProblem words={saved?.tone === "problem" ? saved.words : undefined} />
    </section>
  );
}
