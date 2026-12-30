import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  sendApi,
  siteFeatures,
  type GuildSetup,
  type Level,
  type ServerRole,
  type SetupChannel,
} from "../session.js";
import { text } from "../text.js";
import { browserZone, zones } from "../timezones.js";
import {
  createTeamCall,
  getUnmapPreview,
  joinPostCall,
  renameTeamCall,
  rolePath,
  schedulePostCall,
  type CreatedGuild,
  type Settle,
  type Toast,
  type UndoWith,
} from "./api.js";
import type { TeamSummary } from "../roster/api.js";
import { ConfirmBox, type Server } from "./parts.js";
import { ROLES_ALL, shownRoles } from "./roleList.js";
import { groupedChannels, type ChannelKind } from "./channelList.js";
import { Combobox, type ComboOption } from "../components/Combobox.js";

// The setup wizard's steps, drawn as the canvas draws them: open fields,
// role chips, channel option cards, a switch. Every change saves through
// the site's API (core holds every rule); the footer's primary button only
// moves on, except on Guild and Team, whose forms it submits.

const W = text.wizard;
const S = text.setup;

export const WIZARD_GUILD_FORM = "wizard-guild-form";
export const WIZARD_TEAM_FORM = "wizard-team-form";

export const fieldClass =
  "min-h-12 rounded-[10px] border border-line-strong bg-surface px-3.5 text-base text-zinc-100 disabled:text-muted";
const labelClass = "flex flex-col gap-1.5 font-medium";
const hintClass = "text-[13px] font-normal text-muted";
type ToastFn = (toast: Toast | undefined) => void;

/** A group of choices with its title and hint (the canvas's fieldset and legend). */
export function ChoiceGroup({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2.5 border-0 p-0">
      <legend className="mb-1.5 flex flex-col gap-0.5 p-0">
        <span className="text-[17px] font-semibold">{title}</span>
        {hint && <span className="text-sm text-muted">{hint}</span>}
      </legend>
      {children}
    </fieldset>
  );
}

/** The server this guild lives in, as a card with its first letter. */
function ServerCard({
  name,
  icon,
  youOwn,
}: {
  name: string;
  icon: string | null;
  youOwn: boolean;
}) {
  // The server's own icon from Discord; the first letter when it has none, or the image fails to load.
  const [broken, setBroken] = useState(false);
  return (
    <div className="flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3.5">
      {icon && !broken ? (
        <img
          src={icon}
          alt=""
          width={36}
          height={36}
          className="h-9 w-9 shrink-0 rounded-[10px]"
          onError={() => setBroken(true)}
        />
      ) : (
        <span
          className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-indigo-900 font-bold text-indigo-100"
          aria-hidden="true"
        >
          {name.slice(0, 1).toUpperCase()}
        </span>
      )}
      <span className="flex min-w-0 grow flex-col">
        <span className="font-semibold break-words">{name}</span>
        <span className="text-[13px] text-muted">
          {youOwn ? W.serverOwned : W.serverOther}
        </span>
      </span>
    </div>
  );
}

/**
 * Step 1: the server card, then Guild name and Timezone as fields. The
 * footer's Create guild (first time) or Save and continue submits the form;
 * it saves only what changed, then moves on.
 */
