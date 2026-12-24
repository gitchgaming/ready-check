import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Gate, SignedInBar, buttonClass, dangerClass, secondaryClass, type GateControl } from "../App.js";
import { Combobox, type ComboOption } from "../components/Combobox.js";
import { PAGES } from "../pages.js";
import {
  sendApi,
  type ApiResult,
  type ChangeResult,
  type GuildSetup,
  type Level,
  type MappedRole,
  type Person,
  type ServerRole,
  type SetupData,
  type UnmapPreview,
} from "../session.js";
import {
  getGuild,
  getHolders,
  getSetup,
  getUnmapPreview,
  rolePath,
  type CreatedGuild,
  type MapRole,
  type Run,
  type Settle,
  type Submit,
  type Toast,
  type UndoWith,
  type Unmap,
  type UnmapRole,
} from "./api.js";

type HolderResult = Awaited<ReturnType<typeof getHolders>> | undefined;
import { text } from "../text.js";
import { browserZone, zoneLabel, zones } from "../timezones.js";

// D5: the guild setup page, one column of numbered steps that works at
// 360 px. 1: the server. 2: the guild (the owner creates it; the owner or
// a guild leader fixes its name and timezone). 3: Guild Leader roles (the
// owner or a guild leader). 4: Officer roles (guild leaders). Every change
// saves at once and offers Undo until the next change or until it's
// closed. An unmap that takes someone's access asks first, on the page.

const T = text.setup;

export function SetupPage() {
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
    case "invalid":
      return result.field === "name" ? T.invalidName : result.field === "timezone" ? T.invalidTimezone : T.failed;
    case "busy":
      return text.busy(result.retryAfter);
    case "closed":
      return T.notAllowed;
    default:
      return T.failed;
  }
}

function Setup({ person, control }: { person: Person; control: GateControl }) {
  const search = useSearch({ from: "/setup" });
  const queries = useQueryClient();
  const setup = useQuery({ queryKey: ["setup"], queryFn: getSetup });
  const [serverId, setServerId] = useState<string>();
  const [guildId, setGuildId] = useState<string | undefined>(search.guild);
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

  const servers = setup.data?.status === "ok" ? setup.data.data.servers : [];
  // Pick the server from the guild in the link, or the only one.
  const server =
    servers.find((s) => s.id === serverId) ??
    servers.find((s) => s.guilds.some((g) => g.id === guildId)) ??
    (servers.length === 1 ? servers[0] : undefined);
  const guildChoice = server?.guilds.find((g) => g.id === guildId) ?? (server?.guilds.length === 1 ? server.guilds[0] : undefined);

  useApiRefusal(setup.data, control);

  if (lockedOut) {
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

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link to={PAGES.home} className="min-h-11 content-center text-sm text-indigo-300 underline">
          {text.backHome}
        </Link>
        <h2 className="text-2xl font-semibold">{T.title}</h2>
      </div>
      {notice && (
        <p className="rounded-md border border-amber-500 p-3 text-amber-200" role="alert">
          {notice}
        </p>
      )}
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
      {toast && (
        <div
          className="sticky bottom-4 flex flex-wrap items-center gap-3 rounded-md border border-zinc-600 bg-zinc-900 p-3"
          role="status"
        >
          <p className="grow">{toast.message}</p>
          {toast.undo && (
            <button
              type="button"
              className={secondaryClass}
              onClick={() => {
                const undo = toast.undo;
                setToast(undefined);
                void undo?.();
              }}
            >
              {T.undo}
            </button>
          )}
          <button type="button" className={secondaryClass} onClick={() => setToast(undefined)}>
            {T.close}
          </button>
        </div>
      )}
      <SignedInBar name={person.displayName} />
    </>
  );
}

