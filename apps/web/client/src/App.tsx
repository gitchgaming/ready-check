import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Today } from "./home/Today.js";
import { Landing } from "./landing/Landing.js";
import { LiveUpdates, UpdatedJustNow } from "./LiveUpdates.js";
import { PAGES } from "./pages.js";
import { SetupBanner, SetupProvider, useSetupBanner, useSetupNext } from "./SetupBanner.js";
import { useDismiss } from "./components/useDismiss.js";
import { ViewAsBar, ViewAsMenuItem, ViewAsPicker } from "./components/ViewAs.js";
import {
  currentPath,
  fetchHome,
  fetchSession,
  signInHref,
  siteFeatures,
  type ApiResult,
  type HomeData,
  type HomeGuild,
  type HomeRole,
  type MenuPage,
  type Person,
  type SessionState,
  type SetupNext,
  type ViewAsState,
} from "./session.js";
import { text, type SignInFailureReason } from "./text.js";

// The front page (signed out, the officer home, or "isn't open yet"), the
// sign-in failure page, and what every page shares: the layout, and the
// gate that shows a page only to someone the site lets in (router.tsx
// puts them on their paths).

/** Pages outside the shell (signed out, not open yet, errors): one card, centred on the ground. */
export function Layout({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-5 py-12">
      <div className="flex w-full max-w-[440px] flex-col gap-5 rounded-2xl border border-line bg-surface p-6 sm:p-8">
        <header className="flex flex-col items-start gap-3">
          <BrandCheck size={40} />
          <h1 className="flex items-center gap-2.5 text-[28px] leading-tight font-bold">
            {text.appName}
            <BetaTag />
          </h1>
        </header>
        {children}
      </div>
    </main>
  );
}

// The shared buttons (the design spec's Button): one primary per screen.
const buttonBase = "inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] px-4 font-semibold disabled:opacity-50 aria-disabled:cursor-not-allowed";
export const buttonClass = `${buttonBase} min-h-12 bg-accent text-white hover:bg-indigo-500 aria-disabled:bg-zinc-800 aria-disabled:text-muted`;
export const secondaryClass = `${buttonBase} border border-line-strong text-zinc-100 hover:bg-zinc-800`;
export const ghostClass = `${buttonBase} text-indigo-200 hover:bg-zinc-800`;
export const dangerClass = `${buttonBase} bg-red-600 text-white hover:bg-red-500`;
/** An outlined red button that opens a confirm (Remove from guild). */
export const dangerOutlineClass = `${buttonBase} border border-red-900 text-red-300 hover:bg-red-950`;

// Whether a signed-in page has opened since the site loaded: the first one
// (after signing in, or a link from Discord) skips an empty Home for setup.
let pageOpened = false;

export function Home() {
  return (
    <Gate
      open={(person, control) => <OfficerHome person={person} busy={control.busy} onSignedOut={control.signedOut} onClosed={control.reload} />}
      signedOutPage={(ended) => <Landing ended={ended} />}
    />
  );
}

/** What a page behind the gate can ask of it: reload the session, or show the signed-out page. */
export type GateControl = { busy: BusyControl; signedOut: () => void; reload: () => void };

/**
 * Shows `open` only to someone the site lets in; everyone else gets the
 * signed-out page, "isn't open yet", or a busy or unreachable note.
 */
