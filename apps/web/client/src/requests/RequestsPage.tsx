import { RoleBadge } from "../components/RoleBadge.js";
import { classText } from "../components/classColors.js";
import type { SpecRole } from "../schedule/api.js";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Gate, buttonClass, secondaryClass, type GateControl } from "../App.js";
import { UpdatedJustNow } from "../LiveUpdates.js";
import { useSetupBanner } from "../SetupBanner.js";
import { PageHeader } from "../components/PageHeader.js";
import { PAGES } from "../pages.js";
import { fetchHome, siteFeatures, type ApiResult, type Person } from "../session.js";
import { text } from "../text.js";
import { getTeams, type PlaceType } from "../roster/api.js";
import { approve, decline, getRequests, type DecisionResult, type RequestCard, type RequestsData } from "./api.js";
import { Chip } from "../components/Chip.js";
import { RANK_STYLE, RankGlyph, RankMark } from "../components/RankBadge.js";
import { approvePayload, canApprove, pickTeam, setMode, setPlace, showsTeamChoice, startPick, type Pick } from "./approveTeams.js";

// E6.3: a guild's join requests, oldest first, for officers and guild
// leaders (join.decide). Approve and Decline open a panel inside the card;
// every rule is core's (E4). Live updates refetch the queue through the
// guild's query keys, and never close a panel or take away what's typed:
// a card whose panel is open, or that this page decided, stays until the
// officer closes it or leaves the page.

const T = text.requests;
const R = text.roster;
const selectClass = "min-h-11 rounded-md border border-line-strong bg-zinc-900 px-3 text-zinc-100";
const REASON_MAX = 200;
/** A radio at its usual size, in the page's accent; its whole row is the 44 px tap target. */
const radioClass = "m-0 size-5 shrink-0 accent-indigo-400";
/** The row: label and radio together, at least 44 px tall and the panel's full width. */
const radioRowClass = "flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-md px-2 hover:bg-zinc-800";
/** Refusals that mean the request can't be decided here any more. */
const FINAL = new Set(["already_decided", "auto_approved", "withdrew", "no_longer_waiting", "replaced", "own_request"]);

export function RequestsPage() {
  return <Gate open={(person, control) => <Requests person={person} control={control} />} />;
}

function Loading() {
  return (
    <p className="text-sm text-muted" role="status">
      {text.loading}
    </p>
  );
}

function Unreachable() {
  return (
    <p className="text-zinc-300" role="alert">
      {text.unreachable}
    </p>
  );
}

