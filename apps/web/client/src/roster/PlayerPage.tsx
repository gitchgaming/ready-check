import { classText } from "../components/classColors.js";
import { AttendanceCard } from "../components/AttendanceCard.js";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { dangerClass, Gate, secondaryClass, type GateControl } from "../App.js";
import { Chip } from "../components/Chip.js";
import { OsBadge, ROLE_STYLE, RoleBadge } from "../components/RoleBadge.js";
import { UpdatedJustNow } from "../LiveUpdates.js";
import { PAGES } from "../pages.js";
import { sendApi } from "../session.js";
import type { Saving } from "../me/api.js";
import { text } from "../text.js";
import { dayOf } from "../schedule/api.js";
import { Range, Tag, raidLabel } from "../schedule/parts.js";
import { changePlaceType, getPlayer, takeOff, type PlayerData, type PlayerSpec as Spec } from "./api.js";
import { RemoveFromGuild, UndoLine, type LastChange } from "./Manage.js";

// The player page (officers): one place on a team, from a roster row. Place
// (Raider and Trial chips that save at once, with Undo, and a Trial's review
// date), Coming nights, Character (Main spec and Off-spec), the officer
// note, and Leave the roster last (Take off, Remove from the guild). The
// server answers only officers, so nothing here is hidden by the page.

const P = text.player;
const R = text.roster;
const M = text.manage;
const N = text.night;