export function Gate({
  open,
  narrow = false,
  wide = false,
  focus = false,
  bare = false,
  tight = false,
  signedOutPage,
}: {
  open: (person: Person, control: GateControl) => ReactNode;
  /** What a signed-out visitor sees in place of the sign-in card (the front page's landing page). */
  signedOutPage?: (ended: boolean) => ReactNode;
  /** Settings and My character: up to 880 px wide; every other page 1040 px (the spec's column). */
  narrow?: boolean;
  /** The Night page (option D, UX 2026-12-30) and the Schedule (whose calendar fills the browser and the rest keeps its own column; owner, 2027-01-01): no column limit from 1280 px. */
  wide?: boolean;
  /** A focused flow (the setup wizard): no side menu or tab bar. */
  focus?: boolean;
  /** The page draws its own frame (the setup wizard's header, stepper and footer). */
  bare?: boolean;
  /** 14 px above the page and 12 px between its parts, so more of it fits on one screen (the Night page, layout B; UX, 2027-01-01). */
  tight?: boolean;
}) {
  const [session, setSession] = useState<SessionState>({ status: "loading" });
  // Each load remounts the view, so the officer home fetches again.
  const [generation, setGeneration] = useState(0);
  // A busy site is retried on its own once; after that, only by Try again.
  const [autoRetried, setAutoRetried] = useState(false);
  // `afterOpen`: the page was open, and its stream closed or a read was refused. If that finds them
  // signed out, their session ended underneath (the stream may have seen
  // `not_allowed` a moment before the watcher deleted the session), so they
  // get the same notice as `signed_out`.
  const load = useCallback((auto = false, afterOpen = false) => {
    if (auto) setAutoRetried(true);
    setGeneration((g) => g + 1);
    fetchSession().then(
      (s) => setSession(afterOpen && s.status === "signedOut" ? { status: "signedOut", ended: true } : s),
      () => setSession({ status: "unreachable" }),
    );
  }, []);
  useEffect(() => load(), [load]);
  useEffect(() => {
    if (session.status === "open") pageOpened = true;
  }, [session.status]);
  // Live updates closed the page because access changed while it was open (D6).
  const [accessChanged, setAccessChanged] = useState(false);
  const [picking, setPicking] = useState(false);
  const busy: BusyControl = { canAutoRetry: !autoRetried, retry: load };
  const signedOut = () => setSession({ status: "signedOut", ended: true });
  const view = (
    <SessionView
      key={generation}
      session={session}
      busy={busy}
      accessChanged={accessChanged}
      open={(person) => open(person, { busy, signedOut, reload: () => load(false, true) })}
    />
  );
  // Open pages, and pages waiting for Ready Check to start, hear about changes.
  const starting = session.status === "closed" && session.reason === "starting";
  const live = session.status === "open" || starting;
  const content = live ? (
        <LiveUpdates
          onChange={starting ? () => load() : undefined}
          onClosed={(reason) => {
            if (reason === "signed_out") {
              signedOut();
              return;
            }
            setAccessChanged(true);
            load(false, true);
          }}
        >
          {view}
        </LiveUpdates>
      ) : (
        view
      );
  if (session.status === "signedOut" && signedOutPage) return <>{signedOutPage(session.ended)}</>;
  // View as (staging only): the amber bar on every page, and the picker, opened from the account menu or the bar.
  const viewAs = session.status === "open" || session.status === "closed" ? session.viewAs : undefined;
  const chrome = (inner: ReactNode) => (
    <ViewAsContext.Provider value={{ state: viewAs, pick: () => setPicking(true) }}>
      {viewAs?.viewing && <ViewAsBar viewing={viewAs.viewing} onSomeoneElse={() => setPicking(true)} />}
      {inner}
      {picking && <ViewAsPicker onClose={() => setPicking(false)} />}
    </ViewAsContext.Provider>
  );
  if (session.status === "open" && bare) return chrome(content);
  if (session.status === "open")
    return chrome(
      <Shell person={session.person} pages={session.pages} waiting={session.waiting} pill={session.pill} setup={session.setup} narrow={narrow} wide={wide} tight={tight} focus={focus}>
        {content}
      </Shell>,
    );
  return chrome(<Layout>{content}</Layout>);
}

/** View as's state for the account menu and the setup banner, from the session. */
export const ViewAsContext = createContext<{ state: ViewAsState | undefined; pick: () => void }>({ state: undefined, pick: () => undefined });

export type BusyControl = { canAutoRetry: boolean; retry: (auto?: boolean) => void };