export function GuildFields({
  server,
  setup,
  settle,
  onToast,
  onDone,
}: {
  server: Server;
  setup: GuildSetup | undefined;
  settle: Settle;
  onToast: ToastFn;
  onDone: (guildId: string, created: boolean) => void;
}) {
  const creating = !setup;
  const canEdit = creating ? server.youOwn : setup.can.mapLeaderRoles;
  const [name, setName] = useState(setup?.guild.name ?? "");
  const [zone, setZone] = useState(setup?.guild.timezone ?? browserZone());
  const options = useMemo(() => zones(), []);
  const now = clockNow(zone);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    onToast(undefined);
    if (creating) {
      const result = await sendApi<CreatedGuild>("POST", "/api/guilds", {
        serverId: server.id,
        name,
        timezone: zone,
      });
      if (!(await settle(result)) || result.status !== "ok") return;
      onToast({ message: S.created(result.data.guild.name) });
      onDone(result.data.guild.id, true);
      return;
    }
    const changes = {
      ...(name !== setup.guild.name ? { name } : {}),
      ...(zone !== setup.guild.timezone ? { timezone: zone } : {}),
    };
    if (canEdit && Object.keys(changes).length > 0) {
      if (
        !(await settle(
          await sendApi("PATCH", `/api/guilds/${setup.guild.id}`, changes),
        ))
      )
        return;
      onToast({ message: W.guildSaved });
    }
    onDone(setup.guild.id, false);
  };
  return (
    <form
      id={WIZARD_GUILD_FORM}
      className="flex flex-col gap-5"
      onSubmit={(e) => void submit(e)}
    >
      <ServerCard
        name={server.name ?? text.unknownServer}
        icon={server.icon}
        youOwn={server.youOwn}
      />
      <label className={labelClass}>
        {W.guildName}
        <input
          type="text"
          required
          minLength={2}
          maxLength={50}
          value={name}
          disabled={!canEdit}
          onChange={(e) => setName(e.target.value)}
          className={fieldClass}
        />
        <span className={hintClass}>{W.guildNameHint}</span>
      </label>
      <label className={labelClass}>
        {W.timezone}
        <select
          value={zone}
          disabled={!canEdit}
          onChange={(e) => setZone(e.target.value)}
          className={fieldClass}
        >
          {options.map((z) => (
            <option key={z.id} value={z.id}>
              {z.label}
            </option>
          ))}
        </select>
        <span className={hintClass}>{W.timezoneHint(now)}</span>
      </label>
      {!canEdit && !creating && (
        <p className="text-sm text-muted">{W.guildReadOnly}</p>
      )}
    </form>
  );
}

/** The time in a zone now, like "11:55 AM". */
function clockNow(zone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date());
  } catch {
    return "";
  }
}

/** A check mark, for picked chips. */
function Check() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path
        d="M3 7.5l2.5 2.5L11 4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A role's colour dot (a role with none is grey), drawn as SVG so no inline style is needed. */
function RoleDot({ color }: { color: string | null }) {
  return (
    <svg
      width="10"
      height="10"
      viewBox="0 0 10 10"
      aria-hidden="true"
      className="shrink-0"
    >
      <circle cx="5" cy="5" r="5" fill={color ?? "#71717a"} />
    </svg>
  );
}

/** A role many hold: mapping it makes all of them leaders or officers, so the step says so. */
const BIG_ROLE = 10;

/**
 * Step 2: two chip groups, Guild Leader and Officer. A tap maps or unmaps at
 * once, with Undo; picking a role at one level takes it off the other (the
 * API moves it). @everyone and bots' roles show but can't be picked.
 */
