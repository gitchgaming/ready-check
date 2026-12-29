import { useId } from "react";
import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { buttonClass, secondaryClass } from "../App.js";
import { UpdatedJustNow } from "../LiveUpdates.js";
import { PAGES } from "../pages.js";
import { siteFeatures, type HomeToday, type HomeWarning, type Person } from "../session.js";
import { text } from "../text.js";
import { dayOf, type PageNight } from "../schedule/api.js";
import { MyNightRow, toggleMine } from "../schedule/MyNights.js";
import { RaidTile, Range, Tag, ToastLine, raidLabel, useToast } from "../schedule/parts.js";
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

const card = "flex flex-col rounded-xl border border-line bg-surface p-4";
const cardHead = "border-b border-line pb-3 text-[15px] font-semibold";

/** "in a day", "in 3 hours", from now. */
function fromNow(iso: string): string {
  const minutes = (new Date(iso).getTime() - Date.now()) / 60_000;
  const words = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });
  if (Math.abs(minutes) < 60) return words.format(Math.round(minutes), "minute");
  if (Math.abs(minutes) < 24 * 60) return words.format(Math.round(minutes / 60), "hour");
  return words.format(Math.round(minutes / (24 * 60)), "day");
}

export function Today({ person, today }: { person: Person; today: HomeToday }) {
  const queries = useQueryClient();
  const [toast, setToast] = useToast();
  const zone = today.timezone;
  const refetch = () => queries.invalidateQueries({ queryKey: ["home"] });
  const onToggle = async (night: PageNight) => {
    const done = await toggleMine(night);
    await refetch();
    if (!done) return setToast({ words: text.me.refusal.failed, tone: "problem" });
    setToast({
      words: done.words,
      tone: "done",
      undo: () => {
        setToast(undefined);
        void done.undo().then(refetch);
      },
    });
  };
  const needs = today.needs && <NeedsYou guildId={today.guild.id} needs={today.needs} />;
  return (
    <>
      <header className="flex flex-col gap-1">
        <h2 className="text-2xl font-semibold">{T.greeting(new Date().getHours(), person.displayName)}</h2>
        <p className="text-sm text-muted">{T.where(today.guild.name, today.team?.name ?? null)}</p>
        <UpdatedJustNow guildId={today.guild.id} />
      </header>
      {/* One column on a phone in the spec's order; from 1024 px, 7 to 5 with Needs you on the right. */}
      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-12 lg:items-start">
        <div className="min-w-0 lg:col-span-7">
          <NextNight today={today} onToggle={(n) => void onToggle(n)} />
        </div>
        {needs && <div className="min-w-0 lg:col-span-5 lg:col-start-8 lg:row-span-2 lg:row-start-1">{needs}</div>}
        <div className="min-w-0 lg:col-span-7">
          <section className={card} aria-label={T.yourNights}>
            <h3 className={cardHead}>{T.yourNights}</h3>
            {!today.onTeam && <p className="py-3 text-sm text-muted">{T.notOnTeam}</p>}
            {today.onTeam && !today.mine.length && <p className="py-3 text-sm text-muted">{T.noYourNights}</p>}
            {today.mine.length !== 0 && (
              <ul>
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

function NextNight({ today, onToggle }: { today: HomeToday; onToggle: (night: PageNight) => void }) {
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
  const canChange = mine !== null && !night.cancelled && !night.started && night.raids.length > 0;
  const action = off ? (mine?.signedUp ? N.mine.cancelSignUp : N.mine.signUp) : mine?.out ? N.mine.imIn : T.callMeOut;
  return (
    <section className={card} aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`} className={cardHead}>
        {T.nextNight}
      </h3>
      <div className="flex flex-col gap-1 py-3">
        <p className="text-lg font-semibold">
          {dayOf(night.startsAt, zone)} · <Range startsAt={night.startsAt} endsAt={night.endsAt} zone={zone} />
        </p>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <span>{fromNow(night.startsAt)}</span>
          {off && <Tag tone="off">{text.schedule.offNightTag}</Tag>}
          {night.cancelled && <Tag tone="warn">{text.schedule.cancelledTag}</Tag>}
        </p>
      </div>
      {night.raids.length > 0 && (
        <ul className="flex flex-col gap-2 border-t border-line py-3">
          {night.raids.map((r) => (
            <li key={r.id} className="flex items-center gap-3">
              <RaidTile raid={r} small />
              <span className="font-medium">{raidLabel(r)}</span>
            </li>
          ))}
        </ul>
      )}
      <dl className="grid grid-cols-2 gap-3 border-t border-line py-3">
        {off ? (
          <div className="flex flex-col">
            <dt className="text-sm text-muted">{T.statUp}</dt>
            <dd className="text-2xl font-semibold text-green-300">{night.counts.signedUp}</dd>
          </div>
        ) : (
          <>
            <div className="flex flex-col">
              <dt className="text-sm text-muted">{T.statIn}</dt>
              <dd className="text-2xl font-semibold text-green-300">{night.counts.in}</dd>
            </div>
            <div className="flex flex-col">
              <dt className="text-sm text-muted">{T.statOut}</dt>
              <dd className="text-2xl font-semibold text-amber-200">{night.counts.out}</dd>
            </div>
          </>
        )}
      </dl>
      <div className="flex flex-wrap gap-2 border-t border-line pt-3">
        <Link to={PAGES.night} search={{ id: night.id }} className={buttonClass}>
          {T.openNight}
        </Link>
        {canChange && (
          <button type="button" className={secondaryClass} onClick={() => onToggle(night)}>
            {action}
          </button>
        )}
      </div>
    </section>
  );
}

function NeedsYou({ guildId, needs }: { guildId: string; needs: NonNullable<HomeToday["needs"]> }) {
  const id = useId();
  const freelancers = siteFeatures().freelancers ? needs.freelancersWithNoTeam : 0;
  const nothing = needs.waiting === 0 && needs.trialsDue === 0 && freelancers === 0 && needs.warnings.length === 0;
  const row = "flex flex-wrap items-center justify-between gap-3 border-t border-line py-3 first:border-t-0";
  return (
    <section className={card} aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`} className={cardHead}>
        {T.needsYou}
      </h3>
      {nothing ? (
        <p className="flex items-center gap-2 py-3 text-green-300">
          <span aria-hidden="true">✓</span> {T.nothing}
        </p>
      ) : (
        <ul>
          {needs.waiting > 0 && (
            <li className={row}>
              <span className="flex flex-col">
                <span>{T.waiting(needs.waiting)}</span>
                {needs.oldestWaitingSince && <span className="text-sm text-muted">{T.oldest(fromNow(needs.oldestWaitingSince))}</span>}
              </span>
              <Link to={PAGES.requests} search={{ guild: guildId }} className={secondaryClass}>
                {T.review}
              </Link>
            </li>
          )}
          {needs.trialsDue > 0 && (
            <li className={row}>
              <span className="flex flex-col">
                <span>{T.trialsDue(needs.trialsDue)}</span>
                {needs.trialsDueNames.length !== 0 && <span className="text-sm text-muted">{T.trialsNamed(needs.trialsDueNames.slice(0, 5).join(", "), needs.trialsDue - Math.min(5, needs.trialsDueNames.length))}</span>}
              </span>
              <Link to={PAGES.roster} search={{ guild: guildId }} className={secondaryClass}>
                {T.rosterLink}
              </Link>
            </li>
          )}
          {freelancers > 0 && (
            <li className={row}>
              <span>{T.freelancers(freelancers)}</span>
              <Link to={PAGES.roster} search={{ guild: guildId }} className={secondaryClass}>
                {T.pickTeams}
              </Link>
            </li>
          )}
          {needs.warnings.map((w) => (
            <li key={w} className={row}>
              <span className="text-amber-200">{T.warning[w]}</span>
              <Link to={PAGES.setup} search={{ guild: guildId, step: FIX_STEP[w] }} className={secondaryClass}>
                {T.fix}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