function SessionView({
  session,
  busy,
  accessChanged,
  open,
}: {
  session: SessionState;
  busy: BusyControl;
  accessChanged: boolean;
  open: (person: Person) => ReactNode;
}) {
  switch (session.status) {
    case "loading":
      return (
        <p className="text-sm text-muted" role="status">
          {text.loading}
        </p>
      );
    case "unreachable":
      return (
        <p className="text-zinc-300" role="alert">
          {text.unreachable}
        </p>
      );
    case "busy":
      return <Busy seconds={session.retryAfter} control={busy} />;
    case "signedOut":
      return (
        <>
          <p className="-mt-2 text-muted">{text.tagline}</p>
          {session.ended && (
            <p className="text-zinc-300" role="status">
              {text.ended}
            </p>
          )}
          <a className={buttonClass} href={signInHref(currentPath())}>
            {text.signIn}
          </a>
          <p className="text-sm text-muted">
            {text.onlyName}{" "}
            <a href={PAGES.privacy} className="text-indigo-300 underline">
              {text.privacyLink}
            </a>
          </p>
        </>
      );
    case "closed":
      return <Closed session={session} accessChanged={accessChanged} retry={() => busy.retry()} />;
    case "open":
      return <>{open(session.person)}</>;
  }
}

export function SignedInBar({ name }: { name: string }) {
  return (
    <div className="flex flex-col gap-2">
      <p>{text.signedInAs(name)}</p>
      <form method="post" action="/auth/signout">
        <button type="submit" className={secondaryClass}>
          {text.signOut}
        </button>
      </form>
      <p className="text-sm text-muted">{text.switchAccount}</p>
    </div>
  );
}

/**
 * Ready Check is busy (a 429): the first time, a quiet countdown (no live
 * announcement each second) and one retry on its own; after that, Try again.
 */
export function Busy({ seconds, control }: { seconds: number; control: BusyControl }) {
  const [left, setLeft] = useState(seconds);
  const { canAutoRetry, retry } = control;
  useEffect(() => {
    if (!canAutoRetry) return;
    if (left <= 0) {
      retry(true);
      return;
    }
    const timer = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [left, canAutoRetry, retry]);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-zinc-300">{canAutoRetry ? text.busy(Math.max(left, 1)) : text.stillBusy}</p>
      {!canAutoRetry && (
        <button type="button" className={buttonClass} onClick={() => retry()}>
          {text.tryAgain}
        </button>
      )}
    </div>
  );
}

/** Ready Check isn't open yet: who's signed in, and what to do (D4). */
function Closed({
  session,
  accessChanged,
  retry,
}: {
  session: Extract<SessionState, { status: "closed" }>;
  accessChanged: boolean;
  retry: () => void;
}) {
  const starting = session.reason === "starting";
  useEffect(() => {
    if (!starting) return;
    const timer = setTimeout(retry, 30_000);
    return () => clearTimeout(timer);
  }, [starting, retry]);
  return (
    <>
      <h2 className="text-xl font-semibold">{!starting && session.why ? text.closed[session.why].title : text.closedTitle}</h2>
      {accessChanged && !starting && (
        <p className="text-zinc-300" role="status">
          {text.live.accessChanged}
        </p>
      )}
      {starting ? (
        <div className="flex flex-col gap-3">
          <p className="text-zinc-300" role="status">
            {text.starting}
          </p>
          <button type="button" className={buttonClass} onClick={retry}>
            {text.tryAgain}
          </button>
        </div>
      ) : (
        <>
          <p className="text-zinc-300">
            <CommandText text={session.why ? text.closed[session.why].body : text.closedBody} />
          </p>
          {session.inAllowedServer && <p className="text-zinc-300">{text.officerHint}</p>}
        </>
      )}
      <SignedInBar name={session.viewAs.me.displayName} />
    </>
  );
}

