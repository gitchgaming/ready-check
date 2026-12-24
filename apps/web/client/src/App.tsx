import { text } from "./text.js";

// D1's only page. Sign-in arrives in D2; until then its button is shown
// unavailable (aria-disabled, so it stays focusable and its status is read
// out), with words saying so (colour and state are never the only signal).
export function App() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-6 py-12">
      <header className="flex items-center gap-3">
        <img src="/icon.svg" alt="" width={48} height={48} className="rounded-lg" />
        <h1 className="text-3xl font-semibold">{text.appName}</h1>
      </header>
      <p className="text-lg text-zinc-300">{text.tagline}</p>
      <div className="flex flex-col gap-2">
        <button
          type="button"
          aria-disabled="true"
          aria-describedby="sign-in-status"
          className="min-h-11 cursor-not-allowed rounded-md bg-indigo-600 px-4 font-medium text-white opacity-60"
        >
          {text.signIn}
        </button>
        <p id="sign-in-status" className="text-sm text-zinc-400">
          {text.signInSoon}
        </p>
      </div>
      <p className="text-sm text-zinc-400">{text.rebuilding}</p>
    </main>
  );
}