export function RoleChips({
  setup,
  settle,
  onToast,
  undoWith,
  onLockedOut,
}: {
  setup: GuildSetup;
  settle: Settle;
  onToast: ToastFn;
  undoWith: UndoWith;
  onLockedOut: () => void;
}) {
  const R = W.roles;
  const [busy, setBusy] = useState(false);
  // Each group's search, on a server with many roles (roleList.ts).
  const [query, setQuery] = useState<Record<Level, string>>({
    GUILD_LEADER: "",
    OFFICER: "",
  });
  // A change that takes people's access, or leaves no Guild Leader role, asks first (Cancel focused).
  const [asking, setAsking] = useState<{
    level: Level;
    role: ServerRole;
    lines: string[];
    includesYou: boolean;
  }>();
  const path = (level: Level, roleId: string) =>
    rolePath(setup.guild.id, level, roleId);
  const toggle = async (level: Level, role: ServerRole, confirmed = false) => {
    if (busy) return;
    if (!confirmed && role.mappedAs) {
      const preview = await getUnmapPreview(setup.guild.id, role.id);
      const p = preview.status === "ok" ? preview.data : undefined;
      const leaving = role.mappedAs === level;
      if (p && ((leaving && p.losesAccess > 0) || p.leavesNoLeaderRole)) {
        const lines = [
          ...(leaving && p.losesAccess > 0
            ? [S.loseAccess(p.losesAccess, p.includesYou)]
            : []),
          ...(leaving && p.includesYou ? [S.lockOut] : []),
          ...(p.leavesNoLeaderRole ? [S.lastLeaderRole] : []),
        ];
        setAsking({
          level,
          role,
          lines,
          includesYou: leaving && p.includesYou,
        });
        return;
      }
    }
    setBusy(true);
    onToast(undefined);
    try {
      const leaders = level === "GUILD_LEADER";
      if (role.mappedAs === level) {
        const result = await sendApi("DELETE", path(level, role.id));
        // Unmapping their own way in: the page can't go on, and there's no Undo.
        if (result.status === "ok" && asking?.includesYou) {
          onLockedOut();
          return;
        }
        if (!(await settle(result))) return;
        onToast({
          message: R.unmapped(role.name),
          undo: undoWith(
            () => sendApi("PUT", path(level, role.id)),
            S.undoneUnmap,
          ),
        });
        return;
      }
      const before = role.mappedAs;
      if (!(await settle(await sendApi("PUT", path(level, role.id))))) return;
      const undo = before
        ? undoWith(() => sendApi("PUT", path(before, role.id)), S.undone)
        : undoWith(() => sendApi("DELETE", path(level, role.id)), S.undone);
      onToast({ message: R.mapped(role.name, leaders), undo });
    } finally {
      setBusy(false);
    }
  };
  const group = (level: Level) => {
    const leaders = level === "GUILD_LEADER";
    const canChange = leaders
      ? setup.can.mapLeaderRoles
      : setup.can.mapOfficerRoles;
    const big = setup.roles.find(
      (r) => r.mappedAs === level && r.holders >= BIG_ROLE,
    );
    const shown = shownRoles(setup.roles, level, query[level], canChange);
    const searching = query[level].trim() !== "";
    const manyRoles = shown.total > ROLES_ALL;
    return (
      <ChoiceGroup
        key={level}
        title={leaders ? R.leaderTitle : R.officerTitle}
        hint={leaders ? R.leaderHint : R.officerHint}
      >
        {shown.searchable && (
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            {leaders ? R.findLeader : R.findOfficer}
            <input
              type="search"
              value={query[level]}
              onChange={(e) =>
                setQuery((q) => ({ ...q, [level]: e.target.value }))
              }
              placeholder={R.findPlaceholder}
              className={fieldClass}
            />
          </label>
        )}
        <div className="flex flex-wrap gap-2">
          {/* A bot's own role is never offered (UX); @everyone shows, not pickable, as the spec asks (small servers only). */}
          {shown.roles.map((role) => {
            const on = role.mappedAs === level;
            const elsewhere = role.mappedAs !== undefined && !on;
            const blocked = !role.mappable;
            const note = blocked
              ? R.everyone
              : `${R.people(role.holders)}${role.youHold ? R.you : ""}${elsewhere ? (leaders ? R.nowOfficer : R.nowLeader) : ""}`;
            return (
              <button
                key={role.id}
                type="button"
                aria-pressed={on}
                disabled={blocked || !canChange}
                onClick={() => void toggle(level, role)}
                className={`inline-flex min-h-11 max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-[22px] px-3.5 py-2 text-left text-sm ${
                  on
                    ? "border-[1.5px] border-indigo-400 bg-indigo-900 text-zinc-100"
                    : blocked
                      ? "border border-line-strong text-zinc-500"
                      : "border border-line-strong bg-surface text-zinc-100"
                } ${blocked ? "cursor-not-allowed" : canChange ? "cursor-pointer" : "cursor-default"}`}
              >
                {/* The name stays on one line; on a phone the note wraps under it. */}
                <span className="inline-flex items-center gap-2 whitespace-nowrap">
                  {on && <Check />}
                  <RoleDot color={role.color} />
                  <span className="font-medium">{role.name}</span>
                </span>
                <span className={on ? "text-indigo-200" : "text-muted"}>
                  {note}
                </span>
              </button>
            );
          })}
        </div>
        {!canChange && manyRoles && (
          <p className="text-sm text-muted">{R.pickedSoFar}</p>
        )}
        {shown.searchable && (
          <p className="text-sm text-muted" aria-live="polite">
            {searching
              ? shown.roles.some((r) => r.mappedAs !== level)
                ? R.foundMore(shown.hidden)
                : R.noneFound
              : R.manyRoles(shown.total, shown.hidden)}
          </p>
        )}
        {big && (
          <p
            role="alert"
            className="flex gap-2.5 rounded-[10px] border border-amber-700 bg-[#1c1407] px-3.5 py-3 text-sm text-amber-300"
          >
            {R.big(big.name, big.holders, leaders)}
          </p>
        )}
        {!leaders && !setup.can.mapOfficerRoles && setup.can.mapLeaderRoles && (
          <p className="text-sm text-muted">{R.onlyLeaderOfficers}</p>
        )}
      </ChoiceGroup>
    );
  };
  return (
    <div className="flex flex-col gap-7">
      {asking && (
        <ConfirmBox
          lines={asking.lines}
          action={
            asking.role.mappedAs === asking.level ? S.remove : S.moveAnyway
          }
          onCancel={() => setAsking(undefined)}
          onConfirm={async () => {
            const { level, role } = asking;
            await toggle(level, role, true);
            setAsking(undefined);
          }}
        />
      )}
      {group("GUILD_LEADER")}
      {group("OFFICER")}
      {!setup.can.mapLeaderRoles && (
        <p className="text-sm text-muted">{R.readOnly}</p>
      )}
      <p className="text-sm text-muted">{R.readsOnly}</p>
    </div>
  );
}