/** A read that was refused or signed out hands over to the gate. */
function useApiRefusal(result: ApiResult<unknown> | undefined, control: GateControl) {
  useEffect(() => {
    if (result?.status === "signedOut") control.signedOut();
    if (result?.status === "closed" && result.reason !== "not_allowed") control.reload();
    // Only when the answer changes: the callbacks are new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);
}

/** Step 1's body: loading, a problem, none, the only server, or a picker. */
function ServerPicker({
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

function Step({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-zinc-700 p-4">
      <h3 className="text-lg font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Loading() {
  return (
    <p className="text-sm text-zinc-400" role="status">
      {text.loading}
    </p>
  );
}

function ApiProblem({ result }: { result: Exclude<ApiResult<unknown>, { status: "ok" }> }) {
  const message =
    result.status === "busy" ? text.busy(result.retryAfter) : result.status === "closed" ? T.notAllowed : text.unreachable;
  return (
    <p className="text-zinc-300" role="alert">
      {message}
    </p>
  );
}

function Select({
  label,
  value,
  options,
  onChange,
  placeholder,
}: {
  label: string;
  placeholder: string;
  value: string;
  options: { id: string; label: string }[];
  onChange: (id: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium text-zinc-300">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-11 rounded-md border border-zinc-600 bg-zinc-900 px-3 text-base text-zinc-100"
      >
        {value === "" && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

type Server = SetupData["servers"][number];

/** Step 2: the guild. The owner creates one; the owner or a guild leader fixes its name and timezone. */
function GuildStep({
  server,
  guildId,
  onPick,
  settle,
  onToast,
}: {
  server: Server;
  guildId: string | undefined;
  onPick: (id: string) => void;
  settle: Settle;
  onToast: (toast: Toast | undefined) => void;
}) {
  const [creating, setCreating] = useState(false);
  const guild = useQuery({
    queryKey: ["guild", guildId],
    queryFn: () => getGuild(guildId!),
    enabled: guildId !== undefined,
  });
  const [editing, setEditing] = useState(false);
  const setupData = guild.data?.status === "ok" ? guild.data.data : undefined;

  const create = async (name: string, timezone: string) => {
    onToast(undefined);
    const result = await sendApi<CreatedGuild>("POST", "/api/guilds", {
      serverId: server.id,
      name,
      timezone,
    });
    if (!(await settle(result)) || result.status !== "ok") return false;
    setCreating(false);
    onPick(result.data.guild.id);
    onToast({ message: T.created(result.data.guild.name) });
    return true;
  };

  const save = async (name: string, timezone: string) => {
    if (!setupData) return false;
    onToast(undefined);
    const changes = {
      ...(name !== setupData.guild.name ? { name } : {}),
      ...(timezone !== setupData.guild.timezone ? { timezone } : {}),
    };
    const ok = await settle(await sendApi("PATCH", `/api/guilds/${setupData.guild.id}`, changes));
    if (ok) {
      setEditing(false);
      onToast({ message: T.saved });
    }
    return ok;
  };

  const noGuild = server.guilds.length === 0;
  return (
    <Step title={T.stepGuild}>
      {noGuild && !server.youOwn && <p className="text-zinc-300">{T.askOwner}</p>}
      {server.guilds.length > 1 && (
        <Select
          label={T.guildPicker}
          placeholder={T.pickGuild}
          value={guildId ?? ""}
          options={server.guilds.map((g) => ({ id: g.id, label: g.name }))}
          onChange={onPick}
        />
      )}
      {guildId && guild.data === undefined && <Loading />}
      {guild.data && guild.data.status !== "ok" && <ApiProblem result={guild.data} />}
      {setupData && !editing && (
        <div className="flex flex-col gap-1">
          <p className="text-lg font-medium break-words">{setupData.guild.name}</p>
          <p className="text-sm text-zinc-400">{zoneLabel(setupData.guild.timezone)}</p>
          {setupData.can.mapLeaderRoles && (
            <button type="button" className={`${secondaryClass} mt-2 self-start`} onClick={() => setEditing(true)}>
              {T.edit}
            </button>
          )}
        </div>
      )}
      {setupData && editing && (
        <GuildForm
          initialName={setupData.guild.name}
          initialZone={setupData.guild.timezone}
          submitLabel={T.save}
          onSubmit={save}
          onCancel={() => setEditing(false)}
        />
      )}
      {server.youOwn && (noGuild || creating) && (
        <GuildForm
          title={T.createTitle}
          initialName=""
          initialZone={browserZone()}
          submitLabel={T.create}
          onSubmit={create}
          onCancel={noGuild ? undefined : () => setCreating(false)}
        />
      )}
      {server.youOwn && !noGuild && !creating && (
        <button type="button" className={`${secondaryClass} self-start`} onClick={() => setCreating(true)}>
          {T.newGuild}
        </button>
      )}
    </Step>
  );
}

function GuildForm({
  title,
  initialName,
  initialZone,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  title?: string;
  initialName: string;
  initialZone: string;
  submitLabel: string;
  onSubmit: Submit;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [zone, setZone] = useState(initialZone);
  const [saving, setSaving] = useState(false);
  const options = useMemo<ComboOption[]>(
    () => zones().map((z) => ({ id: z.id, label: z.label, note: z.now, keywords: z.keywords })),
    [],
  );
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    await onSubmit(name, zone).finally(() => setSaving(false));
  };
  return (
    <form className="flex flex-col gap-3" onSubmit={submit}>
      {title && <h4 className="font-medium">{title}</h4>}
      <label className="flex flex-col gap-1 text-sm font-medium text-zinc-300">
        {T.guildName}
        <input
          type="text"
          required
          minLength={2}
          maxLength={50}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="min-h-11 rounded-md border border-zinc-600 bg-zinc-900 px-3 text-base text-zinc-100"
        />
      </label>
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium text-zinc-300">{T.timezone}</p>
        <p className="font-medium">{zoneLabel(zone)}</p>
        <Combobox label={T.searchTimezones} options={options} onPick={(o) => setZone(o.id)} />
        <p className="text-sm text-zinc-400">{T.timezoneHint}</p>
      </div>
      <div className="flex flex-wrap gap-3">
        <button type="submit" className={buttonClass} disabled={saving}>
          {saving ? T.saving : submitLabel}
        </button>
        {onCancel && (
          <button type="button" className={secondaryClass} onClick={onCancel}>
            {T.cancel}
          </button>
        )}
      </div>
    </form>
  );
}

/** Steps 3 and 4: the guild's Guild Leader and Officer roles. */
function GuildRoles({
  guildId,
  control,
  settle,
  onToast,
  undoWith,
  onLockedOut,
}: {
  guildId: string;
  control: GateControl;
  settle: Settle;
  onToast: (toast: Toast | undefined) => void;
  undoWith: UndoWith;
  onLockedOut: () => void;
}) {
  const guild = useQuery({
    queryKey: ["guild", guildId],
    queryFn: () => getGuild(guildId),
  });
  useApiRefusal(guild.data, control);
  if (guild.data?.status !== "ok") return null;
  const data = guild.data.data;
  const path = (level: Level, roleId: string) => rolePath(guildId, level, roleId);

  const map: MapRole = async (level, role) => {
    onToast(undefined);
    const before = role.mappedAs;
    if (!(await settle(await sendApi("PUT", path(level, role.id))))) return;
    const undo = before
      ? undoWith(() => sendApi("PUT", path(before, role.id)), T.undone)
      : undoWith(() => sendApi("DELETE", path(level, role.id)), T.undone);
    onToast({ message: before ? T.moved(role.name) : T.mapped(role.name), undo });
  };

  const unmap: UnmapRole = async (level, mapped, includesYou) => {
    onToast(undefined);
    const result = await sendApi("DELETE", path(level, mapped.roleId));
    if (result.status === "ok" && includesYou) {
      onLockedOut();
      return;
    }
    if (!(await settle(result))) return;
    const name = mapped.name ?? T.deletedRole;
    // A deleted role can't be mapped again, so it has no Undo.
    const undo = mapped.name === null ? undefined : undoWith(() => sendApi("PUT", path(level, mapped.roleId)), T.undoneUnmap);
    onToast({ message: T.unmapped(name), undo });
  };

  const ownerOnly = data.can.mapLeaderRoles && !data.can.mapOfficerRoles;
  return (
    <>
      <Step title={T.stepLeader}>
        <RoleLevel guild={data} level="GUILD_LEADER" canChange={data.can.mapLeaderRoles} onMap={map} onUnmap={unmap} />
        {data.can.mapLeaderRoles && ownerOnly && <p className="text-sm text-zinc-400">{T.leadHint}</p>}
      </Step>
      <Step title={T.stepOfficer}>
        {ownerOnly && (
          <>
            <p className="text-zinc-300">{T.onlyLeaderMapsOfficers}</p>
            <p className="text-sm text-zinc-400">{T.ownerNotLeader}</p>
          </>
        )}
        <RoleLevel guild={data} level="OFFICER" canChange={data.can.mapOfficerRoles} onMap={map} onUnmap={unmap} />
      </Step>
    </>
  );
}

function RoleLevel({
  guild,
  level,
  canChange,
  onMap,
  onUnmap,
}: {
  guild: GuildSetup;
  level: Level;
  canChange: boolean;
  onMap: MapRole;
  onUnmap: UnmapRole;
}) {
  const mapped = level === "GUILD_LEADER" ? guild.mappings.leader : guild.mappings.officer;
  const options = useMemo<ComboOption[]>(
    () =>
      guild.roles.map((role) => {
        const notes: string[] = [];
        if (!role.mappable && role.reason) notes.push(T.reason[role.reason]);
        else if (role.mappedAs === level) notes.push(T.alreadyHere);
        else if (role.mappedAs === "OFFICER") notes.push(T.movesFromOfficer);
        else if (role.mappedAs === "GUILD_LEADER") notes.push(T.movesFromLeader);
        if (role.youHold) notes.push(T.youHold);
        return {
          id: role.id,
          label: role.name,
          note: notes.join(" · ") || undefined,
          disabled: !role.mappable || role.mappedAs === level,
        };
      }),
    [guild.roles, level],
  );
  const byId = new Map(guild.roles.map((r) => [r.id, r]));
  return (
    <div className="flex flex-col gap-3">
      {mapped.length === 0 ? (
        <p className="text-sm text-zinc-400">{T.noneMapped}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {mapped.map((m) => (
            <MappedRoleItem
              key={m.roleId}
              guildId={guild.guild.id}
              mapped={m}
              youHold={byId.get(m.roleId)?.youHold ?? false}
              canChange={canChange}
              onUnmap={(includesYou) => onUnmap(level, m, includesYou)}
            />
          ))}
        </ul>
      )}
      {canChange ? (
        <Combobox
          label={level === "GUILD_LEADER" ? T.pickLeaderRole : T.pickOfficerRole}
          placeholder={T.searchRoles}
          options={options}
          onPick={(o) => {
            const role = byId.get(o.id);
            if (role) void onMap(level, role);
          }}
        />
      ) : (
        level === "GUILD_LEADER" && <p className="text-sm text-zinc-400">{T.readOnly}</p>
      )}
    </div>
  );
}

/** One mapped role: its name, how many hold it (opening to their names), and Remove. */
function MappedRoleItem({
  guildId,
  mapped,
  youHold,
  canChange,
  onUnmap,
}: {
  guildId: string;
  mapped: MappedRole;
  youHold: boolean;
  canChange: boolean;
  onUnmap: Unmap;
}) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<UnmapPreview>();
  const [busy, setBusy] = useState(false);
  const holders = useQuery({
    queryKey: ["holders", guildId, mapped.roleId],
    queryFn: () => getHolders(guildId, mapped.roleId),
    enabled: open,
  });

  const remove = async () => {
    setBusy(true);
    try {
      const preview = await getUnmapPreview(guildId, mapped.roleId);
      if (preview.status === "ok" && (preview.data.losesAccess > 0 || preview.data.leavesNoLeaderRole)) {
        setConfirm(preview.data);
        return;
      }
      await onUnmap(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="flex flex-col gap-2 rounded-md bg-zinc-800 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="grow font-medium break-words">{mapped.name ?? T.deletedRole}</span>
        {youHold && <span className="text-sm text-zinc-400">{T.youHold}</span>}
      </div>
      {mapped.name === null && <p className="text-sm text-zinc-400">{T.reason.missing}</p>}
      <div className="flex flex-wrap gap-2">
        {mapped.name === null ? null : mapped.holders === 0 ? (
          <p className="min-h-11 content-center text-sm text-zinc-400">{T.noHolders}</p>
        ) : (
          <button type="button" className={secondaryClass} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? T.hideHolders : T.showHolders(mapped.holders)}
          </button>
        )}
        {canChange && !confirm && (
          <button type="button" className={secondaryClass} disabled={busy} onClick={() => void remove()}>
            {T.remove}
          </button>
        )}
      </div>
      {open && <HolderList result={holders.data} />}
      {confirm && (
        <ConfirmUnmap
          preview={confirm}
          onCancel={() => setConfirm(undefined)}
          onRemove={async () => {
            setConfirm(undefined);
            await onUnmap(confirm.includesYou);
          }}
        />
      )}
    </li>
  );
}

function HolderList({ result }: { result: HolderResult }) {
  if (!result) return <Loading />;
  if (result.status !== "ok") return <ApiProblem result={result} />;
  return (
    <ul className="flex flex-col gap-1 text-sm text-zinc-300">
      {result.data.holders.map((h, i) => (
        <li key={i} className="break-words">
          {h.displayName}
        </li>
      ))}
      {result.data.more > 0 && <li className="text-zinc-400">{T.moreHolders(result.data.more)}</li>}
    </ul>
  );
}

/** The page's own confirm, never a browser dialog, with Cancel focused. */
function ConfirmUnmap({
  preview,
  onCancel,
  onRemove,
}: {
  preview: UnmapPreview;
  onCancel: () => void;
  onRemove: Run;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const warning = useId();
  useEffect(() => cancel.current?.focus(), []);
  return (
    <div role="alertdialog" aria-labelledby={warning} className="flex flex-col gap-3 rounded-md border border-red-500 p-3">
      <div id={warning} className="flex flex-col gap-2">
        {preview.losesAccess > 0 && <p className="font-medium">{T.loseAccess(preview.losesAccess, preview.includesYou)}</p>}
        {preview.includesYou && <p className="text-red-200">{T.lockOut}</p>}
        {preview.leavesNoLeaderRole && <p className="text-zinc-300">{T.lastLeaderRole}</p>}
      </div>
      <div className="flex flex-wrap gap-3">
        <button ref={cancel} type="button" className={secondaryClass} onClick={onCancel}>
          {T.cancel}
        </button>
        <button type="button" className={dangerClass} onClick={() => void onRemove()}>
          {T.remove}
        </button>
      </div>
    </div>
  );
}
