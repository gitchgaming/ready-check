import { classText } from "../components/classColors.js";
import { RankPill, rankOf } from "../components/RankBadge.js";
import { AttendanceCard } from "../components/AttendanceCard.js";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { dangerClass, Gate, secondaryClass, type GateControl } from "../App.js";
import { Chip } from "../components/Chip.js";
import { OsBadge, ROLE_STYLE, RoleBadge } from "../components/RoleBadge.js";
import { UpdatedJustNow } from "../LiveUpdates.js";
import { PAGES } from "../pages.js";
import { sendApi } from "../session.js";
import type { Saving } from "../me/api.js";
import { text } from "../text.js";
import { MyNightRow } from "../schedule/MyNights.js";
import { signUpClass } from "../schedule/NightWho.js";
import { refusedCode, shortDate } from "../schedule/api.js";
import { PageHeader } from "../components/PageHeader.js";
import { changePlaceType, getArchived, getPlayer, getTeams, playerPath, takeOff, type PlayerData, type PlayerSpec as Spec, type SignUpsData } from "./api.js";
import { AddForm, RemoveFromGuild, UndoLine, type LastChange } from "./Manage.js";
import { ArchivedPlayer } from "./ArchivedPlayer.js";

// The player page (officers): one place on a team, or a Freelancer (on no
// team), from a roster row. Place
// (Raider and Trial chips that save at once, with Undo, and a Trial's review
// date), Coming nights, Character (Main spec and Off-spec), the officer
// note, Sign-ups for a Freelancer, and Leave the roster last (Take off, Remove from the guild). The
// server answers only officers, so nothing here is hidden by the page.

const P = text.player;
const R = text.roster;
const M = text.manage;
const N = text.night;

const longDate = (iso: string, zone?: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", ...(zone ? { timeZone: zone } : {}) }).format(new Date(iso));
const card = "flex flex-col rounded-[14px] border border-line bg-surface p-4";
const cardHead = "border-b border-line pb-3 text-[15px] font-semibold";
const listCard = "flex flex-col rounded-[14px] border border-line bg-surface";
const listHead = "border-b border-line px-4 py-3.5 text-[15px] font-semibold";
const shortJoined = (iso: string, zone: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: zone }).format(new Date(iso));

export function PlayerPage() {
  return <Gate open={(_person, control) => <Player control={control} />} />;
}

function Player({ control }: { control: GateControl }) {
  const search = useSearch({ from: "/player" });
  const id = search.id ?? search.member;
  // Kept here, as Take off goes on to the page they have as a Freelancer, and its Undo back.
  const [last, setLast] = useState<LastChange | null>(null);
  const player = useQuery({ queryKey: ["player", id ?? ""], queryFn: () => getPlayer(search), enabled: id !== undefined });
  // A membership that isn't approved may be archived: its page is the Archive's, with Reinstate.
  const archived = useQuery({
    // Under "player", so live updates refetch it too.
    queryKey: ["player", search.member ?? "", "archived"],
    queryFn: () => getArchived(search.member ?? ""),
    enabled: search.member !== undefined && player.data?.status === "notFound",
  });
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
  if (archived.data?.status === "ok") return <ArchivedPlayer key={search.member} data={archived.data.data} back={back} last={last} refetch={() => archived.refetch().then(() => undefined)} onReinstated={() => setLast(null)} />;
  if (search.member !== undefined && player.data?.status === "notFound" && archived.isPending) return back;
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
  return <Loaded key={id} last={last} setLast={setLast} data={player.data.data} back={back} refetch={() => player.refetch().then(() => undefined)} />;
}

