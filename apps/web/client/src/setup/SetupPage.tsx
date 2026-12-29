import { useEffect, useState } from "react";
import { Link, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Gate, SignedInBar, secondaryClass, type GateControl } from "../App.js";
import { PAGES } from "../pages.js";
import type { ApiResult, ChangeResult, Person, SetupData } from "../session.js";
import { text } from "../text.js";
import { getSetup, type Settle, type Toast, type UndoWith } from "./api.js";
import { GuildStep } from "./GuildStep.js";
import { ApiProblem, Loading, Select, Step, type Server } from "./parts.js";
import { GuildRoles } from "./RoleSteps.js";
import { JoinSettings } from "./JoinSettings.js";
import { Teams } from "./Teams.js";
import { Wizard } from "./Wizard.js";

// D5: the guild setup page, one column of numbered steps that works at
// 360 px. 1: the server. 2: the guild (the owner creates it; the owner or
// a guild leader fixes its name and timezone). 3: Guild Leader roles (the
// owner or a guild leader). 4: Officer roles (guild leaders). Every change
// saves at once and offers Undo until the next change or until it's
// closed. An unmap that takes someone's access asks first, on the page.

const T = text.setup;


export function SetupPage() {
  const search = useSearch({ from: "/setup" });
  // ?step= opens the step-by-step wizard; without it, every step on one page.
  if (search.step) return <Gate top wide open={(person, control) => <Wizard person={person} control={control} />} />;
  return <Gate top open={(person, control) => <Setup person={person} control={control} />} />;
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

/** The server and guild the page works on: from the guild in the link, or the only one. */
export function useSetupChoice(guildFromLink: string | undefined) {
  const setup = useQuery({ queryKey: ["setup"], queryFn: getSetup });
  const [serverId, setServerId] = useState<string>();
  const [guildId, setGuildId] = useState<string | undefined>(guildFromLink);
  const servers = setup.data?.status === "ok" ? setup.data.data.servers : [];
  const server =
    servers.find((s) => s.id === serverId) ??
    servers.find((s) => s.guilds.some((g) => g.id === guildId)) ??
    (servers.length === 1 ? servers[0] : undefined);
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
export function ToastBar({ toast, onClose }: { toast: Toast | undefined; onClose: () => void }) {
  if (!toast) return null;
  return (
    <>
      <div
        className="fixed inset-x-0 bottom-0 z-10 mx-auto flex max-w-md items-center gap-2 border-t border-zinc-600 bg-zinc-900 px-6 py-3"
        role="status"
      >
        <p className="grow break-words">{toast.message}</p>
        {toast.undo && (
          <button
            type="button"
            className={secondaryClass}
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

function Setup({ person, control }: { person: Person; control: GateControl }) {
  const search = useSearch({ from: "/setup" });
  const { settle, undoWith, toast, setToast, notice, lockedOut, setLockedOut } = useSetupState(control);
  const { setup, server, guildChoice, setServerId, setGuildId } = useSetupChoice(search.guild);

  useApiRefusal(setup.data, control);

  if (lockedOut) return <LockedOut />;

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link to={PAGES.home} className="min-h-11 min-w-11 content-center self-start pr-2 text-sm text-indigo-300 underline">
          {T.home}
        </Link>
        <h2 className="text-2xl font-semibold">{T.title}</h2>
        <Link
          to={PAGES.setup}
          search={{ ...(guildChoice ? { guild: guildChoice.id } : {}), step: "guild" }}
          className="min-h-11 content-center self-start text-sm text-indigo-300 underline"
        >
          {text.wizard.open}
        </Link>
      </div>
      <Notice notice={notice} />
      <Step title={T.stepServer}>
        <ServerPicker
          result={setup.data}
          server={server}
          onPick={(id) => {
            setServerId(id);
            setGuildId(undefined);
          }}
        />
        <p className="text-sm text-zinc-400">{T.serverHint}</p>
      </Step>
      {server && (
        <GuildStep
          key={server.id}
          server={server}
          guildId={guildChoice?.id}
          onPick={setGuildId}
          settle={settle}
          onToast={setToast}
        />
      )}
      {server && guildChoice && (
        <GuildRoles key={guildChoice.id} guildId={guildChoice.id} control={control} settle={settle} onToast={setToast} undoWith={undoWith} onLockedOut={() => setLockedOut(true)} />
      )}
      {server && guildChoice && <Teams key={`teams-${guildChoice.id}`} guildId={guildChoice.id} settle={settle} onToast={setToast} undoWith={undoWith} />}
      {server && guildChoice && <JoinSettings key={`joins-${guildChoice.id}`} guildId={guildChoice.id} settle={settle} onToast={setToast} />}
      <ToastBar toast={toast} onClose={() => setToast(undefined)} />
      <SignedInBar name={person.displayName} />
      {toast && <div className="h-24" aria-hidden="true" />}
    </>
  );
}

/** A read that was refused or signed out hands over to the gate. */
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
  if (servers.length === 1) return <p className="font-medium">{server?.name ?? text.unknownServer}</p>;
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