/** A line with its slash commands (/attendance) drawn as code chips, so they read as commands to type. */
function CommandText({ text: line }: { text: string }) {
  return (
    <>
      {line.split(/(\/[a-z]+)/).map((part, i) =>
        i % 2 === 1 ? (
          <code key={i} className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[0.9em] text-zinc-100">
            {part}
          </code>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** The officer home page (D4): what's next, and each guild's setup, read only. */
function OfficerHome({ person, busy, onSignedOut, onClosed }: { person: Person; busy: BusyControl; onSignedOut: () => void; onClosed: () => void }) {
  // A query, so live updates (D6) refetch it in place.
  const query = useQuery({
    queryKey: ["home"],
    queryFn: fetchHome,
  });
  const home: ApiResult<HomeData> | { status: "loading" } = query.data ?? { status: "loading" };
  const bannerUp = useSetupBanner();
  const next = useSetupNext();
  const navigate = useNavigate();
  // Arriving on Home with setup unfinished (just signed in, or from a Discord link) goes on with setup (owner, 2026-12-30).
  const [firstPage] = useState(() => !pageOpened);
  const toSetup = firstPage && next !== null && home.status === "ok" && !home.data.today;
  useEffect(() => {
    if (toSetup) void navigate({ to: PAGES.setup, search: next.guildId ? { guild: next.guildId } : {}, replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toSetup]);
  useEffect(() => {
    // Signed out or refused since the session was read: show that page instead.
    if (home.status === "signedOut") onSignedOut();
    if (home.status === "closed") onClosed();
    // Only when the answer changes: the callbacks are new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [home]);

  let body: ReactNode = null;
  if (home.status === "loading") {
    body = (
      <p className="text-sm text-muted" role="status">
        {text.loading}
      </p>
    );
  } else if (home.status === "busy") {
    body = <Busy seconds={home.retryAfter} control={busy} />;
  } else if (home.status === "unreachable") {
    body = (
      <p className="text-zinc-300" role="alert">
        {text.unreachable}
      </p>
    );
  } else if (home.status === "ok" && toSetup) {
    body = null;
  } else if (home.status === "ok" && next?.guildId === null && !home.data.today) {
    body = <SetupStart next={next} servers={home.data.ownedServersWithoutGuild} />;
  } else if (home.status === "ok") {
    const { guilds, ownedServersWithoutGuild, today } = home.data;
    // The banner is the one way into setup while it's up (UX).
    body = today ? (
      <Today person={person} today={today} />
    ) : (
      <>
        {guilds.length > 0 ? (
          !guilds.some(setupUnfinished) && <p className="text-zinc-300">{text.nextPages}</p>
        ) : ownedServersWithoutGuild.length > 0 ? (
          <>
            {!bannerUp && (
              <Link to={PAGES.setup} className={buttonClass}>
                {text.ownerNext}
              </Link>
            )}
            <ul className="flex flex-col gap-1 text-sm text-muted">
              {ownedServersWithoutGuild.map((server) => (
                <li key={server.id}>{server.name ? text.serverLabel(server.name) : text.unknownServer}</li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-zinc-300">{text.noGuild}</p>
        )}
        {guilds.map((guild) => (
          <GuildCard key={guild.id} guild={guild} />
        ))}
      </>
    );
  }
  return <>{body}</>;
}

/** Home before any guild exists: what setup is, and the way in (owner and UX, 2026-12-30). */
function SetupStart({ next, servers }: { next: SetupNext; servers: HomeData["ownedServersWithoutGuild"] }) {
  const T = text.setupStart;
  const server = servers[0]?.name;
  return (
    <section aria-labelledby="setup-start" className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-5 sm:p-6">
      <div className="flex flex-col gap-1">
        {server && <p className="text-sm text-muted">{server}</p>}
        <h2 id="setup-start" className="text-xl font-semibold text-zinc-100">
          {T.startTitle}
        </h2>
      </div>
      <p className="text-zinc-300">{T.startBody}</p>
      <ol className="flex flex-col gap-1 text-sm text-zinc-300">
        {T.steps.map((step, i) => (
          <li key={step}>{`${i + 1}. ${step}`}</li>
        ))}
      </ol>
      <div>
        <Link to={PAGES.setup} search={next.guildId ? { guild: next.guildId } : {}} className={buttonClass}>
          {T.startButton}
        </Link>
      </div>
    </section>
  );
}

/** A guild still missing a Guild Leader role or a team: Home offers Continue setup, which resumes the wizard. */
const setupUnfinished = (guild: HomeGuild) => guild.leaderRoles.length === 0 || guild.hasTeams === false;

function GuildCard({ guild }: { guild: HomeGuild }) {
  // While the banner is up for this guild it's the one way back into setup (UX).
  const unfinished = setupUnfinished(guild) && !useSetupBanner(guild.id);
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4" aria-labelledby={`guild-${guild.id}`}>
      <h2 id={`guild-${guild.id}`} className="text-lg font-semibold">
        {guild.name}
      </h2>
      <UpdatedJustNow guildId={guild.id} />
      <p className="text-sm text-muted">{guild.serverName ? text.serverLabel(guild.serverName) : text.unknownServer}</p>
      <RoleList title={text.leaderRoles} roles={guild.leaderRoles} />
      <RoleList title={text.officerRoles} roles={guild.officerRoles} />
      {unfinished && <p className="text-sm text-zinc-300">{text.setupUnfinished}</p>}
      <div className="flex flex-wrap gap-2">
        {unfinished && (
          <Link to={PAGES.setup} search={{ guild: guild.id }} className={buttonClass}>
            {text.continueSetup}
          </Link>
        )}
        {guild.canViewRoster && (
          <Link to={PAGES.roster} search={{ guild: guild.id }} className={secondaryClass}>
            {text.viewRoster}
          </Link>
        )}
        <Link to={PAGES.settings} search={{ guild: guild.id }} className={secondaryClass}>
          {text.editSetup}
        </Link>
      </div>
    </section>
  );
}

function RoleList({ title, roles }: { title: string; roles: HomeRole[] }) {
  const hasUnknown = roles.some((role) => role.name === null);
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-sm font-medium text-zinc-300">{title}</h3>
      {roles.length === 0 ? (
        <p className="text-sm text-muted">{text.noRoles}</p>
      ) : (
        <>
          <ul className="flex flex-wrap gap-2">
            {roles.map((role) => (
              <li key={role.id} className="rounded-md bg-zinc-800 px-3 py-1 text-sm break-words">
                {role.name ?? text.unknownRole}
              </li>
            ))}
          </ul>
          {hasUnknown && <p className="text-sm text-muted">{text.unknownRoleNote}</p>}
        </>
      )}
    </div>
  );
}

export function SignInFailed() {
  const params = new URLSearchParams(window.location.search);
  const reason = params.get("reason") ?? "";
  const next = params.get("next") ?? "/";
  const known = Object.hasOwn(text.signInFailed, reason) && reason !== "unknown";
  const message = known ? text.signInFailed[reason as SignInFailureReason] : text.signInFailed.unknown;
  return (
    <Layout>
      <h2 className="text-xl font-semibold">{text.signInFailedTitle}</h2>
      <p className="text-zinc-300" role="alert">
        {message}
      </p>
      <div className="flex flex-col gap-3">
        {reason !== "unavailable" && reason !== "refused" && (
          <a className={buttonClass} href={signInHref(next)}>
            {text.tryAgain}
          </a>
        )}
        <a className={secondaryClass} href="/">
          {text.backHome}
        </a>
      </div>
    </Layout>
  );
}

const MENU: Record<MenuPage, { to: string; label: string; icon: ReactNode }> = {
  home: { to: PAGES.home, label: text.menu.home, icon: <Icon d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z" /> },
  schedule: { to: PAGES.schedule, label: text.menu.schedule, icon: <Icon d="M4 6h16v15H4zM4 10h16M8 3v5M16 3v5" /> },
  roster: {
    to: PAGES.roster,
    label: text.menu.roster,
    icon: <Icon d="M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M21 19v-1a4 4 0 0 0-3-3.9M16 3.1a3.5 3.5 0 0 1 0 6.8" />,
  },
  requests: { to: PAGES.requests, label: text.menu.requests, icon: <Icon d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /> },
  me: { to: PAGES.me, label: text.menu.me, icon: <Icon d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1" /> },
  setup: {
    to: PAGES.settings,
    label: text.menu.setup,
    icon: <Icon d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3.1 14H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3.1V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.1a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1" />,
  },
};

/** The menu page a path belongs to: a player is on the roster, a night on the schedule, setup in Settings. */
function sectionOf(path: string): MenuPage | undefined {
  if (path === PAGES.player) return "roster";
  if (path === PAGES.night) return "schedule";
  if (path === PAGES.setup) return "setup";
  return (Object.keys(MENU) as MenuPage[]).find((p) => MENU[p].to === path);
}

/** "Beta" beside the name on every page while the kinks are worked out (owner, 2026-12-30). */
export function BetaTag() {
  return <span className="rounded-md border border-indigo-500/60 bg-indigo-950/60 px-1.5 py-px text-[11px] font-semibold tracking-wide text-indigo-200 uppercase">{text.beta}</span>;
}

/** The Ready Check logo (branding/, served as /icon.svg), beside "Ready Check" (owner, 2026-12-30: the official logo, not the canvas's placeholder check). */
export function BrandCheck({ size = 32 }: { size?: number }) {
  return <img src="/icon.svg" alt="" width={size} height={size} className={size >= 40 ? "rounded-lg" : "rounded-md"} />;
}

/** A 24 px line icon; it never stands alone, its label is beside it. */
function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** E6.3: the waiting count for the menu, and the setup banner, refetched on live updates (the "menu" key). */
function useMenu(first: { waiting: number; setup: SetupNext | null }): { waiting: number; setup: SetupNext | null } {
  const menu = useQuery({
    queryKey: ["menu"],
    queryFn: async () => {
      const s = await fetchSession();
      return s.status === "open" ? { waiting: s.waiting, setup: s.setup } : first;
    },
    initialData: first,
    staleTime: Infinity,
  });
  return menu.data ?? first;
}

/**
 * Every signed-in page's frame (the design spec's app shell): a top bar with
 * the brand and the person's account menu, the pages as a side menu from
 * 1024 px and a tab bar below that. The current page is aria-current, never
 * marked by colour alone. A focused flow (the wizard) has no menu.
 */
function Shell({
  person,
  pages,
  waiting: first = 0,
  pill = null,
  setup: firstSetup = null,
  narrow,
  wide = false,
  tight = false,
  focus,
  children,
}: {
  person: Person;
  pages: MenuPage[];
  waiting?: number;
  pill?: string | null;
  setup?: SetupNext | null;
  narrow: boolean;
  wide?: boolean;
  tight?: boolean;
  focus: boolean;
  children: ReactNode;
}) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const { waiting, setup } = useMenu({ waiting: first, setup: firstSetup });
  const menu = !focus && pages.length > 0;
  const viewAs = useContext(ViewAsContext).state;
  const viewing = !!viewAs?.viewing;
  return (
    <div className="flex min-h-dvh flex-col">
      <header className={`sticky ${viewing ? "top-12" : "top-0"} z-20 flex h-14 items-center gap-3 border-b border-line bg-ground px-5 lg:h-16 lg:px-8`}>
        <Link to={PAGES.home} className="flex min-h-11 items-center gap-2.5">
          <BrandCheck />
          <h1 className="text-lg font-bold whitespace-nowrap">{text.appName}</h1>
          <BetaTag />
        </Link>
        {pill && (
          <span className="ml-3 hidden items-center gap-2 rounded-full border border-line px-3 py-1 text-sm text-zinc-300 lg:inline-flex">
            <span className="h-2 w-2 rounded-full bg-green-500" aria-hidden="true" />
            {pill}
          </span>
        )}
        <span className="grow" />
        {/* The top bar keeps their own name and avatar while viewing as someone (UX). */}
        <Account name={viewAs?.me.displayName ?? person.displayName} />
      </header>
      <div className="flex grow">
        {menu && (
          <nav data-side-menu aria-label={text.menu.label} className="hidden w-62 shrink-0 border-r border-line p-4 lg:block">
            <ul className="flex flex-col gap-1">
              {SIDE_ORDER.filter((p) => pages.includes(p)).map((page) => {
                const current = sectionOf(path) === page;
                return (
                  <li key={page}>
                    <Link
                      to={MENU[page].to}
                      aria-current={current ? "page" : undefined}
                      className={`flex min-h-11 items-center gap-3 rounded-[10px] px-3 font-medium ${current ? "bg-accent-soft text-white" : "text-zinc-300 hover:bg-zinc-900"}`}
                    >
                      {MENU[page].icon}
                      <span className="grow">
                        {MENU[page].label}
                        {page === "requests" && waiting > 0 && <span className="sr-only">{text.menu.waitingSuffix(waiting)}</span>}
                      </span>
                      {page === "requests" && waiting > 0 && (
                        <span className="rounded-full bg-accent px-2 text-xs leading-5 font-semibold text-white" aria-hidden="true">
                          {waiting}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        )}
        <div className="flex min-w-0 grow flex-col">
        {/* Before any guild exists, Home's Start setup card is the one prompt there (UX, 2026-12-30). */}
        {setup && !focus && !viewing && !(path === PAGES.home && setup.guildId === null) && <SetupBanner next={setup} />}
        <SetupProvider value={focus ? null : setup}>
        <main className={`mx-auto flex w-full min-w-0 flex-col px-4 lg:px-10 ${tight ? "gap-3 pt-3.5" : "gap-6 pt-6 lg:pt-10"} ${menu ? "pb-[calc(7rem+env(safe-area-inset-bottom))] lg:pb-14" : "pb-14"} ${narrow ? "max-w-[880px]" : wide ? "max-w-[1040px] xl:max-w-none" : "max-w-[1040px]"}`}>
          {children}
        </main>
        </SetupProvider>
        </div>
      </div>
      {menu && <TabBar pages={pages} path={path} waiting={waiting} />}
    </div>
  );
}

const SIDE_ORDER: MenuPage[] = ["home", "schedule", "roster", "requests", "setup", "me"];
/** The phone tab bar's own tabs; the rest go in More. */
const TABS: MenuPage[] = ["home", "schedule", "roster"];

function WaitingPill({ waiting, small }: { waiting: number; small?: boolean }) {
  return (
    <span className={`rounded-full bg-accent font-semibold text-white ${small ? "px-1.5 text-[11px] leading-4" : "px-2 text-xs leading-5"}`} aria-hidden="true">
      {waiting}
    </span>
  );
}

/**
 * Below 1024 px: Home, Schedule and Roster as tabs, and More, a sheet with
 * the rest (Requests with its count, Settings, My character) and Sign out.
 * More carries the waiting count too, so it's never missed.
 */
function TabBar({ pages, path, waiting }: { pages: MenuPage[]; path: string; waiting: number }) {
  const [more, setMore] = useState(false);
  const rest = SIDE_ORDER.filter((p) => pages.includes(p) && !TABS.includes(p));
  const inMore = rest.some((p) => sectionOf(path) === p);
  const showWaiting = rest.includes("requests") && waiting > 0;
  const tab = (page: MenuPage) => {
    const current = sectionOf(path) === page;
    return (
      <li key={page} className="flex-1">
        <Link to={MENU[page].to} aria-current={current ? "page" : undefined} className={`flex h-16 flex-col items-center justify-center gap-1 text-xs font-medium ${current ? "text-white" : "text-muted"}`}>
          {MENU[page].icon}
          <span className={current ? "underline decoration-2 underline-offset-4" : ""}>{MENU[page].label}</span>
        </Link>
      </li>
    );
  };
  return (
    <nav data-tab-bar aria-label={text.menu.label} className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-bar pb-[env(safe-area-inset-bottom)] lg:hidden">
      {more && (
        <div className="absolute inset-x-0 bottom-full border-t border-line bg-surface p-4 shadow-xl" id="more-sheet">
          <ul className="flex flex-col gap-1">
            {rest.map((page) => {
              const current = sectionOf(path) === page;
              return (
                <li key={page}>
                  <Link
                    to={MENU[page].to}
                    aria-current={current ? "page" : undefined}
                    onClick={() => setMore(false)}
                    className={`flex min-h-12 items-center gap-3 rounded-[10px] px-3 font-medium ${current ? "bg-accent-soft text-white" : "text-zinc-200"}`}
                  >
                    {MENU[page].icon}
                    <span className="grow">
                      {MENU[page].label}
                      {page === "requests" && waiting > 0 && <span className="sr-only">{text.menu.waitingSuffix(waiting)}</span>}
                    </span>
                    {page === "requests" && waiting > 0 && <WaitingPill waiting={waiting} />}
                  </Link>
                </li>
              );
            })}
            <li>
              <form method="post" action="/auth/signout">
                <button type="submit" className="flex min-h-12 w-full items-center rounded-[10px] px-3 text-left font-medium text-zinc-200">
                  {text.signOut}
                </button>
              </form>
            </li>
          </ul>
        </div>
      )}
      <ul className="flex">
        {TABS.filter((p) => pages.includes(p)).map(tab)}
        <li className="flex-1">
          <button
            type="button"
            aria-expanded={more}
            aria-controls="more-sheet"
            onClick={() => setMore((m) => !m)}
            className={`relative flex h-16 w-full flex-col items-center justify-center gap-1 text-xs font-medium ${more || inMore ? "text-white" : "text-muted"}`}
          >
            <Icon d="M5 12h.01M12 12h.01M19 12h.01" />
            <span className={inMore ? "underline decoration-2 underline-offset-4" : ""}>
              {text.menu.more}
              {showWaiting && <span className="sr-only">{text.menu.waitingSuffix(waiting)}</span>}
            </span>
            {showWaiting && (
              <span className="absolute top-2 left-1/2 ml-2">
                <WaitingPill waiting={waiting} small />
              </span>
            )}
          </button>
        </li>
      </ul>
    </nav>
  );
}

/** The person's name in the top bar, opening Sign out (it replaces the old "Signed in as" block). */
function Account({ name }: { name: string }) {
  const [open, setOpen] = useState(false);
  const viewAs = useContext(ViewAsContext);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), panel, button);
  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-11 max-w-48 items-center gap-2 rounded-[10px] px-2 font-medium hover:bg-zinc-900 sm:max-w-64"
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-800 text-sm font-bold text-white" aria-hidden="true">
          {[...name][0]?.toUpperCase()}
        </span>
        {/* Below 400 px the avatar stands for the name, so the brand and Beta tag fit on one line. */}
        <span className="sr-only min-[400px]:hidden">{`${text.account} ${name}`}</span>
        <span className="hidden truncate text-sm min-[400px]:inline">
          <span className="sr-only">{text.account} </span>
          {name}
        </span>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className="shrink-0">
          <path d="M3 4.5l3 3 3-3" fill="none" stroke="#a1a1aa" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div ref={panel} className="absolute right-0 z-30 mt-2 flex w-72 flex-col gap-3 rounded-xl border border-line bg-surface p-4 shadow-xl">
          {viewAs.state?.canViewAs && (
            <ViewAsMenuItem
              onOpen={() => {
                setOpen(false);
                viewAs.pick();
              }}
            />
          )}
          <Link to={PAGES.me} className="flex min-h-11 items-center rounded-[10px] px-2 font-medium text-zinc-100 hover:bg-zinc-900" onClick={() => setOpen(false)}>
            {text.menu.me}
          </Link>
          <a href={PAGES.guide} className="flex min-h-11 items-center rounded-[10px] px-2 font-medium text-zinc-100 hover:bg-zinc-900">
            {text.guideLink}
          </a>
          {/* Security, 2026-12-30: the policy is a tap away on every signed-in page. */}
          <a href={PAGES.privacy} className="flex min-h-11 items-center rounded-[10px] px-2 font-medium text-zinc-100 hover:bg-zinc-900">
            {text.privacyLink}
          </a>
          <a href={PAGES.terms} className="flex min-h-11 items-center rounded-[10px] px-2 font-medium text-zinc-100 hover:bg-zinc-900">
            {text.termsLink}
          </a>
          <SignedInBar name={name} />
        </div>
      )}
    </div>
  );
}
