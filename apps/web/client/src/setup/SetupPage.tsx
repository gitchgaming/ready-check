import { createContext, useContext, useEffect, useState } from "react";
import { SavedFlash, useAutoClose } from "../components/Saved.js";
import { Link, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Gate, ghostClass, secondaryClass, type GateControl } from "../App.js";
import { PAGES } from "../pages.js";
import type { ApiResult, ChangeResult, Person, SetupData } from "../session.js";
import { text } from "../text.js";
import { getSetup, type Settle, type Toast, type UndoWith } from "./api.js";
import { ApiProblem, Loading, Select, Step, type Server } from "./parts.js";
import { Wizard } from "./Wizard.js";

// /setup is the setup wizard (Wizard.tsx). This file holds what the wizard
// and Settings share: answering a change (settle, Undo, the toast and the
// notice), choosing the server and guild, and the server picker. Every
// change saves at once and offers Undo until the next change or until it's
// closed; a change that takes someone's access asks first.

const T = text.setup;


export function SetupPage() {
  // Every way into setup is the step-by-step wizard; without ?step= it carries on where setup stopped.
  return <Gate bare open={(person, control) => <Wizard person={person} control={control} />} />;
}


/** What the page says after a change that didn't go through. */
function failureMessage(result: Exclude<ChangeResult<unknown>, { status: "ok" }>): string {
  switch (result.status) {
    case "conflict":
      return T.conflict;
    case "notMappable":
      return T.reason[result.reason];
    case "nameTaken":
      return T.nameTaken;
    case "nightsWontMove":
      return T.nightsWontMove(result.why, result.team, result.date);
    case "invalid":
      return result.field === "name"
        ? T.invalidName
        : result.field === "timezone"
          ? T.invalidTimezone
          : result.field === "alertsChannelId"
            ? T.channelGone
            : T.failed;
    case "busy":
      return text.busy(result.retryAfter);
    case "cantPost":
      return T.cantPostIn(result.missing.map((p) => T.permission[p]).join(", "));
    case "closed":
      return T.notAllowed;
    default:
      return T.failed;
  }
}

/** The page's answers to changes: settle, Undo, the toast and the notice, shared by the page and the wizard. */
export function useSetupState(control: GateControl) {
  const queries = useQueryClient();
  const [toast, setToast] = useState<Toast>();
  const [notice, setNotice] = useState<string>();
  const [lockedOut, setLockedOut] = useState(false);

  const refresh = () => queries.invalidateQueries();

  /**
   * Handles a change's answer: true when it went through. Otherwise it says
   * why, shows the latest, and hands sign-out and refusals to the gate.
   */
  const settle: Settle = async (result) => {
    if (result.status === "ok") {
      setNotice(undefined);
      await refresh();
      return true;
    }
    if (result.status === "signedOut") {
      control.signedOut();
      return false;
    }
    if (result.status === "closed" && result.reason !== "not_allowed") {
      control.reload();
      return false;
    }
    setToast(undefined);
    setNotice(failureMessage(result));
    await refresh();
    return false;
  };

  /** Undo, which a lost session or lost access can't do any more. */
  const undoWith: UndoWith = (call, done) => async () => {
    const result = await call();
    if (result.status === "signedOut" || result.status === "closed") {
      setToast(undefined);
      setLockedOut(true);
      return;
    }
    if (await settle(result)) setToast({ message: done });
  };

  return { settle, undoWith, toast, setToast, notice, setNotice, lockedOut, setLockedOut };
}

export type SetupState = ReturnType<typeof useSetupState>;

/** The server and guild the page works on: from the guild in the link, or the only one (of the only server, or of them all). */
export function useSetupChoice(guildFromLink: string | undefined) {
  const setup = useQuery({ queryKey: ["setup"], queryFn: getSetup });
  const [serverId, setServerId] = useState<string>();
  const [guildId, setGuildId] = useState<string | undefined>(guildFromLink);
  const servers = setup.data?.status === "ok" ? setup.data.data.servers : [];
  const server =
    servers.find((s) => s.id === serverId) ??
    servers.find((s) => s.guilds.some((g) => g.id === guildId)) ??
    (servers.length === 1 ? servers[0] : undefined) ??
    // Several servers but one guild among them (a new owner's usual case): that guild's.
    (servers.flatMap((s) => s.guilds).length === 1 ? servers.find((s) => s.guilds.length === 1) : undefined);
  const guildChoice = server?.guilds.find((g) => g.id === guildId) ?? (server?.guilds.length === 1 ? server.guilds[0] : undefined);
  return { setup, server, guildChoice, setServerId, setGuildId };
}