/**
 * Step 3: the team's name (the guild's first team A to Z, or a new one). The
 * footer's Save and continue submits it: a new name creates or renames.
 */
export function TeamName({
  guildId,
  team,
  settle,
  onToast,
  onDone,
}: {
  guildId: string;
  team: TeamSummary | undefined;
  settle: Settle;
  onToast: ToastFn;
  onDone: () => void;
}) {
  // A new team's name shows Main Raid in grey; left empty, Save and continue uses it (owner, 2026-12-30).
  const [name, setName] = useState(team?.name ?? "");
  const [problem, setProblem] = useState<string>();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setProblem(undefined);
    onToast(undefined);
    const chosen = name.trim() || (team ? team.name : W.teamStep.suggested);
    if (team && chosen === team.name) return onDone();
    const result = team
      ? await renameTeamCall(team.id, chosen)
      : await createTeamCall(guildId, chosen);
    if (result.status === "nameTaken") return setProblem(S.teams.nameTaken);
    if (result.status === "invalid") return setProblem(S.teams.invalidName);
    if (!(await settle(result)) || result.status !== "ok") return;
    onToast({ message: W.teamStep.saved(result.data.team.name) });
    onDone();
  };
  return (
    <form
      id={WIZARD_TEAM_FORM}
      className="flex flex-col gap-5"
      onSubmit={(e) => void submit(e)}
    >
      <label className={labelClass}>
        {W.teamStep.name}
        <input
          type="text"
          maxLength={50}
          value={name}
          placeholder={team ? team.name : W.teamStep.suggested}
          onChange={(e) => setName(e.target.value)}
          className={`${fieldClass} placeholder:text-zinc-500`}
          aria-invalid={problem ? true : undefined}
        />
        <span className={hintClass}>{W.teamStep.hint}</span>
      </label>
      {problem && (
        <p className="text-amber-200" role="alert">
          {problem}
        </p>
      )}
      <div className="flex gap-3 rounded-xl border border-line bg-surface p-4">
        <svg
          width="20"
          height="20"
          viewBox="0 0 20 20"
          aria-hidden="true"
          className="shrink-0 text-indigo-300"
        >
          <circle
            cx="10"
            cy="10"
            r="8"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <path
            d="M10 9v5M10 6v.2"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
        <span className="text-sm text-zinc-300">{W.teamStep.about}</span>
      </div>
    </form>
  );
}

