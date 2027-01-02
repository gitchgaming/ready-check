import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BetaTag, BrandCheck, buttonClass, secondaryClass, type GateControl } from "../App.js";
import { PAGES } from "../pages.js";
import { WIZARD_STEPS, type WizardStep } from "../router.js";
import { siteFeatures, type GuildSetup, type Person } from "../session.js";
import { text } from "../text.js";
import { zoneLabel } from "../timezones.js";
import { getTeams, type TeamSummary } from "../roster/api.js";
import { getGuild, getNights, setSetupStepCall, type WeeklyNights } from "./api.js";
import { NightsStep, RaidsStep, nightsTogether, zoneShort } from "./RaidSteps.js";
import { InWizard, Select } from "./parts.js";
import { LockedOut, Notice, SavedContext, ServerPicker, ToastBar, useApiRefusal, useSetupChoice, useSetupState } from "./SetupPage.js";
import { Teams } from "./Teams.js";
import { GuildFields, GuildNameWaiting, JoinCards, PostCards, RoleChips, TeamName, WIZARD_GUILD_FORM, WIZARD_TEAM_FORM } from "./WizardSteps.js";

// The setup wizard, drawn as the canvas draws it: its own top bar (the brand,
// "Guild setup", the server as a chip, Save and exit), a full-height stepper
// on the left from 1024 px (below that, a bar of eight segments with the
// step's name), the step in a 640 px column, and Back, Skip for now on
// optional steps and the primary button: right under the step from 640 px,
// and on phones in a footer bar pinned to the bottom (owner feedback,
// 2026-12-30: on a wide screen the pinned button sat far from the form). Each step saves through the
// site's API; the step is in the link (?step=), so a reload opens the same one.

const W = text.wizard;
const OPTIONAL: ReadonlySet<WizardStep> = new Set(["posts", "nights", "raids"]);
const REQUIRED: readonly WizardStep[] = ["guild", "roles", "team", "joins"];

/** The team the raid steps work on: the one in the link, else the first A to Z. */
function pickTeam(teams: TeamSummary[], fromLink: string | undefined): TeamSummary | undefined {
  const sorted = [...teams].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  return sorted.find((t) => t.id === fromLink) ?? sorted[0];
}

