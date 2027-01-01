import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusIcon } from "../components/PageHeader.js";
import { buttonClass, dangerClass, dangerOutlineClass, secondaryClass } from "../App.js";
import { Chip } from "../components/Chip.js";
import { Combobox, type ComboOption } from "../components/Combobox.js";
import { siteFeatures } from "../session.js";
import { text } from "../text.js";
import {
  addPlace,
  checkPlaceUndo,
  getCandidates,
  getRemoval,
  removeMember,
  undoAddPlace,
  undoChangeType,
  undoTakeOff,
  type AddCandidate,
  type ChangeResult,
  type PlaceRefusal,
} from "./api.js";

// Feature 4: Add, Remove from the guild, and the line after a change with
// its Undo. Every choice offered is one core will take
// (the contract's top rule); a refusal is for races, worded from core's
// PLACE_REFUSALS code. The guild comes from the records, never from here.

const T = text.manage;
const fieldClass = "min-h-11 rounded-md border border-line-strong bg-zinc-900 px-3 py-2 text-zinc-100";
const panelClass = "flex flex-col gap-3 rounded-xl border border-line bg-zinc-950 p-3 sm:p-4";

/** The last change on this page, for its Undo line. */
export type LastChange =
  | { kind: "add" | "takeOff" | "type"; line: string; teamMemberId: string; version: number; at: string; /** The team they were taken off. */ team?: string; /** What is so now, rather than what was done, so it takes no time. */ now?: true }
  // Removing from the guild can't be undone.
  | { kind: "removeMember"; line: string; at: string };

const refusalText = (r: PlaceRefusal) => T.refusal(r.code, r.team, r.character);
const fullName = (c: { firstName: string; lastName: string }) => `${c.firstName} ${c.lastName}`;

function useMinutesSince(at: string): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, Math.floor((now - new Date(at).getTime()) / 60_000));
}

/** "Thrallgrim Stormborn taken off 3 minutes ago · Undo", or why it can't be undone. Rechecked whenever the guild's data refetches. */
export function UndoLine({ guildId, change, onDone }: { guildId: string; change: LastChange; onDone: () => void }) {
  const minutes = useMinutesSince(change.at);
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  // Undo only where a change is hard to put back (UX, 2026-12-30): Take off.
  // Add and Change type are put back from the same page; removing from the guild can't be undone.
  const noUndo = change.kind === "removeMember" || change.kind === "add" || change.kind === "type";
  const key = change.kind === "removeMember" ? null : change.teamMemberId;
  const check = useQuery({
    queryKey: ["guild", guildId, "undo", change.kind, key, "version" in change ? change.version : 0],
    queryFn: () =>
      change.kind === "removeMember"
        ? Promise.resolve(null)
        : checkPlaceUndo(change.teamMemberId, change.kind === "add" ? "add" : change.kind === "type" ? "type" : "restore", change.version),
    enabled: !noUndo && answer === null,
  });
  const undo = async () => {
    if (change.kind === "removeMember") return;
    setBusy(true);
    let result: ChangeResult;
    if (change.kind === "add") result = await undoAddPlace(guildId, change.teamMemberId, change.version);
    else if (change.kind === "type") result = await undoChangeType(guildId, change.teamMemberId, change.version);
    else result = await undoTakeOff(guildId, change.teamMemberId, change.version);
    setBusy(false);
    setAnswer(result.status === "ok" ? T.undone : result.status === "refused" ? refusalText(result.refusal) : T.unreachable);
    await queryClient.invalidateQueries({ queryKey: ["guild", guildId] });
    if (result.status === "ok") onDone();
  };
  const checked = check.data && check.data.status === "ok" ? check.data.data : null;
  let after: ReactNode = null;
  if (answer !== null) after = <span className="text-zinc-300">{answer}</span>;
  else if (checked?.ok)
    after = (
      <>
        <button type="button" className="inline-flex min-h-11 items-center text-indigo-300 underline disabled:opacity-50" disabled={busy} onClick={() => void undo()}>
          {busy ? T.undoing : T.undo}
        </button>
      </>
    );
  else if (checked && !checked.ok) after = <span className="text-amber-200">{refusalText(checked.refusal)}</span>;
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2">
      <span>{"now" in change ? `${change.line}.` : `${change.line} ${T.ago(minutes)}`}</span>
      {after}
    </div>
  );
}