/**
 * A step's channel picker (owner feedback, 2026-12-30; UX's design): one
 * dropdown that filters as you type, its channels grouped by who can see
 * them (channelList.ts), the category on each option's second line, and the
 * bot's no-go channels greyed out with the reason. The picked channel's note
 * sits in a card under it.
 */
function ChannelPicker({
  label,
  all,
  kind,
  current,
  note,
  warn,
  disabled,
  onPick,
  onClear,
}: {
  label: string;
  all: SetupChannel[];
  kind: ChannelKind;
  current: SetupChannel | null;
  note: string | null;
  warn: boolean;
  disabled: boolean;
  onPick: (c: SetupChannel) => void;
  /** Optional posts: the × that stops posting. */
  onClear?: () => void;
}) {
  const C = W.channels;
  const byId = new Map(all.map((c) => [c.id, c]));
  const options: ComboOption[] = groupedChannels(all, kind).map(
    ({ group, channel: c }) => ({
      id: c.id,
      label: `#${c.name ?? ""}`,
      keywords: c.category ?? "",
      group: C.groups[group],
      disabled: group === "cantPost",
      note:
        group === "cantPost"
          ? C.needs(needs(c))
          : c.category
            ? C.inCategory(c.category)
            : C.noCategory,
    }),
  );
  const value = current
    ? current.name === null
      ? C.goneValue
      : C.value(current.name, current.category ?? null)
    : undefined;
  return (
    <div className="flex flex-col gap-2.5">
      <Combobox
        label={label}
        hideLabel
        placeholder={value ?? C.placeholder}
        strongPlaceholder={value !== undefined}
        options={options}
        disabled={disabled}
        noMatch={C.noMatch}
        onPick={(o) => {
          const c = byId.get(o.id);
          if (c) onPick(c);
        }}
        {...(onClear && current ? { onClear, clearLabel: C.clear } : {})}
      />
      {note && (
        <p
          className={`rounded-xl border px-4 py-3 text-sm ${warn ? "border-amber-800 bg-amber-950 text-amber-200" : "border-line bg-surface text-muted"}`}
        >
          {note}
        </p>
      )}
    </div>
  );
}

const needs = (channel: SetupChannel) =>
  channel.missing.map((p) => S.permission[p]).join(", ");

