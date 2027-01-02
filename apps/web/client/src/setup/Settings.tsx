import { useId, useState } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { InlineProblem, SavedFlash } from "../components/Saved.js";
import { Gate, secondaryClass, type GateControl } from "../App.js";
import { UpdatedJustNow } from "../LiveUpdates.js";
import { useSetupBanner } from "../SetupBanner.js";
import { PAGES } from "../pages.js";
import type { WizardStep } from "../router.js";
import { sendApi, siteFeatures, type GuildSetup, type SetupChannel } from "../session.js";
import { text } from "../text.js";
import { getTeams } from "../roster/api.js";
import { getGuild, getNights } from "./api.js";
import { ChannelNotes } from "./ChannelNotes.js";
import { PageHeader } from "../components/PageHeader.js";
import { zoneShort } from "./RaidSteps.js";
import { useApiRefusal, useSetupChoice } from "./SetupPage.js";
import { Summary } from "./Wizard.js";

// Settings (the spec's Settings): the wizard's Done summary, one row per
// step with Edit opening that step, then the Discord posts card: each post's
// channel, whether it's posted, the amber notices, and Change channel.

const S = text.settings;

export function SettingsPage() {
  return <Gate narrow open={(_person, control) => <Settings control={control} />} />;
}

function Settings({ control }: { control: GateControl }) {
  const search = useSearch({ from: "/settings" });
  const navigate = useNavigate();
  const { setup, guildChoice } = useSetupChoice(search.guild);
  useApiRefusal(setup.data, control);
  const guildId = guildChoice?.id;
  const guild = useQuery({ queryKey: ["guild", guildId], queryFn: () => getGuild(guildId!), enabled: guildId !== undefined });
  const teams = useQuery({ queryKey: ["guild", guildId, "teams"], queryFn: () => getTeams(guildId!), enabled: guildId !== undefined });
  const teamList = teams.data?.status === "ok" ? [...teams.data.data.teams].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" })) : [];
  // Every team's weekly nights, a row each (QA: only the first team's showed).
  const nights = useQueries({
    queries: teamList.map((t) => ({ queryKey: ["guild", guildId, "nights", t.id], queryFn: () => getNights(t.id) })),
  });
  const teamNights = teamList.map((t, i) => {
    const got = nights[i]?.data;
    return { team: t, weekly: got?.status === "ok" ? got.data : undefined };
  });
  const data: GuildSetup | undefined = guild.data?.status === "ok" ? guild.data.data : undefined;
  // The wizard's way in (UX): the setup banner while setup is unfinished; after that, a header
  // button, for whoever may change at least one step. With no step it carries on where setup
  // stopped: the first required step not saved, else Done (owner, 2026-12-30).
  const banner = useSetupBanner(guildId);
  const canChange = !!data && Object.values(data.can).some(Boolean);
  const wizard = data && canChange && !banner && (
    <Link to={PAGES.setup} search={{ guild: data.guild.id }} className={`${secondaryClass} justify-center max-sm:w-full`}>
      {S.wizardButton}
    </Link>
  );
  const header = (
    <PageHeader
      eyebrow={data?.guild.name}
      title={S.title}
      actions={wizard || undefined}
      intro={
        <>
          <p>{S.intro}</p>
          {guildId && <UpdatedJustNow guildId={guildId} />}
        </>
      }
    />
  );
  // No menu leads a raider here, only the address.
  if (setup.data?.status === "ok" && setup.data.data.servers.length === 0)
    return (
      <>
        <PageHeader title={S.title} intro={<p>{S.officersOnly}</p>} />
        <Link to={PAGES.home} className={`${secondaryClass} self-start`}>
          {text.backHome}
        </Link>
      </>
    );
  if (setup.data && !guildChoice)
    return (
      <>
        {header}
        <p className="text-zinc-300">{S.pickGuild}</p>
        <Link to={PAGES.setup} className={`${secondaryClass} self-start`}>
          {S.toSetup}
        </Link>
      </>
    );
  if (!data)
    return (
      <>
        {header}
        <p className="text-sm text-muted" role="status">
          {guild.data && guild.data.status !== "ok" ? text.unreachable : text.loading}
        </p>
      </>
    );
  const edit = (step: WizardStep, team?: string) =>
    void navigate({ to: PAGES.setup, search: { guild: data.guild.id, step, ...(team ? { team } : {}), from: "settings" } });
  const weekly = teamNights[0]?.weekly;
  const zone = weekly?.timezone ?? data.guild.timezone;
  return (
    <>
      {header}
      <div className="flex flex-col gap-5">
        <Summary data={data} teams={teamList} weekly={weekly} teamNights={teamNights} zone={zoneShort(zone)} onEdit={edit} settings />
        <PostsCard data={data} onEdit={(step) => edit(step)} />
        {siteFeatures().raidersOnSite && <RaidersCard data={data} />}
      </div>
    </>
  );
}

type PostRow = { key: string; label: string; channel: SetupChannel | null; posted: boolean; postedAt: string | null; join: boolean; repost?: string; step?: "posts" | "joins"; note?: string };

