import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { LiveUpdates, UpdatedJustNow } from "./LiveUpdates.js";
import { PAGES } from "./pages.js";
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
} from "./session.js";
import { text, type SignInFailureReason } from "./text.js";

// The front page (signed out, the officer home, or "isn't open yet"), the
// sign-in failure page, and what every page shares: the layout, and the
// gate that shows a page only to someone the site lets in (router.tsx
// puts them on their paths).

export function Layout({ children, top = false, wide = false }: { children: ReactNode; top?: boolean; wide?: boolean }) {
  // wide (E6.1's roster): the phone column, widening from about 1024 px.
  return (
    <main className={`mx-auto flex min-h-dvh ${wide ? "max-w-md lg:max-w-5xl" : "max-w-md"} flex-col gap-6 px-4 py-12 sm:px-6 ${top ? "" : "justify-center"}`}>
      <header className="flex items-center gap-3">
        <img src="/icon.svg" alt="" width={48} height={48} className="rounded-lg" />
        <h1 className="text-3xl font-semibold">{text.appName}</h1>
      </header>
      {children}
    </main>
  );
}

export const buttonClass =
  "inline-flex min-h-11 items-center justify-center rounded-md bg-indigo-600 px-4 font-medium text-white hover:bg-indigo-500 disabled:opacity-50";
export const secondaryClass =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-zinc-600 px-4 font-medium text-zinc-100 hover:bg-zinc-800 disabled:opacity-50";
export const dangerClass =
  "inline-flex min-h-11 items-center justify-center rounded-md bg-red-700 px-4 font-medium text-white hover:bg-red-600 disabled:opacity-50";

export function Home() {
  return <Gate open={(person, control) => <OfficerHome person={person} busy={control.busy} onSignedOut={control.signedOut} onClosed={control.reload} />} />;
}

/** What a page behind the gate can ask of it: reload the session, or show the signed-out page. */
export type GateControl = { busy: BusyControl; signedOut: () => void; reload: () => void };

/**
 * Shows `open` only to someone the site lets in; everyone else gets the
 * signed-out page, "isn't open yet", or a busy or unreachable note.
 */