function Loaded({ data, back, refetch, last, setLast }: { data: PlayerData; back: ReactNode; refetch: Saving; last: LastChange | null; setLast: (c: LastChange | null) => void }) {
  const navigate = useNavigate();
  const queries = useQueryClient();
  const c = data.character;
  const name = c ? `${c.firstName} ${c.lastName}` : data.displayName;
  const place = data.type === "TRIAL" ? M.place.TRIAL : M.place.RAIDER;
  const changed = (ch: LastChange) => {
    setLast(ch);
    if (ch.kind === "takeOff" && data.memberId && data.joinedAt) void navigate({ to: PAGES.player, search: { member: data.memberId }, replace: true });
    // An approved member goes to the Archive: their page becomes the archived one, with Reinstate.
    else if (ch.kind === "removeMember" && data.memberId && data.joinedAt) {
      // A Freelancer's page is that address already, so its answer must be read again either way.
      void queries.invalidateQueries({ queryKey: ["player", data.memberId] });
      void navigate({ to: PAGES.player, search: { member: data.memberId }, replace: true });
    }
    else if (ch.kind !== "removeMember" || data.team) void refetch();
  };
  // Undoing Take off from their Freelancer page goes back to their place.
  const undone = () => {
    if (last?.kind !== "takeOff" || data.teamMemberId === last.teamMemberId) return void refetch();
    setLast({ ...last, kind: "type", now: true, line: P.backOn(name, last.team ?? ""), at: new Date().toISOString() });
    void navigate({ to: PAGES.player, search: { id: last.teamMemberId }, replace: true });
  };
  const line = last?.kind === "takeOff" && data.type === "FREE_LANCER" ? { ...last, line: P.nowFreelancer(name), now: true as const } : last;
  return (
    <>
      <PageHeader
        above={back}
        eyebrow={data.team ? P.eyebrow(data.team.name, place) : data.guild.name}
        title={name}
        titleClass={classText(data.character?.class)}
        intro={
          <>
            <p className="flex flex-wrap items-center gap-2">
              <RankPill rank={rankOf(data.type, data.lead)} />
              {c?.main && <span>{text.me.roleSpec(R.className[c.class as keyof typeof R.className], c.main.spec)}</span>}
            </p>
            <UpdatedJustNow guildId={data.guild.id} />
          </>
        }
      />
      {line && <UndoLine key={`${line.kind}-${line.at}`} guildId={data.guild.id} change={line} onDone={undone} />}
      {data.ended || last?.kind === "removeMember" ? (
        <div className="flex flex-col items-start gap-2">
          {data.team && <p className="text-zinc-300">{P.ended}</p>}
          {data.memberId && data.joinedAt && last?.kind !== "removeMember" && (
            <Link to={PAGES.player} search={{ member: data.memberId }} className={secondaryClass}>
              {P.openFreelancer}
            </Link>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <div className="flex min-w-0 flex-col gap-4 lg:flex-[7_1_0%]">
            {data.team && data.teamMemberId ? (
              <PlaceCard data={data} team={data.team} placeId={data.teamMemberId} name={name} onChange={changed} />
            ) : (
              <FreelancerCard data={data} onAdded={(id) => (setLast(null), void navigate({ to: PAGES.player, search: { id } }))} />
            )}
            <NightsCard data={data} name={name} refetch={refetch} />
          </div>
          <div className="flex min-w-0 flex-col gap-4 lg:flex-[5_1_0%]">
            <CharacterCard data={data} />
            {data.attendance && <AttendanceCard data={data.attendance} zone={data.guild.timezone} />}
            {data.signUps && <SignUpsCard data={data.signUps} zone={data.guild.timezone} />}
            {data.can.note && <NoteCard data={data} onSaved={refetch} />}
            {/* Once a Freelancer is removed there's no page of theirs to read again. */}
            <LeaveCard data={data} name={name} onChange={changed} />
          </div>
        </div>
      )}
    </>
  );
}

/** On no team: what a Freelancer is, and Add to each team. */
function FreelancerCard({ data, onAdded }: { data: PlayerData; onAdded: (placeId: string) => void }) {
  const id = useId();
  const [open, setOpen] = useState<string>();
  const teams = useQuery({ queryKey: ["guild", data.guild.id, "teams"], queryFn: () => getTeams(data.guild.id) });
  const list = teams.data?.status === "ok" ? teams.data.data.teams : [];
  const team = list.find((t) => t.id === open);
  return (
    <section className={card} aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`} className={cardHead}>
        {P.freelancerPlace}
      </h3>
      <p className="py-3 text-sm text-muted">{P.freelancerLine}</p>
      <div className="flex flex-wrap gap-2">
        {list.map((t) => (
          <button key={t.id} type="button" className={secondaryClass} aria-expanded={open === t.id} aria-controls={`${id}-add`} onClick={() => setOpen(open === t.id ? undefined : t.id)}>
            {P.addTo(t.name)}
          </button>
        ))}
      </div>
      <div id={`${id}-add`} className={team ? "pt-3" : ""}>
        {team && (
          <AddForm key={team.id} guildId={data.guild.id} teamId={team.id} teamName={team.name} fixed={data.personId} close={() => setOpen(undefined)} onChange={(ch) => ch.kind === "add" && onAdded(ch.teamMemberId)} />
        )}
      </div>
    </section>
  );
}

const SIGN_UP_SQUARE: Record<SignUpsData["nights"][number]["state"], string> = {
  THERE: "border-[#1d3d27] bg-[#0f2e1a] text-green-300",
  NO_SHOW: "border-red-500 bg-[#3a1012] text-red-200",
  BENCH: "border-[#0c4a6e] bg-[#0b2233] text-sky-300",
};

/** A no-show that doesn't count: they weren't in the lineup. Grey, and its words say why. */
const UNCOUNTED_SQUARE = "border-line-strong bg-zinc-800 text-zinc-300";
const uncounted = (n: SignUpsData["nights"][number]) => n.state === "NO_SHOW" && !n.counted;

/** What they signed up for over the last four lockout weeks, with the no-shows that count (in the lineup). No percentage. */
function SignUpsCard({ data, zone }: { data: SignUpsData; zone: string }) {
  const id = useId();
  const tiles = [
    { label: P.signedUp, value: data.signedUp, danger: false },
    { label: P.noShows, value: data.noShows, danger: data.noShows > 0 },
  ];
  return (
    <section aria-labelledby={`${id}-h`} className="flex flex-col gap-3 rounded-[14px] border border-line bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={`${id}-h`} className="text-[15px] font-semibold">
          {P.signUps}
        </h3>
        <span className="text-xs font-semibold text-indigo-300">{P.signUpsTag}</span>
      </div>
      {data.nights.length === 0 ? (
        <p className="text-sm text-muted">{P.noSignUps}</p>
      ) : (
        <>
          <dl className="grid grid-cols-3 gap-2">
            {tiles.map((t) => (
              <div key={t.label} className={`flex min-w-0 flex-col-reverse gap-0.5 rounded-[10px] border p-2.5 ${t.danger ? "border-red-500 bg-[#3a1012] text-red-200" : "border-line bg-ground"}`}>
                <dt className="text-xs text-muted">{t.label}</dt>
                <dd className="text-xl font-bold">{t.value}</dd>
              </div>
            ))}
          </dl>
          <ol aria-label={P.signUps} className="grid grid-cols-8 gap-1">
            {data.nights.map((n) => (
              <li key={n.id} aria-label={text.attendance.square(shortDate(n.startsAt, zone), uncounted(n) ? P.noShowUncounted : (P.signUpStates[n.state] ?? n.state))} className={`flex flex-col items-center gap-[3px] rounded-lg border py-1.5 ${uncounted(n) ? UNCOUNTED_SQUARE : SIGN_UP_SQUARE[n.state]}`}>
                <span aria-hidden="true" className="text-[11px] text-muted">
                  {shortDate(n.startsAt, zone)}
                </span>
                <span aria-hidden="true" className="text-[11px] font-bold">
                  {uncounted(n) ? P.noShowUncountedShort : P.signUpShort[n.state]}
                </span>
              </li>
            ))}
          </ol>
          <p className="text-xs text-muted">{P.signUpLegend}</p>
        </>
      )}
    </section>
  );
}

function PlaceCard({ data, team, placeId, name, onChange }: { data: PlayerData; team: { name: string }; placeId: string; name: string; onChange: (c: LastChange) => void }) {
  const id = useId();
  const [problem, setProblem] = useState<string>();
  const pick = async (to: "RAIDER" | "TRIAL") => {
    if (to === data.type) return;
    setProblem(undefined);
    const result = await changePlaceType(data.guild.id, placeId, data.version, to);
    if (result.status === "ok") onChange({ kind: "type", line: P.changed(name, M.place[to]), teamMemberId: result.change.id, version: result.change.version, at: result.change.at });
    else setProblem(result.status === "refused" ? M.refusal(result.refusal.code, result.refusal.team, result.refusal.character) : P.failed);
  };
  return (
    <section className={card} aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`} className={cardHead}>
        {P.placeOn(team.name)}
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

/** The spec's Coming nights: their next four, with their state; for a Freelancer, a button that signs them up or takes it back. */
function NightsCard({ data, name, refetch }: { data: PlayerData; name: string; refetch: Saving }) {
  const zone = data.guild.timezone;
  const [problem, setProblem] = useState<string>();
  const memberId = data.type === "FREE_LANCER" && !data.team && data.can.attendance ? data.memberId : null;
  const sign = async (nightId: string, signedUp: boolean) => {
    const sent = await sendApi("PUT", `/api/raid-nights/${nightId}/members/${memberId}`, { signedUp });
    const code = refusedCode(sent);
    setProblem(code ? text.schedule.refusal(code) : undefined);
    await refetch();
  };
  return (
    <section className={listCard} aria-label={P.nights}>
      <h3 className={listHead}>{P.nights}</h3>
      {data.nights.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted">{P.noNights}</p>
      ) : (
        <ul className="px-4">
          {data.nights.slice(0, 4).map((n) => (
            <MyNightRow
              key={n.id}
              night={n}
              zone={zone}
              control={
                memberId && (
                  <button type="button" className={signUpClass} aria-label={(n.mine?.signedUp ? P.removeNight : P.signUpNight)(name, shortDate(n.startsAt, zone))} onClick={() => void sign(n.id, !n.mine?.signedUp)}>
                    {n.mine?.signedUp ? text.night.removeSignUp : text.night.addSignUp}
                  </button>
                )
              }
            />
          ))}
        </ul>
      )}
      {problem && (
        <p className="px-4 pb-3 text-sm text-amber-200" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

function SpecLine({ label, spec }: { label: string; spec: Spec | null }) {
  return (
    <div className="flex items-center gap-2.5">
      {spec ? <OsBadge role={spec.role} small /> : <span className="size-[30px] shrink-0 rounded-lg border border-line" aria-hidden="true" />}
      <span className="flex flex-col">
        <span className="text-xs text-muted">{label}</span>
        <span className="text-sm text-zinc-200">{spec ? text.me.roleSpec(N.role[spec.role], spec.spec) : text.me.none}</span>
      </span>
    </div>
  );
}

/** The spec's Character card: the name and spec, MS and OS with their role tiles, then Discord and when they joined in one line. */
function CharacterCard({ data }: { data: PlayerData }) {
  const c = data.character;
  return (
    <section className={`${card} gap-2.5`} aria-label={P.character}>
      <h3 className="text-[15px] font-semibold">{P.character}</h3>
      {c ? (
        <>
          <p className="flex flex-col">
            <span className={`font-semibold ${classText(c.class)}`}>{`${c.firstName} ${c.lastName}`}</span>
            <span className="text-[13px] text-muted">{[R.className[c.class as keyof typeof R.className], c.main?.spec, P.mainWord].filter(Boolean).join(" · ")}</span>
          </p>
          <div className="flex flex-col gap-2 pt-1">
            <SpecLine label={P.ms} spec={c.main} />
            <SpecLine label={P.os} spec={c.off} />
          </div>
        </>
      ) : (
        <p className="text-sm text-muted">{P.noCharacter}</p>
      )}
      <p className="text-[13px] text-muted">
        {P.discordLine(data.member ? data.member.username : data.displayName, data.joinedAt ? shortJoined(data.joinedAt, data.guild.timezone) : null)}
      </p>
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
    const sent = await sendApi("PUT", `${playerPath(data.teamMemberId ? { id: data.teamMemberId } : { member: data.memberId ?? "" })}/note`, { text: draft });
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
    if (!data.teamMemberId) return;
    const result = await takeOff(data.guild.id, data.teamMemberId, data.version, reason.trim());
    if (result.status === "ok") {
      onChange({ kind: "takeOff", line: M.takenOff(name), teamMemberId: result.change.id, version: result.change.version, at: result.change.at, team: data.team?.name ?? "" });
      setOpen(false);
      return;
    }
    setProblem(result.status === "refused" ? M.refusal(result.refusal.code, result.refusal.team, result.refusal.character) : P.failed);
  };
  return (
    <section className={card} aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`} className={cardHead}>
        {data.team ? P.leave : P.leaveGuild}
      </h3>
      <p className="py-3 text-sm text-muted">{data.team ? P.leaveLine(data.team.name) : P.leaveGuildLine}</p>
      {data.team && <div>
        <button type="button" className={secondaryClass} aria-expanded={open} aria-controls={`${id}-take`} onClick={() => setOpen(!open)}>
          {P.takeOff(data.team.name)}
        </button>
      </div>}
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
