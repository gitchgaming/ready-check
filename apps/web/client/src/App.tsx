import { useEffect, useState, type ReactNode } from "react";
import { fetchSession, signInHref, type SessionState } from "./session.js";
import { text, type SignInFailureReason } from "./text.js";

// The pages until a router arrives with more of them (D5): the front page
// and the sign-in failure page.
export function App() {
  return window.location.pathname === "/signin-failed" ? <SignInFailed /> : <Home />;
}

function Layout({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-6 py-12">
      <header className="flex items-center gap-3">
        <img src="/icon.svg" alt="" width={48} height={48} className="rounded-lg" />
        <h1 className="text-3xl font-semibold">{text.appName}</h1>
      </header>
      {children}
    </main>
  );
}

const buttonClass =
  "inline-flex min-h-11 items-center justify-center rounded-md bg-indigo-600 px-4 font-medium text-white hover:bg-indigo-500";
const secondaryClass =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-zinc-600 px-4 font-medium text-zinc-100 hover:bg-zinc-800";

function Home() {
  const [session, setSession] = useState<SessionState>({ status: "loading" });
  useEffect(() => {
    fetchSession().then(setSession, () => setSession({ status: "unreachable" }));
  }, []);
  return (
    <Layout>
      <p className="text-lg text-zinc-300">{text.tagline}</p>
      {session.status === "loading" && (
        <p className="text-sm text-zinc-400" role="status">
          {text.loading}
        </p>
      )}
      {session.status === "unreachable" && (
        <p className="text-zinc-300" role="alert">
          {text.unreachable}
        </p>
      )}
      {session.status === "signedOut" && (
        <a className={buttonClass} href={signInHref("/")}>
          {text.signIn}
        </a>
      )}
      {session.status === "signedIn" && (
        <div className="flex flex-col gap-3">
          <p>{text.signedInAs(session.person.displayName)}</p>
          <p className="text-sm text-zinc-400">{text.whatsNext}</p>
          <form method="post" action="/auth/signout">
            <button type="submit" className={secondaryClass}>
              {text.signOut}
            </button>
          </form>
        </div>
      )}
      <p className="text-sm text-zinc-400">{text.rebuilding}</p>
    </Layout>
  );
}

function SignInFailed() {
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