export function Wizard({ person, control }: { person: Person; control: GateControl }) {
  void person;
  const search = useSearch({ from: "/setup" });
  const navigate = useNavigate();
  const state = useSetupState(control);
  const { settle, toast, setToast, notice, setNotice, lockedOut, setLockedOut } = state;
  const { setup, server, guildChoice, setServerId, setGuildId } = useSetupChoice(search.guild);
  const guildId = guildChoice?.id;
  const guild = useQuery({ queryKey: ["guild", guildId], queryFn: () => getGuild(guildId!), enabled: guildId !== undefined });
  const data: GuildSetup | undefined = guild.data?.status === "ok" ? guild.data.data : undefined;
  // An owner who holds no mapped role can create the guild and map Guild Leader roles, nothing more:
  // the steps after Roles say so and wait, rather than showing nothing (QA, UX). Teams aren't asked for then (they'd be refused).
  const officerTools = !!data?.can.manageTeams;
  const teams = useQuery({ queryKey: ["guild", guildId, "teams"], queryFn: () => getTeams(guildId!), enabled: guildId !== undefined && officerTools });
  const teamList = teams.data?.status === "ok" ? teams.data.data.teams : [];
  const team = pickTeam(teamList, search.team);
  const nights = useQuery({ queryKey: ["guild", guildId, "nights", team?.id], queryFn: () => getNights(team!.id), enabled: team !== undefined });
  const weekly: WeeklyNights | undefined = nights.data?.status === "ok" ? nights.data.data : undefined;
  const [blocked, setBlocked] = useState<string>();

  useApiRefusal(setup.data, control);

  const raidCount = weekly?.nights.reduce((n, night) => n + night.raids.length, 0) ?? 0;
  // What each step sets is saved (the stepper shows its summary, in grey while it's ahead).
  const done: Record<WizardStep, boolean> = {
    guild: !!data,
    roles: !!data && data.mappings.leader.length > 0,
    team: teamList.length > 0,
    joins: !!data?.settings.channel,
    posts: !!data && (data.posts.join.channel !== null || data.posts.teams.some((t) => t.channel !== null)),
    nights: !!weekly?.nights.length,
    raids: raidCount > 0,
    done: false,
  };
  // Without a step in the link (the banner, Settings, Home, /setup), carry on where setup stopped
  // (owner, 2026-12-30): the step they left off at (stored with the guild, so any device or a closed
  // tab carries on too), unless an earlier required step isn't saved; Done once it's been reached.
  // Fresh data only: a cached guild from earlier in the visit holds an old place.
  const loaded = setup.data !== undefined && (guildId === undefined || (guild.isFetchedAfterMount && !guild.isFetching && (!officerTools || teams.data !== undefined)));
  const stored: WizardStep = data?.guild.setupStep ?? "done";
  const unsaved = REQUIRED.find((s) => !done[s]);
  const resume: WizardStep | undefined = !loaded ? undefined : guildId === undefined || !data ? "guild" : unsaved && WIZARD_STEPS.indexOf(unsaved) < WIZARD_STEPS.indexOf(stored) ? unsaved : stored;
  // Then the step goes in the link, so a save on that step never moves the page on by itself.
  useEffect(() => {
    if (!search.step && resume) void navigate({ to: PAGES.setup, search: { ...search, ...(guildId ? { guild: guildId } : {}), step: resume }, replace: true });
  }, [search, resume, guildId, navigate]);
  // The furthest step opened here: a step ahead of it never shows a check,
  // even when something it sets already exists (a team made on Settings or
  // the roster), and going back keeps the checks on steps already passed.
  const openIndex = search.step ? WIZARD_STEPS.indexOf(search.step) : 0;
  const [reached, setReached] = useState(openIndex);
  useEffect(() => setReached((r) => Math.max(r, openIndex)), [openIndex]);
  // Opening a step past the stored one records it (never from Settings' Edit), so the banner and
  // every way back in name it; it only moves forward, and Done ends it.
  const queries = useQueryClient();
  const storedAt = data ? WIZARD_STEPS.indexOf(stored) : -1;
  useEffect(() => {
    if (!guildId || storedAt < 0 || search.from === "settings" || !search.step || openIndex <= storedAt) return;
    void setSetupStepCall(guildId, search.step).then(() => {
      void queries.invalidateQueries({ queryKey: ["guild", guildId] });
      void queries.invalidateQueries({ queryKey: ["menu"] });
    });
  }, [guildId, storedAt, openIndex, search.step, search.from, queries]);
  if (lockedOut) return <LockedOut />;
  const step: WizardStep | undefined = search.step;
  const index = step ? WIZARD_STEPS.indexOf(step) : 0;
  // One rule for the stepper and the phone bars (UX, after the owner's 2026-12-30 test): a check only
  // on a step that's saved and behind the furthest one opened.
  const behind = (s: WizardStep) => s !== step && WIZARD_STEPS.slice(0, Math.max(reached, index, storedAt)).includes(s);
  const passed = (s: WizardStep) => done[s] && behind(s);
  // An optional step left empty on the way past says "Skipped" (UX), so it doesn't look unreached.
  const skipped = (s: WizardStep) => OPTIONAL.has(s) && !done[s] && behind(s);

  /** Why a step can't be opened yet: the guild comes first, the raid steps need a team, and the officer steps a role. */
  const needs = (s: WizardStep): string | undefined => {
    const at = WIZARD_STEPS.indexOf(s);
    if (at > 0 && (guildId === undefined || (guild.data !== undefined && !data))) return W.needsGuild;
    if (at > WIZARD_STEPS.indexOf("roles") && data && !officerTools) return W.needsRole;
    if (at > WIZARD_STEPS.indexOf("team") && teams.data?.status === "ok" && teamList.length === 0) return W.needsTeam;
    return undefined;
  };
  // saved: the step just saved what the next one needs, which this render's data can't know yet.
  const go = (s: WizardStep, guild = guildId, saved = false) => {
    const why = s === "done" && !data ? W.needsGuild : needs(s);
    if (why && guild === guildId && !saved) {
      setBlocked(why);
      return;
    }
    setBlocked(undefined);
    setNotice(undefined);
    void navigate({ to: PAGES.setup, search: { ...search, ...(guild ? { guild } : {}), step: s } });
    document.getElementById("wizard-main")?.scrollTo({ top: 0 });
  };
  const editing = search.from === "settings" && !!guildId && step !== "done";
  const backToSettings = () => void navigate({ to: PAGES.settings, search: guildId ? { guild: guildId } : {} });

  const zone = weekly?.timezone ?? data?.guild.timezone;
  const zoneName = zone ? zoneShort(zone) : "";
  const teamName = team?.name ?? "";
  const serverName = data?.guild.serverName ?? server?.name ?? null;

  const sub: Record<WizardStep, string> = {
    guild: data ? W.sub.guild(data.guild.name, zoneName) : "",
    roles: data ? W.sub.roles(data.mappings.leader.length, data.mappings.officer.length) : "",
    team: teamList.length ? teamList.map((t) => t.name).join(", ") : "",
    joins: data?.settings.channel?.name ? `#${data.settings.channel.name}${data.settings.autoApprove ? " · auto-approve" : ""}` : "",
    posts: data
      ? [...data.posts.teams.map((t) => t.channel?.name), data.posts.join.channel?.name]
          .filter(Boolean)
          .map((n) => `#${n}`)
          .join(", ")
      : "",
    nights: weekly?.nights.length ? W.sub.nights(weekly.nights.length) : "",
    raids: raidCount ? W.sub.raids(raidCount) : "",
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
  const waitNote = step && needs(step) && step !== "guild" && step !== "roles" ? <Notice notice={needs(step)} /> : null;
  const after = (s: WizardStep) => (editing ? backToSettings() : go(s));
  const nextStep = WIZARD_STEPS[index + 1] ?? "done";

  let body: ReactNode = null;
  if (!step)
    body = (
      <p className="text-sm text-muted" role="status">
        {text.loading}
      </p>
    );
  else if (waitNote) body = waitNote;
  else if (step === "guild")
    body = (
      <>
        {!guildId && (
          <ServerPicker
            result={setup.data}
            server={server}
            onPick={(id) => {
              setServerId(id);
              setGuildId(undefined);
            }}
          />
        )}
        {!guildId && !server && setup.data?.status === "ok" && setup.data.data.servers.length > 1 && <GuildNameWaiting />}
        {server && (!guildId || data) && (
          <GuildFields
            key={`${server.id}:${data?.guild.id ?? "new"}`}
            server={server}
            setup={data}
            settle={settle}
            onToast={setToast}
            onDone={(id) => {
              setGuildId(id);
              if (editing) backToSettings();
              else go("roles", id);
            }}
          />
        )}
      </>
    );
  else if (step === "roles" && data)
    body = (
      <>
        <RoleChips setup={data} settle={settle} onToast={setToast} onLockedOut={() => setLockedOut(true)} />
        {!officerTools && <p className="rounded-[10px] border border-amber-700 bg-[#1c1407] px-3.5 py-3 text-sm text-amber-300">{W.roles.ownerCarryOn}</p>}
      </>
    );
  else if (step === "team" && guildId)
    body =
      siteFeatures().multipleTeams && teamList.length > 1 ? (
        <InWizard.Provider value={true}>
          <Teams key={guildId} guildId={guildId} settle={settle} onToast={setToast} />
        </InWizard.Provider>
      ) : (
        teams.data && <TeamName key={team?.id ?? "new"} guildId={guildId} team={team} settle={settle} onToast={setToast} onDone={() => (editing ? backToSettings() : go(nextStep, guildId, true))} />
      );
  else if (step === "joins" && data) body = <JoinCards setup={data} settle={settle} onToast={setToast} />;
  else if (step === "posts" && data) body = <PostCards key={guildId} setup={data} settle={settle} onToast={setToast} />;
  else if (step === "nights" && weekly)
    body = (
      <>
        {teamPicker}
        <NightsStep data={weekly} settle={settle} onToast={setToast} />
      </>
    );
  else if (step === "raids" && weekly)
    body = (
      <>
        {teamPicker}
        <RaidsStep data={weekly} settle={settle} onToast={setToast} />
      </>
    );
  else if (step === "done" && data) body = <Summary data={data} teams={teamList} weekly={weekly} zone={zoneName} onEdit={(s) => go(s)} />;

  // The primary button names what it does, and waits (aria-disabled, saying why) until the step can be saved.
  const creating = step === "guild" && !guildId;
  const nextLabel = editing
    ? W.save
    : creating
      ? W.createGuild
      : step === "nights"
        ? weekly?.nights.length
          ? W.saveNights
          : W.next
        : step === "raids"
          ? W.finish
          : step === "done"
            ? W.toRoster
            : W.saveContinue;
  const waitsFor: string | undefined =
    step === "guild" && !server
      ? W.needsServer
      : step === "roles" && data && data.mappings.leader.length === 0
        ? W.needsLeader
        : step === "roles" && data && !officerTools
          ? W.roles.ownerCarryOn
          : step && step !== "guild" && step !== "roles"
            ? needs(step)
            : undefined;
  const formFor =
    step === "guild" && server && (!guildId || data) ? WIZARD_GUILD_FORM : step === "team" && !(siteFeatures().multipleTeams && teamList.length > 1) && !waitsFor ? WIZARD_TEAM_FORM : undefined;
  // QA: in Settings' Edit, a step with no form (roles, join requests, posts, nights, raids) saves each pick at once, so
  // there's nothing to cancel or save: one Done goes back to Settings.
  const instant = editing && !formFor;
  const primaryClass = `inline-flex min-h-12 cursor-pointer items-center justify-center rounded-[10px] px-5.5 font-semibold ${waitsFor ? "bg-zinc-800 text-muted" : "bg-accent text-white hover:bg-indigo-500"}`;

  let primary: ReactNode;
  if (step === "done" && !editing)
    primary = (
      <Link to={PAGES.roster} search={guildId ? { guild: guildId } : {}} className={primaryClass}>
        {W.toRoster}
      </Link>
    );
  else if (formFor && !waitsFor)
    primary = (
      // A new node on every step (QA): reusing the last step's button let its click submit the next step's form.
      <button key={`submit-${String(step)}`} type="submit" form={formFor} className={primaryClass}>
        {nextLabel}
      </button>
    );
  else
    primary = (
      <button key={`next-${String(step)}`} type="button" className={primaryClass} aria-disabled={waitsFor ? "true" : undefined} onClick={() => (waitsFor ? setBlocked(waitsFor) : after(nextStep))}>
        {instant ? W.editDone : nextLabel}
      </button>
    );

  const actions = (
    <>
      {editing ? (
        !instant && (
          <button type="button" className={`${secondaryClass} min-h-12`} onClick={backToSettings}>
            {W.cancel}
          </button>
        )
      ) : (
        index > 0 && (
          <button type="button" className={`${secondaryClass} min-h-12 px-4.5`} onClick={() => go(WIZARD_STEPS[index - 1]!)}>
            {W.back}
          </button>
        )
      )}
      <span className="grow" />
      {!editing && step && OPTIONAL.has(step) && (
        <button type="button" className="inline-flex min-h-12 cursor-pointer items-center rounded-[10px] px-3.5 font-medium text-indigo-200 hover:bg-zinc-900" onClick={() => go(nextStep)}>
          {W.skip}
        </button>
      )}
      {primary}
    </>
  );

  return (
    <SavedContext.Provider value={toast}>
      <div className="flex h-dvh flex-col">
        <header className="flex shrink-0 items-center gap-3 border-b border-line py-1.5 pr-2 pl-4 lg:px-6 lg:py-2.5">
          <Link to={PAGES.home} className="flex min-h-11 shrink-0 items-center gap-2.5">
            <BrandCheck />
            <span className="text-base font-semibold whitespace-nowrap">{text.appName}</span>
            <BetaTag />
          </Link>
          <span className="hidden text-zinc-600 lg:inline" aria-hidden="true">
            /
          </span>
          <span className="hidden text-muted lg:inline">{W.crumb}</span>
          <span className="grow" />
          {serverName && (
            <span className="hidden items-center gap-2 rounded-full border border-line-strong px-3 py-1.5 text-[13px] text-zinc-300 lg:inline-flex">
              <span className="h-2 w-2 rounded-full bg-green-500" aria-hidden="true" />
              {serverName}
            </span>
          )}
          <Link to={editing ? PAGES.settings : PAGES.home} search={editing && guildId ? { guild: guildId } : {}} className="inline-flex min-h-11 items-center px-2 text-sm whitespace-nowrap text-indigo-300 underline sm:px-3.5">
            {instant ? W.backToSettings : editing ? W.cancel : W.saveExit}
          </Link>
        </header>
        {!editing && (
          <div className="flex flex-col gap-1.5 px-5 pt-3 lg:hidden">
            <div className="grid grid-cols-8 gap-1" aria-hidden="true">
              {WIZARD_STEPS.map((s, i) => (
                <span key={s} className={`h-1 rounded ${i === index ? "bg-indigo-500" : passed(s) ? "bg-green-500" : "bg-zinc-700"}`} />
              ))}
            </div>
            {step && <p className="text-xs text-muted">{W.barLabel(index + 1, WIZARD_STEPS.length, W.steps[step].label, OPTIONAL.has(step))}</p>}
          </div>
        )}
        <div className="flex min-h-0 grow">
          {!editing && <Stepper step={step} done={done} passed={passed} skipped={skipped} sub={sub} locked={(s) => !!needs(s)} onGo={(s) => go(s)} />}
          <main id="wizard-main" className="min-w-0 grow overflow-y-auto">
            <div className="mx-auto flex max-w-[640px] flex-col gap-6 px-5 pt-6 pb-8 lg:px-10 lg:pt-12 lg:pb-14">
              {step && (
                <div className="flex flex-col gap-2">
                  <p className={`text-[13px] font-semibold tracking-[0.04em] text-indigo-300 uppercase ${editing ? "" : "hidden lg:block"}`}>
                    {editing ? W.crumb : W.progress(index + 1, WIZARD_STEPS.length, OPTIONAL.has(step))}
                  </p>
                  <h1 className="text-[26px] leading-tight font-bold lg:text-[32px]">{heading[step].title}</h1>
                  <p className="text-muted">{heading[step].intro}</p>
                </div>
              )}
              <Notice notice={notice} />
              {body}
              {blocked && (
                <p className="rounded-[10px] border border-amber-700 bg-[#1c1407] px-3.5 py-3 text-sm text-amber-300" role="alert">
                  {blocked}
                </p>
              )}
              <ToastBar toast={toast} onClose={() => setToast(undefined)} inWizard />
              <div className="hidden items-center gap-2.5 border-t border-line pt-5 sm:flex">{actions}</div>
            </div>
          </main>
        </div>
        <footer className="shrink-0 border-t border-line bg-[#0c0c0e] sm:hidden">
          <div className="flex items-center gap-2.5 px-4 py-3">{actions}</div>
        </footer>
      </div>
    </SavedContext.Provider>
  );
}

/** The steps: numbered rows with checks, the current one highlighted (desktop only; phones have the bar). */
function Stepper({
  step,
  done,
  passed,
  skipped,
  sub,
  locked,
  onGo,
}: {
  step: WizardStep | undefined;
  done: Record<WizardStep, boolean>;
  passed: (s: WizardStep) => boolean;
  skipped: (s: WizardStep) => boolean;
  sub: Record<WizardStep, string>;
  locked: (s: WizardStep) => boolean;
  onGo: (s: WizardStep) => void;
}) {
  return (
    <nav aria-label={W.stepsLabel} className="hidden w-[300px] shrink-0 overflow-y-auto border-r border-line px-5 py-8 lg:block">
      <ol className="flex flex-col gap-1">
        {WIZARD_STEPS.map((s, i) => {
          const current = s === step;
          const finished = passed(s);
          // The canvas: a saved step shows what it holds (in grey while it's ahead); one not done yet only its name, with Optional under the optional ones.
          const line = done[s] || (current && s === "done") ? sub[s] : skipped(s) ? W.skipped : OPTIONAL.has(s) ? W.optional : "";
          const shut = locked(s) && !current;
          return (
            <li key={s}>
              <button
                type="button"
                disabled={shut}
                aria-current={current ? "step" : undefined}
                onClick={() => onGo(s)}
                className={`flex w-full items-start gap-3.5 rounded-[10px] px-3 py-2.5 text-left ${current ? "bg-indigo-950" : "hover:bg-zinc-900"} ${shut ? "cursor-default hover:bg-transparent" : "cursor-pointer"}`}
              >
                <span
                  className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[13px] font-semibold ${
                    finished ? "bg-green-600 text-white" : current ? "bg-indigo-600 text-white" : "border-[1.5px] border-zinc-600 text-muted"
                  }`}
                >
                  {finished ? (
                    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                      <path d="M3 7.5l2.5 2.5L11 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  ) : (
                    i + 1
                  )}
                  {finished && <span className="sr-only">{`${i + 1} ${W.doneMark}`}</span>}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className={`font-semibold ${finished || current ? "text-zinc-100" : "text-muted"}`}>{W.steps[s].label}</span>
                  {line && <span className="truncate text-[13px] text-muted">{line}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Done, and the Settings page: a row per step with Edit, then (in the wizard) What's next. */
export function Summary({
  data,
  teams,
  weekly,
  teamNights,
  zone,
  onEdit,
  settings = false,
}: {
  data: GuildSetup;
  teams: TeamSummary[];
  weekly: WeeklyNights | undefined;
  /** Settings: every team's weekly nights, a row each when there are several (QA). */
  teamNights?: { team: TeamSummary; weekly: WeeklyNights | undefined }[];
  zone: string;
  onEdit: (s: WizardStep, teamId?: string) => void;
  settings?: boolean;
}) {
  const D = W.doneRows;
  const roleNames = (roles: GuildSetup["mappings"]["leader"]) => roles.map((r) => r.name ?? text.setup.deletedRole).join(", ");
  const nights = weekly?.nights ?? [];
  const raids = nights.reduce((n, night) => n + night.raids.length, 0);
  const schedule = data.posts.teams.map((t) => t.channel?.name).filter(Boolean)[0] ?? null;
  const nightRows: { label: string; value: string; step: WizardStep; empty: boolean; team?: string }[] =
    teamNights && teamNights.length > 1
      ? // A team's nights still loading (or that failed to) get no row, so nobody adds one twice (UX).
        teamNights.flatMap(({ team, weekly: w }) =>
          w
            ? [{ label: W.summary.nightsOf(team.name), value: nightsTogether(w.nights, zone) || W.noneYet, step: "nights" as const, empty: !w.nights.length, team: team.id }]
            : [],
        )
      : [{ label: W.summary.nights, value: nightsTogether(nights, zone) || W.noneYet, step: "nights", empty: !nights.length }];
  const rows: { label: string; value: string; step: WizardStep; empty: boolean; team?: string }[] = [
    { label: W.summary.guild, value: `${data.guild.name} · ${zoneLabel(data.guild.timezone)}`, step: "guild", empty: false },
    { label: W.summary.leaders, value: roleNames(data.mappings.leader) || W.notChosen, step: "roles", empty: !data.mappings.leader.length },
    { label: W.summary.officers, value: roleNames(data.mappings.officer) || W.notChosen, step: "roles", empty: !data.mappings.officer.length },
    { label: teams.length > 1 ? W.summary.teams : W.summary.team, value: teams.map((t) => t.name).join(", ") || W.notChosen, step: "team", empty: !teams.length },
    { label: W.summary.joins, value: W.summary.joinsValue(data.settings.channel?.name ?? null, data.settings.autoApprove), step: "joins", empty: !data.settings.channel },
    ...(settings ? [] : [{ label: D.posts, value: D.postsValue(schedule, data.posts.join.channel?.name ?? null), step: "posts" as const, empty: !schedule && !data.posts.join.channel }]),
    ...nightRows,
    ...(settings ? [] : [{ label: W.summary.raids, value: raids ? D.raidsValue(raids) : W.noneYet, step: "raids" as const, empty: !raids }]),
  ];
  return (
    <>
      <ul className="m-0 flex list-none flex-col divide-y divide-line rounded-[14px] border border-line bg-surface p-0">
        {rows.map((row) => (
          <li key={row.label} className="flex items-center gap-3 px-4 py-3">
            <span className="flex min-w-0 grow flex-col">
              <span className="text-[13px] text-muted">{row.label}</span>
              <span className={`font-medium break-words ${row.empty ? "text-muted" : "text-zinc-100"}`}>{row.value}</span>
            </span>
            <button type="button" className={`${secondaryClass} min-h-11 px-3 text-sm`} onClick={() => onEdit(row.step, row.team)} aria-label={`${row.empty ? W.add : W.edit}: ${row.label}`}>
              {row.empty ? W.add : W.edit}
            </button>
          </li>
        ))}
      </ul>
      {!settings && (
        <div className="flex flex-col gap-2.5">
          <h2 className="text-[17px] font-semibold">{W.whatsNext}</h2>
          <p className="text-zinc-300">
            {D.nextJoin}{" "}
            <Link to={PAGES.settings} search={{ guild: data.guild.id }} className="text-indigo-300 underline">
              {text.settings.title}
            </Link>
          </p>
          <p className="text-zinc-300">
            {D.nextWeekly}{" "}
            <Link to={PAGES.schedule} search={{ tab: "weekly" }} className="text-indigo-300 underline">
              {text.menu.schedule}
            </Link>
          </p>
        </div>
      )}
    </>
  );
}

export { buttonClass };
