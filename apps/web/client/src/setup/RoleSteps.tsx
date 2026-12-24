import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { secondaryClass, type GateControl } from "../App.js";
import { Combobox, type ComboOption } from "../components/Combobox.js";
import { sendApi, type GuildSetup, type Level, type MappedRole, type ServerRole, type UnmapPreview } from "../session.js";
import { text } from "../text.js";
import {
  getGuild,
  getHolders,
  getUnmapPreview,
  rolePath,
  type MapRole,
  type Settle,
  type Toast,
  type UndoWith,
  type Unmap,
  type UnmapRole,
} from "./api.js";
import { ApiProblem, ConfirmBox, Loading, Step } from "./parts.js";
import { useApiRefusal } from "./SetupPage.js";
import { UpdatedJustNow, useLiveGuild } from "../LiveUpdates.js";

// Steps 3 and 4: the guild's Guild Leader and Officer roles. Mapping a role
// many people hold asks first; an unmap that takes someone's access asks
// first; every change offers Undo.

const T = text.setup;

/** Mapping a role this many people hold asks first. */
const BIG_ROLE = 10;

type HolderResult = Awaited<ReturnType<typeof getHolders>> | undefined;

/** Steps 3 and 4: the guild's Guild Leader and Officer roles. */
export function GuildRoles({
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
        <UpdatedJustNow guildId={guildId} />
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

export function RoleLevel({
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
          note: [T.holders(role.holders), ...notes].join(" · "),
          disabled: !role.mappable || role.mappedAs === level,
        };
      }),
    [guild.roles, level],
  );
  const byId = new Map(guild.roles.map((r) => [r.id, r]));
  // A pick that asks first: the role and what to warn about.
  const [pending, setPending] = useState<{ role: ServerRole; lines: string[]; action: string; changed?: boolean }>();
  // Someone else changed this guild while the confirm was open: show the latest in place (D6).
  const { revision } = useLiveGuild(guild.guild.id);
  const seen = useRef(revision);
  useEffect(() => {
    if (seen.current === revision) return;
    seen.current = revision;
    if (!pending) return;
    const latest = byId.get(pending.role.id);
    if (!latest || !latest.mappable || latest.mappedAs === level) {
      setPending(undefined);
      return;
    }
    void warnings(latest).then((lines) =>
      setPending((p) => (p && p.role.id === latest.id ? { ...p, role: latest, lines, changed: true } : p)),
    );
    // Only on a new revision; the rest is read fresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision]);
  const warnings = async (role: ServerRole) => {
    const lines: string[] = [];
    // A role many people hold: a mis-tap on Raider would make every raider an officer.
    if (role.holders >= BIG_ROLE) lines.push(level === "GUILD_LEADER" ? T.becomeLeaders(role.holders, role.name) : T.becomeOfficers(role.holders, role.name));
    // A move warns like a removal from the level it leaves (QA's review).
    if (role.mappedAs && role.mappedAs !== level) {
      const preview = await getUnmapPreview(guild.guild.id, role.id);
      // Its holders keep the level it moves to, so only the last leader role is at stake.
      if (preview.status === "ok" && preview.data.leavesNoLeaderRole) lines.push(T.lastLeaderRole);
    }
    return lines;
  };
  const pick = async (role: ServerRole) => {
    const lines = await warnings(role);
    const moving = role.mappedAs !== undefined && role.mappedAs !== level;
    if (lines.length > 0) setPending({ role, lines, action: moving ? T.moveAnyway : T.mapAnyway });
    else await onMap(level, role);
  };
  return (
    <div className="flex flex-col gap-3">
      {pending && (
        <ConfirmBox
          lines={pending.changed ? [...pending.lines, text.live.changedUnderYou] : pending.lines}
          action={pending.action}
          onCancel={() => setPending(undefined)}
          onConfirm={async () => {
            setPending(undefined);
            await onMap(level, pending.role);
          }}
        />
      )}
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
            if (role) void pick(role);
          }}
        />
      ) : (
        level === "GUILD_LEADER" && <p className="text-sm text-zinc-400">{T.readOnly}</p>
      )}
    </div>
  );
}

/** One mapped role: its name, how many hold it (opening to their names), and Remove. */
export function MappedRoleItem({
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
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  // Someone else changed this guild while the confirm was open: re-read what removing it would do (D6).
  const { revision } = useLiveGuild(guildId);
  const seen = useRef(revision);
  useEffect(() => {
    if (seen.current === revision) return;
    seen.current = revision;
    if (!confirm) return;
    void getUnmapPreview(guildId, mapped.roleId).then((preview) => {
      if (preview.status !== "ok") return;
      setConfirm((c) => (c ? preview.data : c));
      setChanged(true);
    });
    // Only on a new revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision]);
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
          <button
            type="button"
            className={secondaryClass}
            aria-expanded={open}
            aria-label={open ? undefined : T.showHolders(mapped.holders)}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? T.hideHolders : T.holders(mapped.holders)}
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
        <ConfirmBox
          lines={[
            ...(confirm.losesAccess > 0 ? [T.loseAccess(confirm.losesAccess, confirm.includesYou)] : []),
            ...(confirm.includesYou ? [T.lockOut] : []),
            ...(confirm.leavesNoLeaderRole ? [T.lastLeaderRole] : []),
            ...(changed ? [text.live.changedUnderYou] : []),
          ]}
          action={T.remove}
          onCancel={() => {
            setConfirm(undefined);
            setChanged(false);
          }}
          onConfirm={async () => {
            setConfirm(undefined);
            setChanged(false);
            await onUnmap(confirm.includesYou);
          }}
        />
      )}
    </li>
  );
}

export function HolderList({ result }: { result: HolderResult }) {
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
