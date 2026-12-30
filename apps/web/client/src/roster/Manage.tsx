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
  changePlaceType,
  checkFreelancerUndo,
  checkPlaceUndo,
  getCandidates,
  getFreelancerCandidates,
  getRemoval,
  makeFreelancer,
  removeFreelancer,
  removeMember,
  takeOff,
  undoAddPlace,
  undoChangeType,
  undoRemoveFreelancer,
  undoTakeOff,
  type AddCandidate,
  type ChangeResult,
  type PlaceRefusal,
  type RosterPlace,
} from "./api.js";

// Feature 4, slice 1: Add, Take off, Make a Freelancer, Remove as
// Freelancer, and the Undo line. Every choice offered is one core will take
// (the contract's top rule); a refusal is for races, worded from core's
// PLACE_REFUSALS code. The guild comes from the records, never from here.

const T = text.manage;
const fieldClass = "min-h-11 rounded-md border border-line-strong bg-zinc-900 px-3 py-2 text-zinc-100";
const panelClass = "flex flex-col gap-3 rounded-xl border border-line bg-zinc-950 p-3 sm:p-4";

/** The last change on this page, for its Undo line. */
export type LastChange =
  | { kind: "add" | "takeOff" | "type"; line: string; teamMemberId: string; version: number; at: string }
  | { kind: "removeFreelancer"; line: string; guildFreelancerId: string; version: number; at: string }
  // No Undo: making a Freelancer has its own Remove, and removing from the guild can't be undone.
  | { kind: "makeFreelancer"; line: string; at: string }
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
  // Undo only where a change is hard to put back (UX, 2026-12-30): Take off and Remove as Freelancer.
  // Add and Change type are put back from the same row; making a Freelancer has its own Remove; removing from the guild can't be undone.
  const noUndo = change.kind === "makeFreelancer" || change.kind === "removeMember" || change.kind === "add" || change.kind === "type";
  const key = change.kind === "makeFreelancer" || change.kind === "removeMember" ? null : change.kind === "removeFreelancer" ? change.guildFreelancerId : change.teamMemberId;
  const check = useQuery({
    queryKey: ["guild", guildId, "undo", change.kind, key, "version" in change ? change.version : 0],
    queryFn: () =>
      change.kind === "removeFreelancer"
        ? checkFreelancerUndo(change.guildFreelancerId, change.version)
        : change.kind === "makeFreelancer" || change.kind === "removeMember"
          ? Promise.resolve(null)
          : checkPlaceUndo(change.teamMemberId, change.kind === "add" ? "add" : change.kind === "type" ? "type" : "restore", change.version),
    enabled: !noUndo && answer === null,
  });
  const undo = async () => {
    if (change.kind === "makeFreelancer" || change.kind === "removeMember") return;
    setBusy(true);
    let result: ChangeResult;
    if (change.kind === "removeFreelancer") result = await undoRemoveFreelancer(guildId, change.guildFreelancerId, change.version);
    else if (change.kind === "add") result = await undoAddPlace(guildId, change.teamMemberId, change.version);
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
      <span>{`${change.line} ${T.ago(minutes)}`}</span>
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

/** Add someone: a search by character name, Place, Main (when there's a choice), and Keep freelancing for a guild Freelancer. */
/** Add player: the page header's button; its form opens under the header (`AddForm`, in the element `panelId` names). */
export function AddButton({ open, panelId, onToggle }: { open: boolean; panelId: string; onToggle: () => void }) {
  return (
    <button type="button" className={`${buttonClass} gap-2`} aria-expanded={open} aria-controls={panelId} onClick={onToggle}>
      <PlusIcon />
      {T.add}
    </button>
  );
}

export function AddForm({ guildId, teamId, teamName, close, onChange }: { guildId: string; teamId: string; teamName: string; close: () => void; onChange: (c: LastChange) => void }) {
  const candidates = useQuery({ queryKey: ["guild", guildId, "candidates", teamId], queryFn: () => getCandidates(teamId) });
  const [personId, setPersonId] = useState<string | null>(null);
  const [type, setType] = useState<"RAIDER" | "TRIAL">("RAIDER");
  const [mainId, setMainId] = useState<string | null>(null);
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const headingId = useId();
  const placeName = useId();
  const mainName = useId();
  const keepId = useId();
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
    const result = await addPlace(guildId, teamId, { personId: person.personId, type, mainId: main.id, ...(person.freelancer ? { alsoFreelances: keep } : {}) });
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
      <h4 id={headingId} className="font-semibold">
        {T.addHeading(teamName)}
      </h4>
      {people.length === 0 ? (
        <p className="text-zinc-300">{T.noCandidates}</p>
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
          {person.freelancer && siteFeatures().freelancers && (
            <div className="flex flex-col gap-1">
              <label className="flex min-h-11 cursor-pointer items-center gap-3">
                <input type="checkbox" role="switch" className="m-0 size-5 accent-indigo-400" checked={keep} onChange={() => setKeep(!keep)} aria-describedby={keepId} />
                {T.keepFreelancing}
              </label>
              <p id={keepId} className="text-sm text-muted">
                {T.keepFreelancingLine}
              </p>
            </div>
          )}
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

/** One roster row's Manage: Take off for a place, Remove as Freelancer for a row in the Freelancers fold. */
export function ManageRow({ guildId, guildName, place, name, onChange }: { guildId: string; guildName: string; place: RosterPlace; name: string; onChange: (c: LastChange) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const panelId = useId();
  const reasonId = useId();
  const seeId = useId();
  const lineId = useId();
  const queryClient = useQueryClient();
  const asFreelancer = place.freelancer && place.guildFreelancerId !== null;
  if (!asFreelancer && place.teamMemberId === null) return null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setRefusal(null);
    const result = asFreelancer
      ? await removeFreelancer(guildId, place.guildFreelancerId!, place.version, reason.trim())
      : await takeOff(guildId, place.teamMemberId!, place.version, reason.trim());
    setBusy(false);
    if (result.status === "ok") {
      onChange(
        asFreelancer
          ? { kind: "removeFreelancer", line: T.removedFreelancer(name), guildFreelancerId: result.change.id, version: result.change.version, at: result.change.at }
          : { kind: "takeOff", line: T.takenOff(name), teamMemberId: result.change.id, version: result.change.version, at: result.change.at },
      );
      setOpen(false);
      setReason("");
      return;
    }
    setRefusal(result.status === "refused" ? refusalText(result.refusal) : T.unreachable);
    await queryClient.invalidateQueries({ queryKey: ["guild", guildId] });
  };
  return (
    <div className="flex flex-col gap-2">
      <div>
        <button type="button" className={secondaryClass} aria-expanded={open} aria-controls={panelId} aria-label={T.manageFor(name)} onClick={() => setOpen(!open)}>
          {T.manage}
        </button>
      </div>
      <div id={panelId}>
        {open && (
          <form className={panelClass} onSubmit={(e) => void submit(e)} aria-label={T.manageFor(name)}>
            {asFreelancer && (
              <p id={lineId} className="text-zinc-200">
                {T.removeFreelancerLine(guildName)}
              </p>
            )}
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
              <button type="submit" className={dangerClass} disabled={busy} aria-describedby={asFreelancer ? lineId : undefined}>
                {busy ? T.saving : asFreelancer ? T.removeFreelancer : T.takeOffButton(name)}
              </button>
              <button type="button" className={secondaryClass} onClick={() => setOpen(false)}>
                {T.cancel}
              </button>
            </div>
          </form>
        )}
        {open && !asFreelancer && place.teamMemberId && (place.type === "RAIDER" || place.type === "TRIAL") && (
          <ChangeType guildId={guildId} place={place} name={name} onChange={(c) => (onChange(c), setOpen(false))} />
        )}
        {open && <RemoveFromGuild guildId={guildId} guildName={guildName} personId={place.personId} name={name} onChange={(c) => (onChange(c), setOpen(false))} />}
      </div>
    </div>
  );
}

/** Slice 2: one button for the type they aren't now; Undo follows on the page's line. */
function ChangeType({ guildId, place, name, onChange }: { guildId: string; place: RosterPlace; name: string; onChange: (c: LastChange) => void }) {
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const lineId = useId();
  const queryClient = useQueryClient();
  const to = place.type === "RAIDER" ? "TRIAL" : "RAIDER";
  const change = async () => {
    setBusy(true);
    setRefusal(null);
    const result = await changePlaceType(guildId, place.teamMemberId!, place.version, to);
    setBusy(false);
    if (result.status === "ok") {
      onChange({ kind: "type", line: T.changedType(name, T.place[to]), teamMemberId: result.change.id, version: result.change.version, at: result.change.at });
      return;
    }
    setRefusal(result.status === "refused" ? refusalText(result.refusal) : T.unreachable);
    await queryClient.invalidateQueries({ queryKey: ["guild", guildId] });
  };
  return (
    <div className={`${panelClass} mt-2`}>
      <p id={lineId} className="text-sm text-muted">
        {T.typeLine(T.place[to])}
      </p>
      {refusal && <Refusal>{refusal}</Refusal>}
      <div>
        <button type="button" className={secondaryClass} disabled={busy} aria-describedby={lineId} onClick={() => void change()}>
          {busy ? T.saving : T.makeType(name, T.place[to])}
        </button>
      </div>
    </div>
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
      onChange({ kind: "removeMember", line: T.removed(name, guildName), at: new Date().toISOString() });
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
              {T.removalEnds(data.teams, data.freelancer)} {data.pending ? T.removalPending : ""} {T.removalNoUndo}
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

/** Make a Freelancer, on the Freelancers fold: the guild's approved members who aren't one. */
export function MakeFreelancerPanel({ guildId, onChange }: { guildId: string; onChange: (c: LastChange) => void }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div className="flex flex-col gap-2">
      <div>
        <button type="button" className={secondaryClass} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
          {T.makeFreelancer}
        </button>
      </div>
      <div id={panelId}>{open && <MakeFreelancerForm guildId={guildId} close={() => setOpen(false)} onChange={onChange} />}</div>
    </div>
  );
}

function MakeFreelancerForm({ guildId, close, onChange }: { guildId: string; close: () => void; onChange: (c: LastChange) => void }) {
  const candidates = useQuery({ queryKey: ["guild", guildId, "freelancerCandidates"], queryFn: () => getFreelancerCandidates(guildId) });
  const [personId, setPersonId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const data = candidates.data;
  if (!data) return <p className="text-zinc-300">{T.loading}</p>;
  if (data.status !== "ok") return <Refusal>{T.unreachable}</Refusal>;
  const people = data.data.people;
  const person = people.find((p) => p.personId === personId);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!person) return;
    setBusy(true);
    const result = await makeFreelancer(guildId, person.personId);
    setBusy(false);
    if (result.status === "ok") {
      onChange({ kind: "makeFreelancer", line: T.madeFreelancer(fullName(person.characters[0]!)), at: result.change.at });
      close();
      return;
    }
    setRefusal(result.status === "refused" ? refusalText(result.refusal) : T.unreachable);
  };
  return (
    <form className={panelClass} onSubmit={(e) => void submit(e)} aria-label={T.makeFreelancer}>
      {people.length === 0 ? (
        <p className="text-zinc-300">{T.noFreelancerCandidates}</p>
      ) : (
        <Combobox
          label={T.personLabel}
          placeholder={person ? fullName(person.characters[0]!) : T.personPlaceholder}
          strongPlaceholder={!!person}
          options={people.map((p) => ({ id: p.personId, label: fullName(p.characters[0]!), keywords: [...p.characters.slice(1).map(fullName), p.member?.displayName ?? "", p.member?.username ?? ""].join(" ") }))}
          onPick={(o) => setPersonId(o.id)}
        />
      )}
      {refusal && <Refusal>{refusal}</Refusal>}
      <div className="flex flex-wrap gap-2">
        {person && (
          <button type="submit" className={buttonClass} disabled={busy}>
            {busy ? T.saving : T.makeFreelancerButton(person.characters[0]!.firstName)}
          </button>
        )}
        <button type="button" className={secondaryClass} onClick={close}>
          {T.cancel}
        </button>
      </div>
    </form>
  );
}