export function LockedOut() {
  return (
    <>
      <h2 className="text-xl font-semibold">{T.title}</h2>
      <p className="text-zinc-300" role="status">
        {T.lockedOut}
      </p>
      <Link to={PAGES.home} className={secondaryClass}>
        {text.backHome}
      </Link>
    </>
  );
}

export function Notice({ notice }: { notice: string | undefined }) {
  if (!notice) return null;
  return (
    <p className="rounded-md border border-amber-500 p-3 text-amber-200" role="alert">
      {notice}
    </p>
  );
}

/** The change's toast, with Undo while it can, and room under the page so it never covers its end. */
/**
 * The toast, centred on the page's column. `inWizard`: above the pinned bar
 * on phones, and from 640 px in the step's column, just above its buttons
 * (the owner's 2026-12-30 test: floating, it sat on its own centre and
 * could cover the buttons).
 */
/** The latest change's answer, for the headings' "Saved ✓". */
export const SavedContext = createContext<Toast | undefined>(undefined);

/** "Saved ✓" beside a group's heading for about two seconds after its change (screen readers hear the toast's words instead). */
export function Saved({ name }: { name: string }) {
  const toast = useContext(SavedContext);
  return <SavedFlash when={toast?.quiet === name ? toast : undefined} />;
}

export function ToastBar({ toast, onClose, inWizard = false }: { toast: Toast | undefined; onClose: () => void; inWizard?: boolean }) {
  const hold = useAutoClose(toast && !toast.quiet ? toast : undefined, onClose);
  if (!toast) return null;
  if (toast.quiet)
    return (
      <p role="status" className="sr-only">
        {toast.message}
      </p>
    );
  return (
    <>
      {/* Room below the page while a toast stays, so it never covers the end of the page. */}
      <div aria-hidden="true" className={`h-20 shrink-0 ${inWizard ? "sm:hidden" : "lg:h-14"}`} />
      <div
        {...hold}
        className={`fixed inset-x-3 z-30 mx-auto flex items-center gap-2 rounded-xl border border-line-strong bg-surface px-4 py-2 shadow-xl ${
          inWizard ? "bottom-24 max-w-[600px] sm:static sm:mx-0 sm:max-w-none sm:shadow-none" : "bottom-20 max-w-[616px] lg:bottom-6"
        }`}
        role="status"
      >
        <p className="grow break-words">{toast.message}</p>
        {toast.undo && (
          <button
            type="button"
            className={ghostClass}
            onClick={() => {
              const undo = toast.undo;
              onClose();
              void undo?.();
            }}
          >
            {T.undo}
          </button>
        )}
        <button type="button" className={secondaryClass} onClick={onClose}>
          {T.close}
        </button>
      </div>
    </>
  );
}

export function useApiRefusal(result: ApiResult<unknown> | undefined, control: GateControl) {
  useEffect(() => {
    if (result?.status === "signedOut") control.signedOut();
    if (result?.status === "closed" && result.reason !== "not_allowed") control.reload();
    // Only when the answer changes: the callbacks are new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);
}

/** Step 1's body: loading, a problem, none, the only server, or a picker. */
export function ServerPicker({
  result,
  server,
  onPick,
}: {
  result: ApiResult<SetupData> | undefined;
  server: Server | undefined;
  onPick: (id: string) => void;
}) {
  if (result === undefined) return <Loading />;
  if (result.status !== "ok") return <ApiProblem result={result} />;
  const { servers } = result.data;
  if (servers.length === 0) return <p className="text-zinc-300">{T.noServers}</p>;
  // One server: the guild form's server card names it, so nothing here (owner feedback, 2026-12-30: it read twice).
  if (servers.length === 1) return null;
  return (
    <Select
      label={T.serverPicker}
      placeholder={T.pickServer}
      value={server?.id ?? ""}
      options={servers.map((s) => ({ id: s.id, label: s.name ?? text.unknownServer }))}
      onChange={onPick}
    />
  );
}

