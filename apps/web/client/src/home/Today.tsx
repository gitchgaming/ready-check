import { useId, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { buttonClass, secondaryClass } from "../App.js";
import { PageHeader } from "../components/PageHeader.js";
import { RankMark } from "../components/RankBadge.js";
import { UpdatedJustNow } from "../LiveUpdates.js";
import { useSetupBanner } from "../SetupBanner.js";
import { PAGES } from "../pages.js";
import { siteFeatures, type HomeToday, type HomeWarning, type Person } from "../session.js";
import { text } from "../text.js";
import { dayOf, fromNow, type PageNight } from "../schedule/api.js";
import { MyNightRow, toggleMine } from "../schedule/MyNights.js";
import { RaidTile, Range, Tag, ToastLine, raidTitle, useToast, type Toast } from "../schedule/parts.js";
import { InlineProblem, SavedFlash } from "../components/Saved.js";
import type { WizardStep } from "../router.js";

// Home (the spec's Home): the greeting with the guild and team, the Next
// night card, Needs you for officers, then Your next nights. Desktop is two
// columns, 7 to 5, with Needs you on the right; a phone is one column in
// that order.

const T = text.today;
const N = text.night;

const FIX_STEP: Record<HomeWarning, WizardStep> = {
  no_officer_channel: "joins",
  officer_channel_perms: "joins",
  join_post_hidden: "posts",
  join_post_perms: "posts",
  schedule_post_perms: "posts",
};

const card = "flex flex-col gap-4 rounded-[14px] border border-line bg-surface p-5";
const cardHead = "border-b border-line pb-3 text-[15px] font-semibold";
/** A card that's a list: its heading and rows run to the edges (Your next nights, Needs you). */
const listCard = "flex flex-col rounded-[14px] border border-line bg-surface";
const listHead = "border-b border-line px-4 py-3.5 text-[15px] font-semibold";



export function Today({ person, today }: { person: Person; today: HomeToday }) {
  const queries = useQueryClient();
  const [toast, setToast] = useToast();
  const zone = today.timezone;
  const refetch = () => queries.invalidateQueries({ queryKey: ["home"] });
  const onToggle = async (night: PageNight) => {
    const done = await toggleMine(night, zone);
    await refetch();
    if (!done) return setToast({ words: text.me.refusal.failed, tone: "problem", quiet: "next" });
    // The button is the confirmation: no Undo, "Saved ✓" on the card (UX, 2026-12-30).
    setToast({ words: done.words, tone: "done", quiet: "next" });
  };
  const needs = today.needs && <NeedsYou guildId={today.guild.id} needs={today.needs} />;
  return (
    <>
      <PageHeader eyebrow={T.where(today.guild.name, today.team?.name ?? null)} title={<>{T.greeting(new Date().getHours(), person.displayName)}{today.rank && <RankMark rank={today.rank} large />}</>} intro={<UpdatedJustNow guildId={today.guild.id} />} />
      {/* One column on a phone in the spec's order; from 1024 px, 7 to 5 with Needs you on the right. */}
      {/* With nothing in Needs you (a raider), one column at the full width. */}
      <div className={`flex flex-col gap-5 ${needs ? "lg:grid lg:grid-cols-12 lg:items-start" : ""}`}>
        <div className="min-w-0 lg:col-span-7">
          <NextNight today={today} onToggle={(n) => void onToggle(n)} saved={toast?.quiet === "next" ? toast : undefined} />
        </div>
        {needs && <div className="min-w-0 lg:col-span-5 lg:col-start-8 lg:row-span-2 lg:row-start-1">{needs}</div>}
        <div className="min-w-0 lg:col-span-7">
          <section className={listCard} aria-label={T.yourNights}>
            <h3 className={listHead}>{T.yourNights}</h3>
            {!today.onTeam && <p className="px-4 py-3 text-sm text-muted">{T.notOnTeam}</p>}
            {today.onTeam && !today.mine.length && <p className="px-4 py-3 text-sm text-muted">{T.noYourNights}</p>}
            {today.mine.length !== 0 && (
              <ul className="px-4">
                {today.mine.map((n) => (
                  <MyNightRow key={n.id} night={n} zone={zone} />
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
      <ToastLine toast={toast} onClose={() => setToast(undefined)} />
    </>
  );
}

function NextNight({ today, onToggle, saved }: { today: HomeToday; onToggle: (night: PageNight) => void; saved?: Toast | undefined }) {
  const id = useId();
  const night = today.next;
  const zone = today.timezone;
  if (!night)
    return (
      <section className={card} aria-labelledby={`${id}-h`}>
        <h3 id={`${id}-h`} className={cardHead}>
          {T.nextNight}
        </h3>
        <p className="py-3 text-sm text-muted">{T.noNext}</p>
        {today.needs && today.team && (
          <div>
            <Link to={PAGES.schedule} search={{ team: today.team.id }} className={secondaryClass}>
              {T.addNights}
            </Link>
          </div>
        )}
      </section>
    );
  const off = night.kind === "OFF_NIGHT";
  const mine = night.mine;
  const canChange = mine !== null && !night.cancelled && !night.started && night.raids.some((r) => !r.cancelled);
  const action = off ? (mine?.signedUp ? N.mine.cancelSignUp : N.mine.signUp) : mine?.out ? N.mine.imIn : T.callMeOut;
  const stats = off ? [[T.statUp, night.counts.signedUp]] : [[T.statIn, night.counts.in], [T.statOut, night.counts.out]];
  return (
    <section className={card} aria-labelledby={`${id}-h`}>
      <div className="flex flex-col gap-0.5">
        <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
          <span>{T.nextNightWhen(fromNow(night.startsAt))}</span>
          {off && <Tag tone="off">{text.schedule.offNightTag}</Tag>}
          {night.cancelled && <Tag tone="warn">{text.schedule.cancelledTag}</Tag>}
          <span className="ml-auto">
            <SavedFlash when={saved?.tone === "done" ? saved : undefined} />
          </span>
        </p>
        <h3 id={`${id}-h`} className="text-xl font-bold">
          {dayOf(night.startsAt, zone)} · <Range startsAt={night.startsAt} endsAt={night.endsAt} zone={zone} />
        </h3>
      </div>
      {night.raids.length > 0 && (
        <ul className="flex flex-col gap-3">
          {night.raids.map((r) => (
            <li key={r.id} className="flex items-center gap-3">
              <RaidTile raid={r} />
              <span className="flex flex-col">
                <span className="font-semibold">
                  {raidTitle(r)}
                  <span className="sr-only"> ({r.size})</span>
                </span>
                <span className="text-[13px] text-muted">{T.players(r.size)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <dl className="grid grid-cols-2 gap-2">
        {stats.map(([label, n]) => (
          <div key={label} className="flex flex-col-reverse rounded-[10px] bg-ground p-3">
            <dt className="text-[13px] text-muted">{label}</dt>
            <dd className="text-2xl font-semibold">{n}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-2.5">
        <Link to={PAGES.night} search={{ id: night.id }} className={buttonClass}>
          {T.openNight}
        </Link>
        {canChange && (
          <button type="button" className={secondaryClass} onClick={() => onToggle(night)}>
            {action}
          </button>
        )}
      </div>
      <InlineProblem words={saved?.tone === "problem" ? saved.words : undefined} />
    </section>
  );
}

function NeedsYou({ guildId, needs }: { guildId: string; needs: NonNullable<HomeToday["needs"]> }) {
  const id = useId();
  const freelancers = siteFeatures().freelancers ? needs.freelancersWithNoTeam : 0;
  // While the setup banner is up, it says what No officer channel would (UX).
  const banner = useSetupBanner(guildId);
  const warnings = banner ? needs.warnings.filter((w) => w !== "no_officer_channel") : needs.warnings;
  const nothing = needs.waiting === 0 && needs.trialsDue === 0 && freelancers === 0 && warnings.length === 0;
  return (
    <section className={listCard} aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`} className={listHead}>
        {T.needsYou}
      </h3>
      {nothing ? (
        <p className="flex items-center gap-2 px-4 py-3 text-green-300">
          <span aria-hidden="true">✓</span> {T.nothing}
        </p>
      ) : (
        <ul>
          {needs.waiting > 0 && (
            <Need title={T.waiting(needs.waiting)} sub={needs.oldestWaitingSince ? T.oldest(fromNow(needs.oldestWaitingSince)) : undefined}>
              <Link to={PAGES.requests} search={{ guild: guildId }} className={needButton}>
                {T.review}
              </Link>
            </Need>
          )}
          {needs.trialsDue > 0 && (
            <Need
              title={T.trialsDue(needs.trialsDue)}
              sub={needs.trialsDueNames.length !== 0 ? T.trialsNamed(needs.trialsDueNames.slice(0, 5).join(", "), needs.trialsDue - Math.min(5, needs.trialsDueNames.length)) : undefined}
            >
              <Link to={PAGES.roster} search={{ guild: guildId }} className={needButton}>
                {T.rosterLink}
              </Link>
            </Need>
          )}
          {freelancers > 0 && (
            <Need title={T.freelancers(freelancers)}>
              <Link to={PAGES.roster} search={{ guild: guildId }} className={needButton}>
                {T.pickTeams}
              </Link>
            </Need>
          )}
          {warnings.map((w) => (
            <Need key={w} title={T.warning[w]} sub={T.warningSub[w]} warn>
              <Link to={PAGES.setup} search={{ guild: guildId, step: FIX_STEP[w] }} className={needButton}>
                {T.fix}
              </Link>
            </Need>
          ))}
        </ul>
      )}
    </section>
  );
}

const needButton = "inline-flex min-h-11 shrink-0 items-center rounded-lg border border-line-strong px-3 text-sm whitespace-nowrap text-zinc-100 hover:bg-zinc-800";

/** One Needs you row: a dot (amber for a warning, which also says so in words), the title and line, and its one action. */
function Need({ title, sub, warn = false, children }: { title: string; sub?: string; warn?: boolean; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3 border-t border-line px-4 py-3 first:border-t-0">
      <span className={`size-2.5 shrink-0 rounded-full ${warn ? "bg-amber-500" : "bg-indigo-400"}`} aria-hidden="true" />
      <span className="flex min-w-0 grow flex-col">
        <span className="font-medium">{title}</span>
        {sub && <span className="text-[13px] text-muted">{sub}</span>}
      </span>
      {children}
    </li>
  );
}
