import { useState, type ReactNode } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { buttonClass, secondaryClass, type GateControl } from "../App.js";
import { PAGES } from "../pages.js";
import { WIZARD_STEPS, type WizardStep } from "../router.js";
import type { GuildSetup, Person } from "../session.js";
import { text } from "../text.js";
import { zoneLabel } from "../timezones.js";
import { getTeams, type TeamSummary } from "../roster/api.js";
import { getGuild, getNights, type WeeklyNights } from "./api.js";
import { GuildStep, WIZARD_GUILD_FORM } from "./GuildStep.js";
import { JoinSettings } from "./JoinSettings.js";
import { PostsStep } from "./PostsStep.js";
import { NightsStep, RaidsStep, nightName, zoneShort } from "./RaidSteps.js";
import { InWizard, Select, Step } from "./parts.js";
import { GuildRoles } from "./RoleSteps.js";
import { LockedOut, Notice, ServerPicker, ToastBar, useApiRefusal, useSetupChoice, useSetupState } from "./SetupPage.js";
import { Teams } from "./Teams.js";

// The setup wizard (the owner's mockup): one step at a time, from the guild
// to its roles, team and join requests, then the optional raid nights and
// raids, then a summary. Each step is the setup page's own part, so every
// rule and every save is the same; the wizard only orders them. The step
// is in the link (?step=), so a reload or a shared link opens the same one.

const W = text.wizard;
const OPTIONAL: ReadonlySet<WizardStep> = new Set(["posts", "nights", "raids"]);

/** The team the raid steps work on: the one in the link, else the first A to Z. */
function pickTeam(teams: TeamSummary[], fromLink: string | undefined): TeamSummary | undefined {
  const sorted = [...teams].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  return sorted.find((t) => t.id === fromLink) ?? sorted[0];
}