const longDate = (iso: string, zone?: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", ...(zone ? { timeZone: zone } : {}) }).format(new Date(iso));
const card = "flex flex-col rounded-xl border border-line bg-surface p-4";
const cardHead = "border-b border-line pb-3 text-[15px] font-semibold";

export function PlayerPage() {
  return <Gate wide open={(_person, control) => <Player control={control} />} />;
}

function Player({ control }: { control: GateControl }) {
  const { id } = useSearch({ from: "/player" });
  const player = useQuery({ queryKey: ["player", id ?? ""], queryFn: () => getPlayer(id!), enabled: id !== undefined });
  useEffect(() => {
    if (player.data?.status === "signedOut") control.signedOut();
    // Only when the answer changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player.data]);
  const back = (
    <Link to={PAGES.roster} className="inline-flex min-h-11 items-center gap-1 self-start text-sm font-medium text-indigo-300">
      <span aria-hidden="true">‹</span> {P.back}
    </Link>
  );
  if (id === undefined || player.data?.status === "notFound")
    return (
      <>
        {back}
        <p className="text-zinc-300">{P.gone}</p>
      </>
    );
  if (!player.data)
    return (
      <>
        {back}
        <p className="text-sm text-muted" role="status">
          {text.loading}
        </p>
      </>
    );
  if (player.data.status === "closed")
    return (
      <>
        {back}
        <p className="text-zinc-300">{P.officersOnly}</p>
      </>
    );
  if (player.data.status !== "ok")
    return (
      <>
        {back}
        <p className="text-zinc-300" role="alert">
          {text.unreachable}
        </p>
      </>
    );
  return <Loaded data={player.data.data} back={back} />;
}

function Loaded({ data, back }: { data: PlayerData; back: ReactNode }) {
  const [last, setLast] = useState<LastChange | null>(null);
  const queries = useQueryClient();
  const c = data.character;
  const name = c ? `${c.firstName} ${c.lastName}` : data.displayName;
  const place = data.type === "TRIAL" ? M.place.TRIAL : M.place.RAIDER;
  const refetch = () => queries.invalidateQueries({ queryKey: ["player", data.teamMemberId] });
  return (
    <>
      {back}
      <header className="flex flex-col gap-1">
        <p className="text-sm font-medium text-indigo-300">{P.eyebrow(data.team.name, place)}</p>
        <h2 className={`text-2xl font-semibold ${classText(data.character?.class)}`}>{name}</h2>
        <UpdatedJustNow guildId={data.guild.id} />
      </header>
      {last && <UndoLine key={`${last.kind}-${last.at}`} guildId={data.guild.id} change={last} onDone={() => void refetch()} />}
      {data.ended ? (
        <p className="text-zinc-300">{P.ended}</p>
      ) : (
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <div className="flex min-w-0 flex-col gap-4 lg:flex-[7_1_0%]">
            <PlaceCard data={data} name={name} onChange={(ch) => (setLast(ch), void refetch())} />
            <NightsCard data={data} />
            {data.attendance && <AttendanceCard data={data.attendance} zone={data.guild.timezone} />}
          </div>
          <div className="flex min-w-0 flex-col gap-4 lg:flex-[5_1_0%]">
            <CharacterCard data={data} />
            {data.can.note && <NoteCard data={data} onSaved={refetch} />}
            <LeaveCard data={data} name={name} onChange={(ch) => (setLast(ch), void refetch())} />
          </div>
        </div>
      )}
    </>
  );
}

function PlaceCard({ data, name, onChange }: { data: PlayerData; name: string; onChange: (c: LastChange) => void }) {
  const id = useId();
  const [problem, setProblem] = useState<string>();
  const pick = async (to: "RAIDER" | "TRIAL") => {
    if (to === data.type) return;
    setProblem(undefined);
    const result = await changePlaceType(data.guild.id, data.teamMemberId, data.version, to);
    if (result.status === "ok") onChange({ kind: "type", line: P.changed(name, M.place[to]), teamMemberId: result.change.id, version: result.change.version, at: result.change.at });
    else setProblem(result.status === "refused" ? M.refusal(result.refusal.code, result.refusal.team, result.refusal.character) : P.failed);
  };
  return (
    <section className={card} aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`} className={cardHead}>
        {P.placeOn(data.team.name)}
      </h3>
      <fieldset className="pt-3">
        <legend className="sr-only">{P.placeLegend}</legend>
        <div className="flex flex-wrap gap-2">
          {(["RAIDER", "TRIAL"] as const).map((t) => (
            <Chip key={t} type="radio" name={`${id}-place`} checked={data.type === t} label={M.place[t]} onChange={() => void pick(t)} />
          ))}
        </div>
      </fieldset>
      <p className="pt-3 text-sm text-muted">
        {data.type === "TRIAL" ? (data.reviewBy ? P.reviewBy(longDate(data.reviewBy, data.guild.timezone)) : P.noReview) : P.since(longDate(data.addedAt, data.guild.timezone))}
      </p>
      {problem && (
        <p className="pt-2 text-sm text-amber-200" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

function NightsCard({ data }: { data: PlayerData }) {
  const zone = data.guild.timezone;
  return (
    <section className={card} aria-label={P.nights}>
      <h3 className={cardHead}>{P.nights}</h3>
      {data.nights.length === 0 ? (
        <p className="py-3 text-sm text-muted">{P.noNights}</p>
      ) : (
        <ul>
          {data.nights.map((n) => {
            const off = n.kind === "OFF_NIGHT";
            const mine = n.mine ?? { out: false, signedUp: false };
            const state = off ? (mine.signedUp ? text.me.states.up : text.me.states.notUp) : mine.out ? text.me.states.out : text.me.states.in;
            const tone = off ? (mine.signedUp ? "text-green-300" : "text-muted") : mine.out ? "text-amber-200" : "text-green-300";
            return (
              <li key={n.id} className="flex flex-wrap items-center gap-3 border-t border-line py-3 first:border-t-0">
                <div className="flex min-w-0 grow flex-col gap-0.5">
                  <Link to={PAGES.night} search={{ id: n.id }} className="font-semibold text-zinc-100 underline-offset-4 hover:underline">
                    {dayOf(n.startsAt, zone)} · <Range startsAt={n.startsAt} endsAt={n.endsAt} zone={zone} />
                  </Link>
                  <span className="flex flex-wrap items-center gap-2 text-sm text-muted">
                    {off && <Tag tone="off">{text.schedule.offNightTag}</Tag>}
                    {n.cancelled && <Tag tone="warn">{text.schedule.cancelledTag}</Tag>}
                    <span>{n.raids.length ? n.raids.map(raidLabel).join(" · ") : text.me.noRaids}</span>
                  </span>
                </div>
                <span className={`text-sm font-semibold ${tone}`}>{state}</span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="border-t border-line pt-3 text-sm text-muted">{P.pastLater}</p>
    </section>
  );
}

function SpecLine({ label, spec, muted }: { label: string; spec: Spec | null; muted?: boolean }) {
  return (
    <div className="flex items-center gap-3 border-t border-line py-3">
      <span className="w-24 shrink-0 text-sm text-muted">{label}</span>
      {spec ? (
        <span className="flex items-center gap-2">
          {muted ? <OsBadge role={spec.role} /> : <RoleBadge role={spec.role} off={null} />}
          <span className="text-zinc-300">{text.me.roleSpec(N.role[spec.role], spec.spec)}</span>
        </span>
      ) : (
        <span className="text-muted">{text.me.none}</span>
      )}
    </div>
  );
}

function CharacterCard({ data }: { data: PlayerData }) {
  const c = data.character;
  return (
    <section className={card} aria-label={P.character}>
      <h3 className={cardHead}>{P.character}</h3>
      {c ? (
        <>
          <p className="py-3 font-semibold">
            <span className={classText(c.class)}>{`${c.firstName} ${c.lastName}`}</span> <span className="font-normal text-muted">{`· ${R.className[c.class as keyof typeof R.className]}`}</span>
          </p>
          <SpecLine label={text.me.mainSpec} spec={c.main} />
          <SpecLine label={text.me.offSpec} spec={c.off} muted />
        </>
      ) : (
        <p className="py-3 text-sm text-muted">{P.noCharacter}</p>
      )}
      <dl className="grid grid-cols-[6rem_1fr] gap-y-2 border-t border-line pt-3 text-sm">
        <dt className="text-muted">{P.discord}</dt>
        <dd>{data.member ? text.requests.who(data.member.displayName, data.member.username) : data.displayName}</dd>
        <dt className="text-muted">{P.joined}</dt>
        <dd>{data.joinedAt ? longDate(data.joinedAt, data.guild.timezone) : P.unknown}</dd>
      </dl>
    </section>
  );
}

function NoteCard({ data, onSaved }: { data: PlayerData; onSaved: Saving }) {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(data.note?.text ?? "");
  const [answer, setAnswer] = useState<{ words: string; problem: boolean }>();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const sent = await sendApi("PUT", `/api/places/${encodeURIComponent(data.teamMemberId)}/note`, { text: draft });
    if (sent.status !== "ok") return setAnswer({ words: sent.status === "invalid" ? P.noteBad : P.failed, problem: true });
    await onSaved();
    setEditing(false);
    setAnswer({ words: draft.trim() ? P.noteSaved : P.noteCleared, problem: false });
  };
  return (
    <section className={card} aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`} className={cardHead}>
        {P.note}
      </h3>
      {editing ? (
        <form className="flex flex-col gap-2 pt-3" onSubmit={(e) => void submit(e)}>
          <label htmlFor={`${id}-t`} className="sr-only">
            {P.note}
          </label>
          <textarea id={`${id}-t`} rows={4} maxLength={1000} className="rounded-md border border-line-strong bg-zinc-900 p-3 text-base text-zinc-100" value={draft} onChange={(e) => setDraft(e.target.value)} aria-describedby={`${id}-hint`} />
          <p id={`${id}-hint`} className="text-[13px] text-muted">
            {P.noteHint}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={secondaryClass}>
              {P.saveNote}
            </button>
            <button type="button" className={secondaryClass} onClick={() => (setEditing(false), setDraft(data.note?.text ?? ""))}>
              {M.cancel}
            </button>
          </div>
        </form>
      ) : (
        <>
          <p className={`whitespace-pre-wrap py-3 ${data.note ? "text-zinc-200" : "text-muted"}`}>{data.note?.text ?? P.noNote}</p>
          <div>
            <button type="button" className={secondaryClass} onClick={() => (setEditing(true), setAnswer(undefined))}>
              {P.editNote}
            </button>
          </div>
        </>
      )}
      {answer && (
        <p className={`pt-2 text-sm ${answer.problem ? "text-amber-200" : "text-green-300"}`} role={answer.problem ? "alert" : "status"}>
          {answer.words}
        </p>
      )}
    </section>
  );
}

function LeaveCard({ data, name, onChange }: { data: PlayerData; name: string; onChange: (c: LastChange) => void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string>();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const result = await takeOff(data.guild.id, data.teamMemberId, data.version, reason.trim());
    if (result.status === "ok") {
      onChange({ kind: "takeOff", line: M.takenOff(name), teamMemberId: result.change.id, version: result.change.version, at: result.change.at });
      setOpen(false);
      return;
    }
    setProblem(result.status === "refused" ? M.refusal(result.refusal.code, result.refusal.team, result.refusal.character) : P.failed);
  };
  return (
    <section className={card} aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`} className={cardHead}>
        {P.leave}
      </h3>
      <p className="py-3 text-sm text-muted">{P.leaveLine(data.team.name)}</p>
      <div>
        <button type="button" className={secondaryClass} aria-expanded={open} aria-controls={`${id}-take`} onClick={() => setOpen(!open)}>
          {P.takeOff(data.team.name)}
        </button>
      </div>
      <div id={`${id}-take`}>
        {open && (
          <form className="mt-2 flex flex-col gap-2 rounded-xl border border-line bg-zinc-950 p-3" onSubmit={(e) => void submit(e)} aria-label={M.takeOffButton(name)}>
            <label htmlFor={`${id}-r`} className="text-sm text-zinc-300">
              {M.reasonLabel}
            </label>
            <textarea id={`${id}-r`} rows={2} maxLength={200} className="rounded-md border border-line-strong bg-zinc-900 p-3 text-base text-zinc-100" value={reason} onChange={(e) => setReason(e.target.value)} aria-describedby={`${id}-see`} />
            <p id={`${id}-see`} className="text-sm text-muted">
              {M.theyllSeeIt}
            </p>
            {problem && (
              <p className="text-sm text-amber-200" role="alert">
                {problem}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={dangerClass}>
                {M.takeOffButton(name)}
              </button>
              <button type="button" className={secondaryClass} onClick={() => setOpen(false)}>
                {M.cancel}
              </button>
            </div>
          </form>
        )}
      </div>
      <RemoveFromGuild guildId={data.guild.id} guildName={data.guild.name} personId={data.personId} name={name} onChange={onChange} />
    </section>
  );
}