/** Step 4: the officer channel as option cards, and the Auto-approve switch. Both save at once. */
export function JoinCards({
  setup,
  settle,
  onToast,
  undoWith,
}: {
  setup: GuildSetup;
  settle: Settle;
  onToast: ToastFn;
  undoWith: UndoWith;
}) {
  const J = W.joinStep;
  const channels =
    setup.channels ?? (setup.settings.channel ? [setup.settings.channel] : []);
  const can = setup.can.editSettings;
  const [busy, setBusy] = useState(false);
  const save = async (
    body: { alertsChannelId?: string | null; autoApprove?: boolean },
    done: string,
    undoBody: typeof body,
  ) => {
    if (busy) return;
    setBusy(true);
    onToast(undefined);
    try {
      if (
        await settle(
          await sendApi("PUT", `/api/guilds/${setup.guild.id}/settings`, body),
        )
      )
        onToast({
          message: done,
          undo: undoWith(
            () =>
              sendApi(
                "PUT",
                `/api/guilds/${setup.guild.id}/settings`,
                undoBody,
              ),
            S.undone,
          ),
        });
    } finally {
      setBusy(false);
    }
  };
  const auto = setup.settings.autoApprove;
  const current = setup.settings.channel?.id ?? null;
  // The saved channel as the list knows it (its category), else as saved.
  const picked = setup.settings.channel
    ? (channels.find((c) => c.id === current) ?? setup.settings.channel)
    : null;
  return (
    <div className="flex flex-col gap-6">
      <ChoiceGroup title={J.officerChannel}>
        {channels.length === 0 && (
          <p className="text-sm text-muted">{J.noChannels}</p>
        )}
        {channels.length > 0 && (
          <ChannelPicker
            label={J.officerChannel}
            all={channels}
            kind="officer"
            current={setup.settings.channel ?? null}
            note={
              picked
                ? picked.name === null
                  ? S.channelGone
                  : picked.missing.length
                    ? J.cantPost(needs(picked))
                    : picked.everyoneCanView
                      ? J.everyoneNote
                      : J.privateNote
                : null
            }
            warn={
              picked !== null &&
              (picked.name === null ||
                picked.missing.length > 0 ||
                picked.everyoneCanView)
            }
            disabled={!can || busy}
            onPick={(c) =>
              void save(
                { alertsChannelId: c.id },
                S.channelSaved(c.name ?? c.id),
                { alertsChannelId: current },
              )
            }
          />
        )}
      </ChoiceGroup>
      <div className="flex items-start gap-4 rounded-xl border border-line bg-surface p-4">
        <span className="flex grow flex-col gap-0.5">
          <span className="font-semibold">{J.autoApprove}</span>
          <span className="text-sm text-muted">
            {auto
              ? S.autoApproveOn(S.autoApproveWhere(siteFeatures()))
              : J.autoOff}
          </span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={auto}
          aria-label={J.autoApprove}
          disabled={!can}
          onClick={() =>
            void save({ autoApprove: !auto }, S.autoApproveSaved(!auto), {
              autoApprove: auto,
            })
          }
          className="grid h-11 w-13 shrink-0 cursor-pointer items-center"
        >
          <span
            className={`flex h-7.5 w-13 items-center rounded-full p-[3px] ${auto ? "justify-end bg-indigo-600" : "justify-start bg-zinc-600"}`}
          >
            <span className="h-6 w-6 rounded-full bg-zinc-50" />
          </span>
        </button>
      </div>
      {!can && <p className="text-sm text-muted">{J.onlyLeader}</p>}
    </div>
  );
}

/**
 * Step 5: where the bot posts each team's schedule and the Ask to join post,
 * as option cards, then the join message (saved when the box is left) and a
 * preview of the post as the bot draws it.
 */