function PostsCard({ data, onEdit }: { data: GuildSetup; onEdit: (step: "posts" | "joins") => void }) {
  const id = useId();
  const rows: PostRow[] = [
    ...data.posts.teams.map((t) => ({
      key: t.id,
      label: data.posts.teams.length > 1 ? S.schedule(t.name) : S.scheduleOne,
      note: S.scheduleNote,
      channel: t.channel,
      posted: t.posted,
      postedAt: t.postedAt,
      join: false,
      repost: `/api/teams/${encodeURIComponent(t.id)}/schedule-post/repost`,
      step: "posts" as const,
    })),
    {
      key: "join",
      label: S.join,
      channel: data.posts.join.channel,
      posted: data.posts.join.posted,
      postedAt: data.posts.join.postedAt,
      join: true,
      note: S.joinNote,
      repost: `/api/guilds/${encodeURIComponent(data.guild.id)}/join-post/repost`,
      step: "posts",
    },
    // Each join request's post, in the officer channel: no Repost (each request posts once).
    { key: "requests", label: S.requests, channel: data.settings.channel, posted: false, postedAt: null, join: false, step: "joins", note: S.requestsNote },
  ];
  return (
    <section className="flex flex-col rounded-[14px] border border-line bg-surface" aria-labelledby={`${id}-h`}>
      <div className="flex flex-col gap-0.5 border-b border-line px-4 py-3.5">
        <h3 id={`${id}-h`} className="text-[15px] font-semibold">
          {S.posts}
        </h3>
      </div>
      <ul className="flex flex-col divide-y divide-line">
        {rows.map((row) => (
          <li key={row.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
            <div className="flex min-w-0 grow flex-col gap-0.5">
              <p className="font-medium">{row.label}</p>
              <p className="text-[13px] text-muted">
                {[row.channel ? (row.channel.name ? `#${row.channel.name}` : text.wizard.posts.gone) : S.notPosted, row.note, row.postedAt ? S.lastPosted(ago(row.postedAt)) : null]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {row.channel?.name && row.repost && <ChannelNotes channel={row.channel} posted={row.posted} join={row.join} />}
            </div>
            {row.step && (
              <div className="flex flex-wrap gap-2">
                <button type="button" className={`${secondaryClass} px-3 text-sm`} onClick={() => onEdit(row.step!)} aria-label={`${row.channel ? S.changeChannel : S.choose}: ${row.label}`}>
                  {row.channel ? S.changeChannel : S.choose}
                </button>
                {row.posted && row.repost && <Repost label={row.label} path={row.repost} />}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Raiders on the website (UX's board "Settings: Raiders on the website"): one
 * switch that saves at once, "Saved ✓" and no Undo. Shown only where the
 * deployment lets raiders on the site at all; read-only for whoever can't
 * change it (guild.raiderSignIn).
 */
function RaidersCard({ data }: { data: GuildSetup }) {
  const R = S.raiders;
  const id = useId();
  const client = useQueryClient();
  const [on, setOn] = useState(data.settings.raidersSignIn);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ words: string }>();
  const [problem, setProblem] = useState<string>();
  const shown = busy ? on : data.settings.raidersSignIn;
  const can = data.can.raiderSignIn;
  const flip = async () => {
    const next = !shown;
    setOn(next);
    setBusy(true);
    setProblem(undefined);
    const sent = await sendApi("PUT", `/api/guilds/${encodeURIComponent(data.guild.id)}/raider-sign-in`, { on: next });
    await client.invalidateQueries({ queryKey: ["guild", data.guild.id] });
    setBusy(false);
    if (sent.status === "ok") setSaved({ words: next ? R.savedOn : R.savedOff });
    else setProblem(R.failed);
  };
  return (
    <section className="flex items-start gap-4 rounded-[14px] border border-line bg-surface px-4 py-3.5" aria-labelledby={`${id}-h`}>
      <div className="flex grow flex-col gap-0.5">
        <h3 id={`${id}-h`} className="flex items-baseline justify-between gap-3 text-[15px] font-semibold">
          {R.title}
          <SavedFlash when={saved} />
        </h3>
        <p id={`${id}-d`} className="text-[13px] text-muted">
          {shown ? R.on : R.off}
        </p>
        {!can && <p className="text-[13px] text-muted">{R.readOnly}</p>}
        <p className="sr-only" role="status">
          {saved?.words}
        </p>
        <InlineProblem words={problem} />
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={shown}
        aria-label={R.toggle}
        aria-describedby={`${id}-d`}
        disabled={!can || busy}
        onClick={() => void flip()}
        className="grid h-11 w-13 shrink-0 cursor-pointer items-center disabled:cursor-not-allowed disabled:opacity-60"
      >
        <span className={`flex h-7.5 w-13 items-center rounded-full p-[3px] ${shown ? "justify-end bg-indigo-600" : "justify-start bg-zinc-600"}`}>
          <span className="h-6 w-6 rounded-full bg-zinc-50" />
        </span>
      </button>
    </section>
  );
}

/** "2 hours ago". */
function ago(iso: string): string {
  const minutes = Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
  const words = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });
  if (Math.abs(minutes) < 60) return words.format(minutes, "minute");
  if (Math.abs(minutes) < 24 * 60) return words.format(Math.round(minutes / 60), "hour");
  return words.format(Math.round(minutes / (24 * 60)), "day");
}

/** Repost: the old message goes, and the bot posts a new one at the bottom of the channel. */
function Repost({ label, path }: { label: string; path: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "failed">("idle");
  const send = async () => {
    setState("busy");
    const sent = await sendApi("POST", path, {});
    setState(sent.status === "ok" ? "done" : "failed");
  };
  return (
    <>
      <button type="button" className={`${secondaryClass} px-3 text-sm`} aria-label={`${S.repost}: ${label}`} disabled={state === "busy"} onClick={() => void send()}>
        {state === "busy" ? S.reposting : S.repost}
      </button>
      {(state === "done" || state === "failed") && (
        <p className={`basis-full text-sm ${state === "done" ? "text-green-300" : "text-amber-200"}`} role="status">
          {state === "done" ? S.reposted : S.repostFailed}
        </p>
      )}
    </>
  );
}