export function Wizard({ person, control }: { person: Person; control: GateControl }) {
  const search = useSearch({ from: "/setup" });
  const navigate = useNavigate();
  const state = useSetupState(control);
  const { settle, undoWith, toast, setToast, notice, setNotice, lockedOut, setLockedOut } = state;
  const { setup, server, guildChoice, setServerId, setGuildId } = useSetupChoice(search.guild);
  const guildId = guildChoice?.id;
  const guild = useQuery({ queryKey: ["guild", guildId], queryFn: () => getGuild(guildId!), enabled: guildId !== undefined });
  const teams = useQuery({ queryKey: ["guild", guildId, "teams"], queryFn: () => getTeams(guildId!), enabled: guildId !== undefined });
  const data: GuildSetup | undefined = guild.data?.status === "ok" ? guild.data.data : undefined;
  const teamList = teams.data?.status === "ok" ? teams.data.data.teams : [];
  const team = pickTeam(teamList, search.team);
  const nights = useQuery({ queryKey: ["guild", guildId, "nights", team?.id], queryFn: () => getNights(team!.id), enabled: team !== undefined });
  const weekly: WeeklyNights | undefined = nights.data?.status === "ok" ? nights.data.data : undefined;
  const [blocked, setBlocked] = useState<string>();

  useApiRefusal(setup.data, control);
  if (lockedOut) return <LockedOut />;

  const step: WizardStep = search.step ?? "guild";
  const index = WIZARD_STEPS.indexOf(step);
  const raidCount = weekly?.nights.reduce((n, night) => n + night.raids.length, 0) ?? 0;
  const done: Record<WizardStep, boolean> = {
    guild: !!data,
    roles: !!data && data.mappings.leader.length + data.mappings.officer.length > 0,
    team: teamList.length > 0,
    joins: !!data?.settings.channel,
    posts: !!data && (data.posts.join.channel !== null || data.posts.teams.some((t) => t.channel !== null)),
    nights: !!weekly?.nights.length,
    raids: raidCount > 0,
    done: false,
  };
  /** Why a step can't be opened yet: the guild comes first, and the raid steps need a team. */
  const needs = (s: WizardStep): string | undefined => {
    const at = WIZARD_STEPS.indexOf(s);
    // Only once the guild and its teams have loaded, so a quick tap isn't refused for what's still coming.
    if (at > 0 && (guildId === undefined || (guild.data !== undefined && !data))) return W.needsGuild;
    if (at > WIZARD_STEPS.indexOf("team") && teams.data?.status === "ok" && teamList.length === 0) return W.needsTeam;
    return undefined;
  };
  const go = (s: WizardStep) => {
    const why = needs(s);
    if (why) {
      setBlocked(why);
      return;
    }
    setBlocked(undefined);
    setNotice(undefined);
    setToast(undefined);
    void navigate({ to: PAGES.setup, search: { ...search, ...(guildId ? { guild: guildId } : {}), step: s } });
    window.scrollTo({ top: 0 });
  };
  const zone = weekly?.timezone ?? data?.guild.timezone;
  const zoneName = zone ? zoneShort(zone) : "";
  const teamName = team?.name ?? "";

  const sub: Record<WizardStep, string> = {
    guild: data ? W.sub.guild(data.guild.name, zoneName) : "",
    roles: data ? W.sub.roles(data.mappings.leader.length, data.mappings.officer.length) : "",
    team: teamList.length ? teamList.map((t) => t.name).join(", ") : "",
    joins: data ? W.sub.joins(data.settings.channel?.name ?? null, data.settings.autoApprove) : "",
    posts: data ? W.sub.posts([data.posts.join, ...data.posts.teams].filter((p) => p.channel).length, data.posts.teams.length + 1) : "",
    nights: weekly ? W.sub.nights(weekly.nights.length) : "",
    raids: weekly && raidCount ? W.sub.raids(raidCount) : "",
    done: W.sub.done,
  };
  const S = W.steps;
  const heading: Record<WizardStep, { title: string; intro: string }> = {
    guild: S.guild,
    roles: S.roles,
    team: S.team,
    joins: S.joins,
    posts: S.posts,
    nights: { title: S.nights.title(teamName || S.team.label), intro: S.nights.intro(zone ? zoneLabel(zone) : "") },
    raids: S.raids,
    done: { title: S.done.title(data?.guild.name ?? ""), intro: S.done.intro },
  };
  const label = (s: WizardStep) => S[s].label;

  const teamPicker =
    team && teamList.length !== 1 ? (
      <Select
        label={W.team}
        placeholder={W.team}
        value={team.id}
        options={[...teamList].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" })).map((t) => ({ id: t.id, label: t.name }))}
        onChange={(id) => void navigate({ to: PAGES.setup, search: { ...search, team: id } })}
      />
    ) : null;

  let body: ReactNode = null;
  if (step === "guild")
    body = (
      <>
        <ServerPicker
          result={setup.data}
          server={server}
          onPick={(id) => {
            setServerId(id);
            setGuildId(undefined);
          }}
        />
        {server && <GuildStep key={server.id} server={server} guildId={guildId} onPick={setGuildId} settle={settle} onToast={setToast} />}
      </>
    );
  else if (guildId && step === "roles")
    body = <GuildRoles key={guildId} guildId={guildId} control={control} settle={settle} onToast={setToast} undoWith={undoWith} onLockedOut={() => setLockedOut(true)} />;
  else if (guildId && step === "team") body = <Teams key={guildId} guildId={guildId} settle={settle} onToast={setToast} undoWith={undoWith} />;
  else if (guildId && step === "joins") body = <JoinSettings key={guildId} guildId={guildId} settle={settle} onToast={setToast} />;
  else if (step === "posts" && data) body = <PostsStep key={guildId} data={data} settle={settle} onToast={setToast} />;
  else if (step === "nights" && team && weekly)
    body = (
      <>
        {teamPicker}
        <NightsStep data={weekly} settle={settle} onToast={setToast} />
      </>
    );
  else if (step === "raids" && team && weekly)
    body = (
      <>
        {teamPicker}
        <RaidsStep data={weekly} settle={settle} onToast={setToast} onAddNights={() => go("nights")} />
      </>
    );
  else if (step === "done" && data)
    body = <Summary data={data} teams={teamList} weekly={weekly} zone={zoneName} onEdit={go} />;

  const last = step === "done";
  // The primary button names what it does, and waits (aria-disabled, saying why) until the step can be saved.
  const nextLabel =
    step === "guild"
      ? W.saveContinue
      : step === "nights"
        ? weekly?.nights.length
          ? W.saveNights
          : W.next
        : step === "raids"
          ? W.finish
          : W.saveContinue;
  const waitsFor: string | undefined =
    step === "roles" && data && data.mappings.leader.length === 0 ? W.needsLeader : step === "team" && teams.data?.status === "ok" && teamList.length === 0 ? W.needsTeamName : undefined;
  const creating = step === "guild" && !guildId && !!server?.youOwn;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to={PAGES.home} className="min-h-11 min-w-11 content-center pr-2 text-sm text-indigo-300 underline">
          {W.saveExit}
        </Link>
        <Link
          to={PAGES.setup}
          search={guildId ? { guild: guildId } : {}}
          className="min-h-11 content-center text-sm text-indigo-300 underline"
        >
          {W.allOnOne}
        </Link>
      </div>
      <div className="flex flex-col gap-8 lg:grid lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-12">
        <Stepper step={step} done={done} sub={sub} label={label} onGo={go} />
        <div className="flex max-w-2xl flex-col gap-6">
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium text-indigo-300">{W.progress(index + 1, WIZARD_STEPS.length, OPTIONAL.has(step))}</p>
            <h2 className="text-2xl font-semibold">{heading[step].title}</h2>
            <p className="text-zinc-300">{heading[step].intro}</p>
          </div>
          <Notice notice={notice} />
          <InWizard.Provider value={true}>
            <div className="flex flex-col gap-6">{body}</div>
          </InWizard.Provider>
          {blocked && (
            <p className="rounded-md border border-amber-500 p-3 text-amber-200" role="alert">
              {blocked}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3 border-t border-zinc-800 pt-4">
            {index > 0 && (
              <button type="button" className={secondaryClass} onClick={() => go(WIZARD_STEPS[index - 1]!)}>
                {W.back}
              </button>
            )}
            <span className="grow" />
            {OPTIONAL.has(step) && !done[step] && (
              <button type="button" className={secondaryClass} onClick={() => go(WIZARD_STEPS[index + 1]!)}>
                {W.skip}
              </button>
            )}
            {last && (
              <Link to={PAGES.roster} search={guildId ? { guild: guildId } : {}} className={buttonClass}>
                {W.toRoster}
              </Link>
            )}
            {!last && creating && (
              <button type="submit" form={WIZARD_GUILD_FORM} className={buttonClass}>
                {W.createGuild}
              </button>
            )}
            {!last && !creating && (
              <button
                type="button"
                className={buttonClass}
                aria-disabled={waitsFor ? "true" : undefined}
                onClick={() => (waitsFor ? setBlocked(waitsFor) : go(WIZARD_STEPS[index + 1]!))}
              >
                {nextLabel}
              </button>
            )}
          </div>
        </div>
      </div>
      <ToastBar toast={toast} onClose={() => setToast(undefined)} />
      {toast && <div className="h-24" aria-hidden="true" />}
    </>
  );
}

/** The steps: a list with checks on wide screens, a bar of segments on phones. */
function Stepper({
  step,
  done,
  sub,
  label,
  onGo,
}: {
  step: WizardStep;
  done: Record<WizardStep, boolean>;
  sub: Record<WizardStep, string>;
  label: (s: WizardStep) => string;
  onGo: (s: WizardStep) => void;
}) {
  const index = WIZARD_STEPS.indexOf(step);
  return (
    <nav aria-label={W.stepsLabel}>
      <div className="flex gap-1 lg:hidden" aria-hidden="true">
        {WIZARD_STEPS.map((s, i) => (
          <span key={s} className={`h-1.5 grow rounded-full ${i <= index ? "bg-indigo-500" : "bg-zinc-700"}`} />
        ))}
      </div>
      <ol className="hidden flex-col gap-1 lg:flex">
        {WIZARD_STEPS.map((s, i) => {
          const current = s === step;
          const dot = current
            ? "border-indigo-400 bg-indigo-600 text-white"
            : done[s]
              ? "border-emerald-500 bg-emerald-600 text-white"
              : "border-line-strong text-muted";
          return (
            <li key={s}>
              <button
                type="button"
                onClick={() => onGo(s)}
                aria-current={current ? "step" : undefined}
                className={`flex min-h-11 w-full items-start gap-3 rounded-md px-2 py-2 text-left ${current ? "bg-zinc-800" : "hover:bg-zinc-900"}`}
              >
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-sm font-semibold ${dot}`}>
                  {done[s] && !current ? "✓" : i + 1}
                </span>
                <span className="flex flex-col">
                  <span className={`font-medium ${current ? "text-white" : "text-zinc-200"}`}>
                    {label(s)}
                    {OPTIONAL.has(s) && <span className="ml-2 text-xs font-normal text-muted">{W.optional}</span>}
                  </span>
                  {sub[s] && <span className="text-sm text-muted">{sub[s]}</span>}
                  {done[s] && !current && <span className="sr-only">{W.doneMark}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Done: everything set up, each with a way back to its step. Settings shows the rows without the posts, which have their own card there. */
export function Summary({
  data,
  teams,
  weekly,
  zone,
  onEdit,
  settings = false,
}: {
  data: GuildSetup;
  teams: TeamSummary[];
  weekly: WeeklyNights | undefined;
  zone: string;
  onEdit: (s: WizardStep) => void;
  settings?: boolean;
}) {
  const roleNames = (roles: GuildSetup["mappings"]["leader"]) => roles.map((r) => (r.name ? `@${r.name}` : text.setup.deletedRole)).join(", ");
  const nights = weekly?.nights ?? [];
  const raids = nights.flatMap((n) => n.raids.map((r) => `${nightName(n, zone)}: ${r.name} (${r.size})`));
  const rows: { label: string; value: string; step: WizardStep; empty: boolean }[] = [
    { label: W.summary.guild, value: `${data.guild.name} · ${zoneLabel(data.guild.timezone)}`, step: "guild", empty: false },
    { label: W.summary.leaders, value: roleNames(data.mappings.leader) || W.notChosen, step: "roles", empty: !data.mappings.leader.length },
    { label: W.summary.officers, value: roleNames(data.mappings.officer) || W.notChosen, step: "roles", empty: !data.mappings.officer.length },
    { label: W.summary.team, value: teams.map((t) => t.name).join(", ") || W.notChosen, step: "team", empty: !teams.length },
    {
      label: W.summary.joins,
      value: W.summary.joinsValue(data.settings.channel?.name ?? null, data.settings.autoApprove),
      step: "joins",
      empty: !data.settings.channel,
    },
    ...(settings ? [] : data.posts.teams).map((t) => ({ label: W.summary.schedulePost(t.name), value: W.summary.channelValue(t.channel?.name ?? null), step: "posts" as const, empty: !t.channel })),
    ...(settings ? [] : [{ label: W.summary.joinPost, value: W.summary.channelValue(data.posts.join.channel?.name ?? null), step: "posts" as const, empty: !data.posts.join.channel }]),
    { label: W.summary.nights, value: nights.map((n) => nightName(n, zone)).join("; ") || W.noneYet, step: "nights", empty: !nights.length },
    { label: W.summary.raids, value: raids.join("; ") || W.noneYet, step: "raids", empty: !raids.length },
  ];
  return (
    <>
      <dl className="flex flex-col divide-y divide-line rounded-xl border border-line bg-surface">
        {rows.map((row) => (
          <div key={row.label} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4">
            <dt className="w-40 shrink-0 text-sm text-muted">{row.label}</dt>
            <dd className={`min-w-0 grow break-words ${row.empty ? "text-muted" : "text-zinc-100"}`}>{row.value}</dd>
            <dd>
              <button type="button" className={secondaryClass} onClick={() => onEdit(row.step)} aria-label={`${row.empty ? W.add : W.edit}: ${row.label}`}>
                {row.empty ? W.add : W.edit}
              </button>
            </dd>
          </div>
        ))}
      </dl>
      {!settings && (
      <Step title={W.whatsNext}>
        <ul className="list-disc pl-5 text-zinc-300">
          <li>
            <Link to={PAGES.settings} className="inline-flex min-h-11 items-center text-indigo-300 underline">
              {W.nextJoinPost}
            </Link>
          </li>
          <li>
            <Link to={PAGES.schedule} search={{ tab: "weekly" }} className="inline-flex min-h-11 items-center text-indigo-300 underline">
              {W.nextRaids}
            </Link>
          </li>
        </ul>
      </Step>
      )}
    </>
  );
}