export function PostCards({
  setup,
  settle,
  onToast,
}: {
  setup: GuildSetup;
  settle: Settle;
  onToast: ToastFn;
}) {
  const P = W.postCards;
  const { posts } = setup;
  const channels = setup.channels ?? [];
  const [message, setMessage] = useState(posts.join.message ?? "");
  const [problem, setProblem] = useState<string>();
  const can = setup.can.editPosts;
  const nameOf = (id: string | null) =>
    id ? (channels.find((c) => c.id === id)?.name ?? null) : null;
  const saveSchedule = async (
    teamId: string,
    team: string,
    channelId: string | null,
  ) => {
    onToast(undefined);
    const joinName =
      posts.teams.length === 1 ? posts.join.channel?.name : undefined;
    const name = nameOf(channelId);
    if (await settle(await schedulePostCall(teamId, channelId)))
      onToast({
        message:
          joinName && name
            ? W.posts.savedBoth(name, joinName)
            : W.posts.savedSchedule(team, name),
      });
  };
  const saveJoin = async (
    channelId: string | null,
    words: string,
    done: string,
  ) => {
    onToast(undefined);
    setProblem(undefined);
    const result = await joinPostCall(setup.guild.id, channelId, words);
    if (result.status === "invalid" && result.field === "message")
      return setProblem(W.posts.badMessage);
    if (await settle(result)) onToast({ message: done });
  };
  const noteFor = (c: SetupChannel, join: boolean) =>
    c.name === null
      ? W.posts.gone
      : c.missing.length
        ? W.joinStep.cantPost(needs(c))
        : c.everyoneCanView
          ? P.everyoneSees
          : join
            ? W.posts.visitorsCantSee
            : P.raidersCantSee;
  const picker = (
    label: string,
    saved: SetupChannel | null,
    join: boolean,
    onPick: (c: SetupChannel) => void,
    onClear: () => void,
  ) => {
    const current = saved
      ? (channels.find((c) => c.id === saved.id) ?? saved)
      : null;
    return (
      <ChannelPicker
        label={label}
        all={channels}
        kind={join ? "join" : "schedule"}
        current={current}
        note={current ? noteFor(current, join) : null}
        warn={
          current !== null &&
          (current.name === null ||
            current.missing.length > 0 ||
            !current.everyoneCanView)
        }
        disabled={!can}
        onPick={onPick}
        onClear={onClear}
      />
    );
  };
  const one = posts.teams.length === 1;
  return (
    <div className="flex flex-col gap-7">
      {!can && <p className="text-muted">{W.posts.onlyOfficers}</p>}
      {posts.teams.map((team) => (
        <ChoiceGroup
          key={team.id}
          title={one ? P.scheduleTitle : P.scheduleTitleFor(team.name)}
          hint={P.scheduleHint}
        >
          {picker(
            one ? P.scheduleTitle : P.scheduleTitleFor(team.name),
            team.channel,
            false,
            (c) => void saveSchedule(team.id, team.name, c.id),
            () => void saveSchedule(team.id, team.name, null),
          )}
        </ChoiceGroup>
      ))}
      <ChoiceGroup title={P.joinTitle} hint={P.joinHint}>
        {picker(
          P.joinTitle,
          posts.join.channel,
          true,
          (c) =>
            void saveJoin(
              c.id,
              posts.join.message ?? "",
              one && posts.teams[0]!.channel?.name
                ? W.posts.savedBoth(posts.teams[0]!.channel.name, c.name ?? "")
                : W.posts.savedJoin(c.name),
            ),
          () =>
            void saveJoin(
              null,
              posts.join.message ?? "",
              W.posts.savedJoin(null),
            ),
        )}
      </ChoiceGroup>
      <label className={labelClass}>
        {P.message}
        <textarea
          rows={3}
          className="resize-y rounded-[10px] border border-line-strong bg-surface px-3.5 py-3 text-base text-zinc-100"
          value={message}
          maxLength={1000}
          disabled={!can}
          onChange={(e) => setMessage(e.target.value)}
          onBlur={() => {
            if (message !== (posts.join.message ?? ""))
              void saveJoin(
                posts.join.channel?.id ?? null,
                message,
                W.posts.savedMessage,
              );
          }}
        />
        <span className={hintClass}>{P.messageHint}</span>
      </label>
      {problem && (
        <p className="text-amber-200" role="alert">
          {problem}
        </p>
      )}
      <div className="flex flex-col gap-2">
        <span className="text-[13px] text-muted">
          {P.previewIn(posts.join.channel?.name ?? null)}
        </span>
        <div className="flex gap-3 rounded-xl bg-[#313338] px-4 py-3.5 text-[#dbdee1]">
          <img
            src="/icon.svg"
            alt=""
            width={36}
            height={36}
            className="h-9 w-9 shrink-0 rounded-full"
          />
          <span className="flex min-w-0 flex-col gap-1.5">
            <span className="font-semibold text-[#f2f3f5]">
              {text.appName}{" "}
              <span className="rounded bg-[#5865f2] px-1 py-px text-[11px] font-semibold text-white">
                {P.app}
              </span>
            </span>
            <span className="font-semibold text-[#f2f3f5]">
              {W.posts.previewTitle(setup.guild.name)}
            </span>
            {message.trim() && (
              <span className="whitespace-pre-line">{message.trim()}</span>
            )}
            <span className="text-xs text-[#949ba4]">
              {W.posts.previewSmall(setup.guild.name)}
            </span>
            <span className="flex flex-wrap gap-2">
              <span className="rounded-md bg-[#5865f2] px-3.5 py-1.5 text-sm font-medium text-white">
                {W.posts.previewButton}
              </span>
              <span className="rounded-md bg-[#4e5058] px-3.5 py-1.5 text-sm font-medium text-white">
                {P.privacy}
              </span>
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}