/** Signed out or the site closed underneath: the gate's own pages say why. */
function useGateOn(result: ApiResult<unknown> | undefined, control: GateControl, refusedIsAnswer: boolean) {
  useEffect(() => {
    if (!result) return;
    if (result.status === "signedOut") control.signedOut();
    if (result.status === "closed" && !(refusedIsAnswer && result.reason === "not_allowed")) control.reload();
    // Only when the answer changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);
}

function Requests({ person, control }: { person: Person; control: GateControl }) {
  const search = useSearch({ from: "/requests" });
  const navigate = useNavigate({ from: "/requests" });
  const home = useQuery({ queryKey: ["home"], queryFn: fetchHome });
  useGateOn(home.data, control, false);
  const guilds = home.data?.status === "ok" ? home.data.data.guilds.filter((g) => g.canDecide) : [];
  const guildId = guilds.find((g) => g.id === search.guild)?.id ?? guilds[0]?.id;
  const pickerId = useId();

  const guildName = guilds.find((g) => g.id === guildId)?.name;
  let body: ReactNode;
  if (!home.data) body = <Loading />;
  else if (home.data.status !== "ok") body = home.data.status === "closed" || home.data.status === "signedOut" ? <Loading /> : <Unreachable />;
  else if (!guildId) body = <p className="text-zinc-300">{T.officersOnly}</p>;
  else
    body = (
      <GuildRequests
        key={guildId}
        guildId={guildId}
        guildName={guildName ?? ""}
        control={control}
        pick={search.pick}
        picker={
          guilds.length > 1 && (
          <div className="flex flex-col gap-1">
            <label htmlFor={pickerId} className="text-sm text-zinc-300">
              {T.guildLabel}
            </label>
            <select id={pickerId} className={selectClass} value={guildId} onChange={(e) => void navigate({ search: { guild: e.target.value } })}>
              {guilds.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>
          )
        }
      />
    );

  return guildId && home.data?.status === "ok" ? (
    body
  ) : (
    <>
      <PageHeader title={T.title} />
      {body}
    </>
  );
}

/** What this page keeps of a card across refetches: its last state, and the line once it's decided here. */
type Kept = { card: RequestCard; done?: string };

function GuildRequests({ guildId, guildName, control, pick, picker }: { guildId: string; guildName: string; control: GateControl; pick?: string; picker?: ReactNode }) {
  const query = useQuery({ queryKey: ["guild", guildId, "requests"], queryFn: () => getRequests(guildId) });
  useGateOn(query.data, control, true);
  // While the setup banner is up, it's the way to the officer channel (UX).
  const banner = useSetupBanner(guildId);
  const [kept, setKept] = useState<Map<string, Kept>>(new Map());
  // The request open on the right (from 1024 px), or full page on a phone; none means the first, and a phone shows the list.
  // A request's own link (/requests/<id>, the Discord post's Requests button) opens with it picked.
  const [picked, setPicked] = useState<string | null>(pick ?? null);
  const keep = (card: RequestCard, done?: string) => setKept((m) => new Map(m).set(card.memberId, { card, ...(done ? { done } : {}) }));
  const release = (memberId: string) =>
    setKept((m) => {
      const next = new Map(m);
      next.delete(memberId);
      return next;
    });

  const result = query.data;
  const plain = (body: ReactNode) => (
    <>
      <PageHeader eyebrow={guildName} title={T.title} actions={picker} />
      {body}
    </>
  );
  if (!result) return plain(<Loading />);
  if (result.status === "closed" && result.reason === "not_allowed") return plain(<p className="text-zinc-300">{T.officersOnly}</p>);
  if (result.status !== "ok") return plain(result.status === "unreachable" || result.status === "busy" ? <Unreachable /> : <Loading />);
  const data: RequestsData = result.data;

  // The queue as the server has it, plus any card this page still holds (a panel open, or decided here).
  // A held card stays as it was when they asked again meanwhile, so its
  // submit names the old request and core answers `replaced`: never decide
  // the new request with a form filled in for the old one.
  const fresh = new Map(data.waiting.map((w) => [w.memberId, w]));
  const live = new Map([...fresh].filter(([id, w]) => {
    const held = kept.get(id);
    return !held || held.card.requestedAtMs === w.requestedAtMs;
  }));
  const cards = [...new Map([...[...kept.values()].map((k) => [k.card.memberId, k.card] as const), ...live]).values()].sort(
    (a, b) => a.requestedAtMs - b.requestedAtMs || a.memberId.localeCompare(b.memberId),
  );

  const detail = cards.find((c) => c.memberId === picked) ?? cards[0];
  // With exactly one request waiting, a phone opens it straight away, as the spec shows.
  const open = picked ?? (cards.length === 1 ? cards[0]!.memberId : null);
  const k = detail && kept.get(detail.memberId);
  return (
    <section className="flex flex-col gap-5" aria-labelledby={`requests-${guildId}`}>
      <PageHeader
        id={`requests-${guildId}`}
        eyebrow={guildName}
        title={T.title}
        actions={picker}
        intro={
          <>
            <p>{T.count(data.waiting.length)}</p>
            <UpdatedJustNow guildId={guildId} />
          </>
        }
      />
      {!data.officerChannelSet && (
        <p className="rounded-[10px] border border-amber-800 bg-amber-950/40 px-4 py-3 text-sm text-amber-100">
          {banner ? (
            T.finishSetup
          ) : (
            <>
              {T.noOfficerChannel}{" "}
              <Link to={PAGES.setup} search={{ guild: guildId, step: "joins", from: "settings" }} className="text-indigo-300 underline">
                {T.setupLink}
              </Link>
              .
            </>
          )}
        </p>
      )}
      {cards.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-line bg-surface p-6">
          <p className="text-lg font-semibold">{T.empty}</p>
          <p className="text-sm text-muted">{T.emptyHint}</p>
          <Link to={PAGES.setup} search={{ guild: guildId, step: "posts" }} className={secondaryClass}>
            {T.emptyLink}
          </Link>
        </div>
      ) : (
        <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[380px_minmax(0,1fr)] lg:items-start">
          {/* The list: always beside the request from 1024 px; on a phone, until one is picked. */}
          <nav aria-label={T.listLabel} className={`flex-col overflow-hidden rounded-[14px] border border-line bg-surface ${open ? "hidden lg:flex" : "flex"}`}>
            <p className="border-b border-line px-4 py-3 text-[13px] text-muted">{T.waitingHeader(cards.filter((c) => !kept.get(c.memberId)?.done && live.has(c.memberId)).length)}</p>
            <ul className="flex flex-col">
              {cards.map((card) => {
                const main = card.characters[0];
                const on = detail?.memberId === card.memberId;
                return (
                  <li key={card.memberId} className="border-t border-line first:border-t-0">
                    <button
                      type="button"
                      aria-current={on ? "true" : undefined}
                      onClick={() => setPicked(card.memberId)}
                      className={`flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left ${on ? "lg:bg-indigo-950" : "hover:bg-zinc-800"}`}
                    >
                      {main?.mainRole && <RoleBadge role={main.mainRole} off={main.offRole && main.offRole !== main.mainRole ? main.offRole : null} />}
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="flex items-center">
                          <span className={`font-semibold ${classText(main?.class)}`}>{main ? fullName(main) : card.displayName}</span>
                          {card.lead && <RankMark rank={card.lead} />}
                        </span>
                        {main?.mainRole && <RoleWords role={main.mainRole} off={main.offRole} />}
                        <span className="flex items-center gap-2 text-[13px] text-muted">
                          {[main ? R.className[main.class] : null, T.listWants[siteFeatures().freelancers ? card.commitment : "EVERY_RAID"], ago(card.requestedAtMs, Date.now())].filter(Boolean).join(" · ")}
                          {kept.get(card.memberId)?.done ? ` · ${T.decidedMark}` : ""}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
          {detail && (
            <div className={open ? "flex flex-col gap-3" : "hidden flex-col gap-3 lg:flex"}>
              {picked && (
                <button type="button" className="inline-flex min-h-11 items-center gap-1 self-start text-sm font-medium text-indigo-300 lg:hidden" onClick={() => setPicked(null)}>
                  <span aria-hidden="true">‹</span> {T.backToList}
                </button>
              )}
              {k?.done ? (
                <DoneLine text={k.done} onClose={() => (release(detail.memberId), setPicked(null))} />
              ) : (
                <Card
                  key={detail.memberId}
                  guildId={guildId}
                  timezone={data.guild.timezone}
                  card={detail}
                  gone={!live.has(detail.memberId)}
                  hold={() => keep(detail)}
                  release={() => release(detail.memberId)}
                  done={(line) => keep(detail, line)}
                  control={control}
                />
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function DoneLine({ text: line, onClose }: { text: string; onClose: () => void }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-emerald-700 p-4">
      <p ref={ref} tabIndex={-1} role="status" className="text-emerald-200">
        {line}
      </p>
      <button type="button" className={secondaryClass} onClick={onClose}>
        {T.close}
      </button>
    </div>
  );
}

const fullName = (c: { firstName: string; lastName: string }) => R.characterName(c.firstName, c.lastName);

/** "2 hours ago", in the viewer's language. */
function ago(ms: number, now: number): string {
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  const s = Math.round((ms - now) / 1000);
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, "second"],
    [60, "minute"],
    [24, "hour"],
    [7, "day"],
    [Infinity, "week"],
  ];
  let value = s;
  for (const [size, unit] of steps) {
    if (Math.abs(value) < size) return rtf.format(value, unit);
    value = Math.round(value / size);
  }
  return rtf.format(value, "week");
}

/** "28 Dec, 18:05 CET" in the guild's timezone, which it names. */
const when = (ms: number, timeZone: string) =>
  new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short", timeZone });

type Panel = "approve" | "decline" | null;

/** A Trial approved today is up for review in 28 days ("Jan 26"), in the guild's timezone, as core sets it. */
const reviewDay = (timeZone: string) => new Date(Date.now() + 28 * 86_400_000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone });

function Card({
  guildId,
  timezone,
  card,
  gone,
  hold,
  release,
  done,
  control,
}: {
  guildId: string;
  timezone: string;
  card: RequestCard;
  gone: boolean;
  hold: () => void;
  release: () => void;
  done: (line: string) => void;
  control: GateControl;
}) {
  // The Place chips show straight away (Trial picked to start); Decline swaps in its own panel.
  const [panel, setPanel] = useState<Panel>("approve");
  const [held, setHeld] = useState(false);
  const declineButton = useRef<HTMLButtonElement>(null);
  const headingId = useId();
  const main = card.characters[0];
  const first = main?.firstName ?? card.displayName;
  const named = main ? fullName(main) : card.displayName;
  const many = card.characters.length > 1;

  // Held once the officer starts on it, so a change elsewhere doesn't take it away mid-decision.
  const touch = () => {
    if (held) return;
    setHeld(true);
    hold();
  };
  const openDecline = () => {
    setPanel("decline");
    touch();
  };
  const closeDecline = () => {
    setPanel("approve");
    setHeld(false);
    release();
    // Back to the Decline button the panel came from.
    setTimeout(() => declineButton.current?.focus());
  };
  const close = () => {
    setPanel("approve");
    setHeld(false);
    release();
  };

  return (
    <article className="flex flex-col gap-3 rounded-[14px] border border-line bg-surface p-4 sm:p-5" aria-labelledby={headingId}>
      <div className="flex items-center gap-3">
        {main?.mainRole && <RoleBadge role={main.mainRole} off={main.offRole && main.offRole !== main.mainRole ? main.offRole : null} />}
        <div className="flex min-w-0 flex-col">
          <h4 id={headingId} className={`text-lg font-semibold ${classText(main?.class)}`}>
            {main ? fullName(main) : card.displayName}
          </h4>
          {main?.mainRole && <RoleWords role={main.mainRole} off={main.offRole} spec={main.main} offSpec={main.off} />}
        </div>
      </div>
      {/* The class, then when they asked; the full time on hover, and who they are on Discord. */}
      <div className="-mt-2 flex flex-col text-sm text-muted">
        <p>
          {main && `${R.className[main.class]} · `}
          <time dateTime={card.requestedAt} title={when(card.requestedAtMs, timezone)}>
            {T.asked(ago(card.requestedAtMs, Date.now()))}
          </time>
        </p>
        <p>{card.isTest ? T.testRaider : T.who(card.member?.displayName ?? card.displayName, card.member?.username ?? null)}</p>
      </div>
      <div className="flex items-start gap-3">
        <p className="grow text-xs text-muted">{T.linkHint}</p>
        <CopyLink memberId={card.memberId} />
      </div>
      {many && (
        <ul className="flex flex-col gap-1">
          {card.characters.slice(1).map((c) => (
            <li key={c.id} className="text-sm text-muted">
              {`${fullName(c)} · ${R.specs(R.className[c.class], c.main, c.off)}`}
            </li>
          ))}
        </ul>
      )}
      {siteFeatures().freelancers && (
        <p className="text-zinc-200">
          {T.wantsAs}
          <strong className="font-semibold">{T.listWants[card.commitment]}</strong>.
        </p>
      )}
      {card.note && (
        <div className="flex flex-col gap-1">
          <p className="sr-only">{T.noteLabel}</p>
          <blockquote className="whitespace-pre-wrap break-words rounded-[10px] border border-line bg-ground p-3 text-sm text-zinc-200">{card.note}</blockquote>
        </div>
      )}
      {card.post && (
        <a
          className="inline-flex min-h-11 items-center text-indigo-300 underline"
          href={`https://discord.com/channels/${card.post.serverId}/${card.post.channelId}/${card.post.messageId}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          {T.openPost}
        </a>
      )}
      {!card.mayDecide ? (
        <p className="text-zinc-300">{T.ownRequest}</p>
      ) : (
        <>
          {panel === "approve" && (
            <ApprovePanel
              guildId={guildId}
              timezone={timezone}
              card={card}
              first={first}
              named={named}
              close={close}
              done={done}
              control={control}
              gone={gone && !held}
              onTouch={touch}
              decline={
                <button ref={declineButton} type="button" className={secondaryClass} disabled={gone && !held} onClick={openDecline} aria-label={T.decline(first)}>
                  {T.declineShort}
                </button>
              }
            />
          )}
          {panel === "decline" && <DeclinePanel guildId={guildId} card={card} first={first} named={named} close={closeDecline} done={done} control={control} />}
        </>
      )}
    </article>
  );
}

/** "Tank · Feral (bear) · off-spec Healer (Restoration)": the role in its colour, specs when given. */
function RoleWords({ role, off, spec, offSpec }: { role: SpecRole; off: SpecRole | null; spec?: string | null; offSpec?: string | null }) {
  const N = text.night;
  const offWords = off ? ` · OS ${N.role[off]}${offSpec ? ` (${offSpec})` : ""}` : "";
  return (
    <span className="text-sm text-muted">
      <span>{N.role[role]}</span>
      {spec && <span>{` · ${spec}`}</span>}
      {off && (off !== role || offSpec) && <span>{offWords}</span>}
    </span>
  );
}

/** A refusal's words, or a closed site's. */
function refusalText(result: DecisionResult<unknown>): string | undefined {
  if (result.status === "refused") return T.refusal(result.code, { by: result.by, status: result.decided, main: result.main, team: result.team });
  if (result.status === "closed") return result.reason === "starting" ? T.starting : T.notAllowed;
  if (result.status === "unreachable" || result.status === "busy") return T.unreachable;
  return undefined;
}

/**
 * After this page's own decision: the queue's count and the menu's go down
 * now. Live updates skip this page's own echo, so nothing else refetches them.
 */
function decided(queries: ReturnType<typeof useQueryClient>, guildId: string) {
  void queries.invalidateQueries({ queryKey: ["guild", guildId, "requests"] });
  void queries.invalidateQueries({ queryKey: ["menu"] });
}

/** Esc closes the panel; the card's own button gets focus back. */
const onEscape = (close: () => void) => (e: KeyboardEvent) => {
  if (e.key === "Escape") {
    e.stopPropagation();
    close();
  }
};

/** Approve sits straight in the card, as the spec draws it; Decline's form is boxed, as it replaces Approve. */
function PanelFrame({ label, onClose, children, boxed = false }: { label: string; onClose: () => void; children: ReactNode; boxed?: boolean }) {
  return (
    <div role="group" aria-label={label} className={`flex flex-col gap-3 ${boxed ? "rounded-md border border-line-strong p-3" : ""}`} onKeyDown={onEscape(onClose)}>
      {children}
    </div>
  );
}

/** The submit row, or once the request can't be decided here any more, why and Close. */
function SubmitRow({ busy, refusal, final, submitLabel, onCancel, blockedBy, disabled, instead }: {
  /** In place of Cancel (Approve's Decline), on a bar that sticks to the bottom on phones. */
  instead?: ReactNode;
  disabled?: boolean;
  busy: boolean;
  refusal?: string | undefined;
  final: boolean;
  submitLabel: string;
  onCancel: () => void;
  /** When set, submit is aria-disabled (still focusable), described by the line with this id saying why. */
  blockedBy?: string | undefined;
}) {
  return (
    <>
      {refusal && (
        <p role="alert" className="text-amber-200">
          {refusal}
        </p>
      )}
      <div className={`flex flex-wrap gap-2 ${instead ? "sticky bottom-16 z-20 -mx-3 border-t border-line bg-surface p-3 lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:p-0" : ""}`}>
        {!final && (
          <button type="submit" className={blockedBy ? `${buttonClass} opacity-60` : buttonClass} disabled={busy || disabled} aria-disabled={blockedBy ? true : undefined} aria-describedby={blockedBy}>
            {busy ? T.deciding : submitLabel}
          </button>
        )}
        {instead && !final ? (
          instead
        ) : (
          <button type="button" className={secondaryClass} onClick={onCancel}>
            {final ? T.close : T.cancel}
          </button>
        )}
      </div>
    </>
  );
}

function ApprovePanel({
  guildId,
  timezone,
  card,
  first,
  named,
  close,
  done,
  control,
  gone,
  onTouch,
  decline,
}: {
  guildId: string;
  timezone: string;
  card: RequestCard;
  first: string;
  named: string;
  close: () => void;
  done: (line: string) => void;
  control: GateControl;
  /** Decided or replaced elsewhere before the officer started on it. */
  gone: boolean;
  onTouch: () => void;
  /** The Decline button, beside Approve. */
  decline: ReactNode;
}) {
  const queries = useQueryClient();
  const teams = useQuery({ queryKey: ["guild", guildId, "teams"], queryFn: () => getTeams(guildId) });
  const answer = teams.data;
  const loaded = answer?.status === "ok";
  // Option B: the guild's live teams, A to Z.
  const live = answer?.status === "ok" ? [...answer.data.teams].sort((x, y) => x.name.localeCompare(y.name, "en", { sensitivity: "base" })) : [];
  const liveKey = live.map((t) => t.id).sort().join(",");
  // The teams as the panel drew them. If the guild's teams change while it's open, the picks reset and
  // say so, as on Discord: an unchecked team removed meanwhile must never turn a limit into "any team".
  const [drawn, setDrawn] = useState<{ key: string; teams: typeof live } | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [notice, setNotice] = useState<string>();
  useEffect(() => {
    if (!loaded) return;
    if (drawn === null) return setDrawn({ key: liveKey, teams: live });
    if (drawn.key !== liveKey) {
      setDrawn({ key: liveKey, teams: live });
      setPick(null);
      setNotice(T.teamsChanged);
    }
    // Only when the live teams change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, liveKey, drawn === null]);
  // The drawn teams, with today's names: a rename keeps the ids, so it needs no reset.
  const list = (drawn?.teams ?? live).map((t) => live.find((l) => l.id === t.id) ?? t);
  const ids = list.map((t) => t.id);
  const nameOf = (id: string) => list.find((t) => t.id === id)?.name ?? "";
  const current: Pick = pick ?? startPick(card.commitment, ids, siteFeatures().freelancers, card.lead !== null);
  const shownTeams = current.teams.filter((id) => ids.includes(id));
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<{ text: string; final: boolean }>();
  const placeName = useId();
  const teamName = useId();
  const lineId = useId();
  const hintId = useId();
  const firstChip = useRef<HTMLInputElement>(null);
  const free = current.place === "FREE_LANCER";
  const laterName = useId();
  const blockedId = useId();
  const whichId = useId();
  const firstTeam = useRef<HTMLInputElement>(null);
  // Pick now or Decide later shows only when the guild has teams; the boxes only under Pick now.
  // While several teams are switched off, a guild's one team needs no choosing: a Raider or Trial goes straight onto it.
  const oneTeam = !siteFeatures().multipleTeams && ids.length === 1 && !free;
  const showChoice = loaded && showsTeamChoice(ids) && !oneTeam;
  const showBoxes = showChoice && !(current.mode === "later");
  const ready = canApprove(current, ids);
  const all = ids.every((id) => shownTeams.includes(id));
  const line = free
    ? ids.length === 0
      ? T.noTeamsLine
      : (current.mode === "later")
        ? T.freelancerLaterLine
        : all
          ? T.anyTeamLine
          : T.someTeamsLine(shownTeams.map(nameOf))
    : !(current.mode === "later") && shownTeams[0]
      ? current.place === "TRIAL"
        ? T.joinsTrialLine(nameOf(shownTeams[0]), reviewDay(timezone))
        : T.joinsLine(nameOf(shownTeams[0]), T.place[current.place])
      : (current.mode === "later")
        ? T.tbdLine
        : T.pickATeam;

  const submit = async () => {
    // An empty or failed team list never sends "all", and teams that changed since they were drawn send nothing.
    if (!loaded || drawn === null || drawn.key !== liveKey) return;
    // Pick now with no team picked: nothing is sent; the team boxes take focus.
    if (!ready) return firstTeam.current?.focus();
    setBusy(true);
    // Check the teams once more before sending, in case a live update hasn't arrived yet.
    const fresh = await teams.refetch();
    const freshKey = fresh.data?.status === "ok" ? fresh.data.data.teams.map((t) => t.id).sort().join(",") : null;
    if (freshKey !== drawn.key) {
      setBusy(false);
      // The effect resets the picks when the new list renders; a failed fetch sends nothing either.
      if (freshKey === null) setRefusal({ text: T.unreachable, final: false });
      return;
    }
    const result = await approve(guildId, card, current.place, approvePayload(current, ids));
    setBusy(false);
    if (result.status === "signedOut") return control.signedOut();
    if (result.status === "ok") {
      const a = result.data;
      const review = a.reviewBy ? new Date(a.reviewBy).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: timezone }) : null;
      decided(queries, guildId);
      return done(T.approved(named, T.place[a.type], a.team?.name ?? null, review, a.ghost, a.limit ?? null));
    }
    if (result.status === "refused" && result.code === "team_removed") {
      // Back to the starting point with the teams as they are now.
      setPick(null);
      setDrawn(null);
      void queries.invalidateQueries({ queryKey: ["guild", guildId, "teams"] });
    }
    const words = refusalText(result) ?? T.refusal("bad_request");
    setRefusal({ text: words, final: result.status === "refused" && FINAL.has(result.code) });
  };

  return (
    <PanelFrame label={T.approve(first)} onClose={close}>
      <form
        className="flex flex-col gap-4"
        onChangeCapture={onTouch}
        onSubmit={(e) => {
          e.preventDefault();
          onTouch();
          void submit();
        }}
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm text-zinc-300">{T.placeLabel}</legend>
          {/* All three fit one row at 360px: a wrapped Freelancer box is what sank the class boxes. */}
          <div className="flex flex-wrap gap-1.5">
            {(siteFeatures().freelancers ? (["RAIDER", "TRIAL", "FREE_LANCER"] as const) : (["RAIDER", "TRIAL"] as const)).map((t) => (
              <Chip
                key={t}
                type="radio"
                name={placeName}
                inputRef={current.place === t ? firstChip : undefined}
                checked={current.place === t}
                onChange={() => setPick(setPlace(current, t, ids))}
                tight
                icon={t !== "FREE_LANCER"}
                label={
                  // A rank keeps its icon when selected; the fill shows the pick (UX), so all three still fit one row at 360 px.
                  t === "FREE_LANCER" ? (
                    T.place[t]
                  ) : (
                    <>
                      <span className={RANK_STYLE[t].words}>
                        <RankGlyph rank={t} size={14} />
                      </span>
                      {T.place[t]}
                    </>
                  )
                }
              />
            ))}
          </div>
        </fieldset>
        {showChoice && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm text-zinc-300">{T.teamLabel}</legend>
            <div className="flex flex-wrap gap-1.5">
              <Chip type="radio" name={laterName} checked={!(current.mode === "later")} onChange={() => setPick(setMode(current, "now", ids))} label={T.pickNow} />
              <Chip type="radio" name={laterName} checked={(current.mode === "later")} onChange={() => setPick(setMode(current, "later", ids))} label={T.decideLater} />
            </div>
            {showBoxes && (
            <div role="group" aria-labelledby={whichId} className="mt-2 flex flex-col gap-2 border-l-2 border-zinc-700 pl-3">
            <p id={whichId} className="text-sm text-muted">{free ? T.whichTeams : T.whichTeam}</p>
            <div className="flex flex-wrap gap-2">
              {list.map((t, i) => (
                <Chip
                  key={t.id}
                  inputRef={i === 0 ? firstTeam : undefined}
                  type={free ? "checkbox" : "radio"}
                  name={teamName}
                  checked={shownTeams.includes(t.id)}
                  onChange={() => setPick(pickTeam(current, t.id, ids))}
                  label={t.name}
                  describedBy={free && shownTeams.length === 1 && shownTeams[0] === t.id ? hintId : undefined}
                  dim={free && shownTeams.length === 1 && shownTeams[0] === t.id}
                />
              ))}
            </div>
            {free && shownTeams.length === 1 && (
              <p id={hintId} className="text-sm text-muted">
                {T.lastTeam}
              </p>
            )}
            </div>
            )}
          </fieldset>
        )}
        {notice && (
          <p role="status" className="text-amber-200">
            {notice}
          </p>
        )}
        {loaded ? (
          <p id={ready ? lineId : blockedId} className="text-indigo-200" aria-live="polite">
            {line}
          </p>
        ) : (
          <Loading />
        )}
        <SubmitRow
          busy={busy}
          refusal={refusal?.text}
          final={refusal?.final ?? false}
          submitLabel={T.approve(first)}
          onCancel={close}
          blockedBy={ready ? undefined : blockedId}
          disabled={gone}
          instead={decline}
        />
      </form>
    </PanelFrame>
  );
}

function DeclinePanel({
  guildId,
  card,
  first,
  named,
  close,
  done,
  control,
}: {
  guildId: string;
  card: RequestCard;
  first: string;
  named: string;
  close: () => void;
  done: (line: string) => void;
  control: GateControl;
}) {
  const queries = useQueryClient();
  const [reason, setReason] = useState("");
  const [askAgain, setAskAgain] = useState<"week" | "now">("week");
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<{ text: string; final: boolean }>();
  const reasonId = useId();
  const hintId = useId();
  const name = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => box.current?.focus(), []);
  const length = [...reason].length;

  const submit = async () => {
    setBusy(true);
    const result = await decline(guildId, card, reason, askAgain);
    setBusy(false);
    if (result.status === "signedOut") return control.signedOut();
    if (result.status === "ok") {
      decided(queries, guildId);
      return done(T.declined(named, result.data.askAgain === "now", result.data.ghost));
    }
    const words = refusalText(result) ?? T.refusal("bad_request");
    setRefusal({ text: words, final: result.status === "refused" && FINAL.has(result.code) });
  };

  return (
    <PanelFrame label={T.decline(first)} onClose={close} boxed>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="flex flex-col gap-1">
          <label htmlFor={reasonId} className="text-sm text-zinc-300">
            {T.reasonLabel}
          </label>
          <textarea
            ref={box}
            id={reasonId}
            aria-describedby={hintId}
            className="min-h-24 rounded-md border border-line-strong bg-zinc-900 p-3 text-zinc-100"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <p id={hintId} className="text-sm text-muted">
            {`${T.reasonHint} ${T.reasonCount(length, REASON_MAX)}`}
          </p>
        </div>
        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm text-zinc-300">{T.askAgainLabel}</legend>
          {(["week", "now"] as const).map((v) => (
            <label key={v} className={radioRowClass}>
              <input className={radioClass} type="radio" name={name} value={v} checked={askAgain === v} onChange={() => setAskAgain(v)} />
              {T.askAgain[v]}
            </label>
          ))}
        </fieldset>
        <SubmitRow busy={busy} refusal={refusal?.text} final={refusal?.final ?? false} submitLabel={T.decline(first)} onCancel={close} />
      </form>
    </PanelFrame>
  );
}

/** Copy link: this request's own address, to share with another officer. */
function CopyLink({ memberId }: { memberId: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard
      ?.writeText(`${window.location.origin}/requests/${memberId}`)
      .then(() => setCopied(true))
      .catch(() => undefined);
  };
  const label = copied ? T.copied : T.copyLink;
  return (
    <button type="button" className={`${secondaryClass} min-h-9 shrink-0 px-3 text-sm`} onClick={copy} aria-live="polite">
      {label}
    </button>
  );
}