export function Gate({ open, top = false, wide = false }: { open: (person: Person, control: GateControl) => ReactNode; top?: boolean; wide?: boolean }) {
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
  // Live updates closed the page because access changed while it was open (D6).
  const [accessChanged, setAccessChanged] = useState(false);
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
  return (
    <Layout top={top && session.status === "open"} wide={wide && session.status === "open"}>
      {live ? (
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
      )}
    </Layout>
  );
}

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
        <p className="text-sm text-zinc-400" role="status">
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
          <p className="text-lg text-zinc-300">{text.tagline}</p>
          {session.ended && (
            <p className="text-zinc-300" role="status">
              {text.ended}
            </p>
          )}
          <a className={buttonClass} href={signInHref(currentPath())}>
            {text.signIn}
          </a>
          <p className="text-sm text-zinc-400">{text.closedRebuilding}</p>
        </>
      );
    case "closed":
      return <Closed session={session} accessChanged={accessChanged} retry={() => busy.retry()} />;
    case "open":
      return (
        <>
          <Menu pages={session.pages} waiting={session.waiting} />
          {open(session.person)}
        </>
      );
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
      <p className="text-sm text-zinc-400">{text.switchAccount}</p>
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
      <h2 className="text-xl font-semibold">{text.closedTitle}</h2>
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
          <p className="text-zinc-300">{text.closedRebuilding}</p>
          <p className="text-zinc-300">{text.raiders}</p>
          {session.inAllowedServer && <p className="text-zinc-300">{text.officerHint}</p>}
        </>
      )}
      <SignedInBar name={session.person.displayName} />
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
      <p className="text-sm text-zinc-400" role="status">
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
  } else if (home.status === "ok") {
    const { guilds, ownedServersWithoutGuild } = home.data;
    body = (
      <>
        {guilds.length > 0 ? (
          <p className="text-zinc-300">{text.nextPages}</p>
        ) : ownedServersWithoutGuild.length > 0 ? (
          <>
            <Link to={PAGES.setup} className={buttonClass}>
              {text.ownerNext}
            </Link>
            <ul className="flex flex-col gap-1 text-sm text-zinc-400">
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
  return (
    <>
      {body}
      <SignedInBar name={person.displayName} />
    </>
  );
}

function GuildCard({ guild }: { guild: HomeGuild }) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-zinc-700 p-4" aria-labelledby={`guild-${guild.id}`}>
      <h2 id={`guild-${guild.id}`} className="text-lg font-semibold">
        {guild.name}
      </h2>
      <UpdatedJustNow guildId={guild.id} />
      <p className="text-sm text-zinc-400">{guild.serverName ? text.serverLabel(guild.serverName) : text.unknownServer}</p>
      <RoleList title={text.leaderRoles} roles={guild.leaderRoles} />
      <RoleList title={text.officerRoles} roles={guild.officerRoles} />
      {siteFeatures().freelancers && (guild.freelancersWithNoTeam ?? 0) > 0 && (
        <p className="text-sm text-amber-200">
          {text.freelancersWithNoTeam(guild.freelancersWithNoTeam!)}{" "}
          {guild.hasTeams === false ? (
            text.freelancersAddTeamFirst
          ) : (
            <Link to={PAGES.roster} search={{ guild: guild.id }} className="text-indigo-300 underline">
              {text.freelancersWithNoTeamDo}
            </Link>
          )}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {guild.canViewRoster && (
          <Link to={PAGES.roster} search={{ guild: guild.id }} className={secondaryClass}>
            {text.viewRoster}
          </Link>
        )}
        <Link to={PAGES.setup} search={{ guild: guild.id }} className={secondaryClass}>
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
        <p className="text-sm text-zinc-400">{text.noRoles}</p>
      ) : (
        <>
          <ul className="flex flex-wrap gap-2">
            {roles.map((role) => (
              <li key={role.id} className="rounded-md bg-zinc-800 px-3 py-1 text-sm break-words">
                {role.name ?? text.unknownRole}
              </li>
            ))}
          </ul>
          {hasUnknown && <p className="text-sm text-zinc-400">{text.unknownRoleNote}</p>}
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

const MENU: Record<MenuPage, { to: string; label: string }> = {
  home: { to: PAGES.home, label: text.menu.home },
  roster: { to: PAGES.roster, label: text.menu.roster },
  requests: { to: PAGES.requests, label: text.menu.requests },
  setup: { to: PAGES.setup, label: text.menu.setup },
};

/**
 * E6.1: the pages this person can open, on every signed-in page. One row
 * that wraps on a phone; the current page is underlined and aria-current,
 * never marked by colour alone.
 */
export function Menu({ pages, waiting: first = 0 }: { pages: MenuPage[]; waiting?: number }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  // E6.3: the waiting count, refetched on live updates (the "menu" key).
  const count = useQuery({
    queryKey: ["menu"],
    queryFn: async () => {
      const s = await fetchSession();
      return s.status === "open" ? s.waiting : first;
    },
    initialData: first,
    staleTime: Infinity,
    enabled: pages.includes("requests"),
  });
  const waiting = count.data ?? first;
  return (
    <nav aria-label={text.menu.label}>
      <ul className="flex flex-wrap gap-2">
        {pages.map((page) => {
          const { to } = MENU[page];
          const label = page === "requests" && waiting > 0 ? text.menu.requestsWaiting(waiting) : MENU[page].label;
          const current = path === to;
          return (
            <li key={page}>
              <Link
                to={to}
                aria-current={current ? "page" : undefined}
                className={`inline-flex min-h-11 items-center rounded-md px-3 font-medium hover:bg-zinc-800 ${current ? "text-white underline decoration-2 underline-offset-4" : "text-zinc-300"}`}
              >
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
