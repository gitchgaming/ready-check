import { useId, useState } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Gate, secondaryClass, type GateControl } from "../App.js";
import { UpdatedJustNow } from "../LiveUpdates.js";
import { PAGES } from "../pages.js";
import type { WizardStep } from "../router.js";
import { sendApi, type GuildSetup, type SetupChannel } from "../session.js";
import { text } from "../text.js";
import { getTeams } from "../roster/api.js";
import { getGuild, getNights } from "./api.js";
import { ChannelNotes } from "./ChannelNotes.js";
import { zoneShort } from "./RaidSteps.js";
import { useApiRefusal, useSetupChoice } from "./SetupPage.js";
import { Summary } from "./Wizard.js";

// Settings (the spec's Settings): the wizard's Done summary, one row per
// step with Edit opening that step, then the Discord posts card: each post's
// channel, whether it's posted, the amber notices, and Change channel.

const S = text.settings;

export function SettingsPage() {
  return <Gate wide open={(_person, control) => <Settings control={control} />} />;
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
  const team = teamList[0];
  const nights = useQuery({ queryKey: ["guild", guildId, "nights", team?.id], queryFn: () => getNights(team!.id), enabled: team !== undefined });
  const data: GuildSetup | undefined = guild.data?.status === "ok" ? guild.data.data : undefined;
  const header = (
    <header className="flex flex-col gap-1">
      {data && <p className="text-sm font-medium text-indigo-300">{data.guild.name}</p>}
      <h2 className="text-2xl font-semibold">{S.title}</h2>
      {guildId && <UpdatedJustNow guildId={guildId} />}
    </header>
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
  const edit = (step: WizardStep) => void navigate({ to: PAGES.setup, search: { guild: data.guild.id, step, from: "settings" } });
  const weekly = nights.data?.status === "ok" ? nights.data.data : undefined;
  const zone = weekly?.timezone ?? data.guild.timezone;
  return (
    <>
      {header}
      <div className="flex max-w-3xl flex-col gap-6">
        <Summary data={data} teams={teamList} weekly={weekly} zone={zoneShort(zone)} onEdit={edit} settings />
        <PostsCard data={data} onEdit={(step) => edit(step)} />
        <Link to={PAGES.setup} search={{ guild: data.guild.id, step: "guild" }} className="min-h-11 content-center self-start text-sm text-indigo-300 underline">
          {S.allSteps}
        </Link>
      </div>
    </>
  );
}

type PostRow = { key: string; label: string; channel: SetupChannel | null; posted: boolean; postedAt: string | null; join: boolean; repost?: string; step?: "posts" | "joins"; note?: string };

function PostsCard({ data, onEdit }: { data: GuildSetup; onEdit: (step: "posts" | "joins") => void }) {
  const id = useId();
  const firstSchedule = data.posts.teams.find((t) => t.channel)?.channel ?? null;
  const rows: PostRow[] = [
    ...data.posts.teams.map((t) => ({
      key: t.id,
      label: S.schedule(t.name),
      channel: t.channel,
      posted: t.posted,
      postedAt: t.postedAt,
      join: false,
      repost: `/api/teams/${encodeURIComponent(t.id)}/schedule-post/repost`,
      step: "posts" as const,
    })),
    // Lineup posts go under the schedule post, so they follow its channel: nothing to change here.
    { key: "lineups", label: S.lineups, channel: firstSchedule, posted: false, postedAt: null, join: false, note: S.lineupsNote },
    {
      key: "join",
      label: S.join,
      channel: data.posts.join.channel,
      posted: data.posts.join.posted,
      postedAt: data.posts.join.postedAt,
      join: true,
      repost: `/api/guilds/${encodeURIComponent(data.guild.id)}/join-post/repost`,
      step: "posts",
    },
    // Each join request's post, in the officer channel: no Repost (each request posts once).
    { key: "requests", label: S.requests, channel: data.settings.channel, posted: false, postedAt: null, join: false, step: "joins", note: S.requestsNote },
  ];
  return (
    <section className="flex flex-col rounded-xl border border-line bg-surface" aria-labelledby={`${id}-h`}>
      <div className="flex flex-col gap-1 border-b border-line p-4">
        <h3 id={`${id}-h`} className="text-[15px] font-semibold">
          {S.posts}
        </h3>
        <p className="text-sm text-muted">{S.postsIntro}</p>
      </div>
      <ul className="flex flex-col divide-y divide-line">
        {rows.map((row) => (
          <li key={row.key} className="flex flex-wrap items-start gap-x-4 gap-y-2 p-4">
            <div className="flex min-w-0 grow flex-col gap-1">
              <p className="font-medium">{row.label}</p>
              <p className={row.channel ? "text-zinc-100" : "text-muted"}>{row.channel ? (row.channel.name ? `#${row.channel.name}` : text.wizard.posts.gone) : S.notPosted}</p>
              {row.channel?.name && row.repost && <ChannelNotes channel={row.channel} posted={row.posted} join={row.join} />}
              {row.note && <p className="text-sm text-muted">{row.note}</p>}
              {row.postedAt && <p className="text-sm text-muted">{S.lastPosted(ago(row.postedAt))}</p>}
            </div>
            {row.step && (
              <div className="flex flex-wrap gap-2">
                <button type="button" className={secondaryClass} onClick={() => onEdit(row.step!)} aria-label={`${row.channel ? S.changeChannel : S.choose}: ${row.label}`}>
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
      <button type="button" className={secondaryClass} aria-label={`${S.repost}: ${label}`} disabled={state === "busy"} onClick={() => void send()}>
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