function Refusal({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-amber-200">
      {children}
    </p>
  );
}

function candidateNote(c: AddCandidate): string | undefined {
  if (c.canAdd) return undefined;
  return c.characters.length === 1 && c.characters[0]!.mainOn ? T.onlyCharacterMain(c.characters[0]!.mainOn) : T.everyCharacterMain;
}

/** Add player: the page header's button; its form opens under the header (`AddForm`, in the element `panelId` names). */
export function AddButton({ open, panelId, onToggle }: { open: boolean; panelId: string; onToggle: () => void }) {
  return (
    <button type="button" className={`${buttonClass} gap-2`} aria-expanded={open} aria-controls={panelId} onClick={onToggle}>
      <PlusIcon />
      {T.add}
    </button>
  );
}

/** Add someone: a search by character name (or `fixed`, on their own page), Place, and Main when there's a choice. */
export function AddForm({ guildId, teamId, teamName, fixed, close, onChange }: { guildId: string; teamId: string; teamName: string; fixed?: string; close: () => void; onChange: (c: LastChange) => void }) {
  const candidates = useQuery({ queryKey: ["guild", guildId, "candidates", teamId], queryFn: () => getCandidates(teamId) });
  const [personId, setPersonId] = useState<string | null>(fixed ?? null);
  const [type, setType] = useState<"RAIDER" | "TRIAL">("RAIDER");
  const [mainId, setMainId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const headingId = useId();
  const placeName = useId();
  const mainName = useId();
  const queryClient = useQueryClient();
  const data = candidates.data;
  if (!data) return <p className="text-zinc-300">{T.loading}</p>;
  if (data.status !== "ok") return <Refusal>{T.unreachable}</Refusal>;
  const people = data.data.people;
  const person = people.find((p) => p.personId === personId && p.canAdd);
  const free = person ? person.characters.filter((c) => !c.mainOn) : [];
  const taken = person ? person.characters.filter((c) => c.mainOn) : [];
  // While alts are switched off, there's no main to choose: their oldest free character.
  const choose = siteFeatures().alts && free.length > 1;
  const main = (choose ? free.find((c) => c.id === mainId) : undefined) ?? free[0];
  const options: ComboOption[] = people.map((p) => ({
    id: p.personId,
    label: fullName(p.characters[0]!),
    keywords: [...p.characters.slice(1).map(fullName), p.member?.displayName ?? "", p.member?.username ?? ""].join(" "),
    ...(candidateNote(p) ? { note: candidateNote(p), disabled: true } : p.characters.length > 1 && siteFeatures().alts ? { note: T.alsoCharacters(p.characters.slice(1).map(fullName)) } : {}),
  }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!person || !main) return;
    setBusy(true);
    setRefusal(null);
    const result = await addPlace(guildId, teamId, { personId: person.personId, type, mainId: main.id });
    setBusy(false);
    if (result.status === "ok") {
      onChange({ kind: "add", line: T.added(fullName(main), teamName, T.place[type]), teamMemberId: result.change.id, version: result.change.version, at: result.change.at });
      close();
      return;
    }
    setRefusal(result.status === "refused" ? refusalText(result.refusal) : T.unreachable);
    await queryClient.invalidateQueries({ queryKey: ["guild", guildId, "candidates", teamId] });
  };
  return (
    <form className={panelClass} aria-labelledby={headingId} onSubmit={(e) => void submit(e)}>
      {/* On their own page, the button that opened it and the page say who and where. */}
      <h4 id={headingId} className={fixed ? "sr-only" : "font-semibold"}>
        {T.addHeading(teamName)}
      </h4>
      {people.length === 0 ? (
        <p className="text-zinc-300">{T.noCandidates}</p>
      ) : fixed ? (
        !person && <p className="text-zinc-300">{T.everyCharacterMain}</p>
      ) : (
        <Combobox
          label={T.personLabel}
          placeholder={person ? fullName(person.characters[0]!) : T.personPlaceholder}
          strongPlaceholder={!!person}
          options={options}
          onPick={(o) => {
            setPersonId(o.id);
            setMainId(null);
            setRefusal(null);
          }}
        />
      )}
      {person && (
        <>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm text-zinc-300">{T.placeLabel}</legend>
            <div className="flex flex-wrap gap-1.5">
              {(["RAIDER", "TRIAL"] as const).map((t) => (
                <Chip key={t} type="radio" name={placeName} checked={type === t} onChange={() => setType(t)} label={T.place[t]} />
              ))}
            </div>
          </fieldset>
          {!choose && main && <p className="text-zinc-200">{T.mainIs(fullName(main))}</p>}
          {choose && (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm text-zinc-300">{T.mainLabel}</legend>
              <div className="flex flex-wrap gap-1.5">
                {free.map((c) => (
                  <Chip key={c.id} type="radio" name={mainName} checked={main?.id === c.id} onChange={() => setMainId(c.id)} label={fullName(c)} />
                ))}
              </div>
            </fieldset>
          )}
          {taken.map((c) => (
            <p key={c.id} className="text-sm text-muted">
              {T.mainElsewhere(fullName(c), c.mainOn!)}
            </p>
          ))}
        </>
      )}
      {refusal && <Refusal>{refusal}</Refusal>}
      <div className="flex flex-wrap gap-2">
        {person && main && (
          <button type="submit" className={buttonClass} disabled={busy}>
            {busy ? T.saving : T.addButton(fullName(main))}
          </button>
        )}
        <button type="button" className={secondaryClass} onClick={close}>
          {T.cancel}
        </button>
      </div>
    </form>
  );
}

/**
 * Slice 3: offered only when core would allow it (the preview says so).
 * Lists what it ends, takes an optional reason, and Remove sends back the
 * list's version and fingerprint: if it changed, nothing happens and the
 * new list shows with Remove again.
 */
export function RemoveFromGuild({ guildId, guildName, personId, name, onChange }: { guildId: string; guildName: string; personId: string; name: string; onChange: (c: LastChange) => void }) {
  const preview = useQuery({ queryKey: ["guild", guildId, "removal", personId], queryFn: () => getRemoval(guildId, personId) });
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const panelId = useId();
  const reasonId = useId();
  const seeId = useId();
  const endsId = useId();
  const data = preview.data?.status === "ok" ? preview.data.data : null;
  // Not offered where core would refuse (the contract's top rule), nor while loading.
  if (!data || !data.ok) return null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setRefusal(null);
    const result = await removeMember(guildId, personId, { version: data.version, fingerprint: data.fingerprint, ...(reason.trim() ? { reason: reason.trim() } : {}) });
    setBusy(false);
    if (result.status === "ok") {
      onChange({ kind: "removeMember", line: data.pending ? T.removed(name, guildName) : T.removedArchived(name, guildName), at: new Date().toISOString() });
      return;
    }
    setRefusal(result.status === "refused" ? refusalText(result.refusal) : T.unreachable);
    await preview.refetch();
  };
  return (
    <div className="mt-2 flex flex-col gap-2">
      <div>
        {/* The spec's outlined red opener; the confirm inside is the solid danger button. */}
        <button type="button" className={dangerOutlineClass} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
          {T.removeFromGuild}
        </button>
      </div>
      <div id={panelId}>
        {open && (
          <form className={panelClass} onSubmit={(e) => void submit(e)} aria-label={T.removeButton(name)}>
            <p id={endsId} className="text-zinc-200">
              {T.removalEnds(data.teams)} {data.pending ? `${T.removalPending} ${T.removalNoUndo}` : T.removalArchive}
            </p>
            <div className="flex flex-col gap-1">
              <label htmlFor={reasonId} className="text-sm text-zinc-300">
                {T.reasonLabel}
              </label>
              <textarea id={reasonId} className={fieldClass} rows={2} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} aria-describedby={seeId} />
              <p id={seeId} className="text-sm text-muted">
                {T.theyllSeeIt}
              </p>
            </div>
            {refusal && <Refusal>{refusal}</Refusal>}
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={dangerClass} disabled={busy} aria-describedby={endsId}>
                {busy ? T.saving : T.removeButton(name)}
              </button>
              <button type="button" className={secondaryClass} onClick={() => setOpen(false)}>
                {T.cancel}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
