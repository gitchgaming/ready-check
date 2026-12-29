import { useContext, useMemo, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { buttonClass, secondaryClass } from "../App.js";
import { Combobox, type ComboOption } from "../components/Combobox.js";
import { sendApi } from "../session.js";
import { text } from "../text.js";
import { browserZone, zoneLabel, zones } from "../timezones.js";
import { getGuild, type CreatedGuild, type Settle, type Submit, type Toast } from "./api.js";
import { ApiProblem, InWizard, Loading, Select, Step, type Server } from "./parts.js";

/** The create form's id in the wizard, which the footer's Create guild submits. */
export const WIZARD_GUILD_FORM = "wizard-guild-form";
import { UpdatedJustNow } from "../LiveUpdates.js";

// Step 2: the guild. The owner creates one; the owner or a guild leader
// fixes its name and timezone.

const T = text.setup;

/** The chosen zone's current time, under the timezone box. */
function zoneNow(id: string): string {
  return zones().find((z) => z.id === id)?.now ?? "";
}

/** Step 2: the guild. The owner creates one; the owner or a guild leader fixes its name and timezone. */
export function GuildStep({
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
  const inWizard = useContext(InWizard);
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
      {guildId && <UpdatedJustNow guildId={guildId} />}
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
          <p className="text-sm text-muted">{zoneLabel(setupData.guild.timezone)}</p>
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
      {/* A second guild in a server waits until guilds can be deleted (product's review). */}
      {server.youOwn && noGuild && (
        <GuildForm title={T.createTitle} initialName="" initialZone={browserZone()} submitLabel={T.create} onSubmit={create} formId={inWizard ? WIZARD_GUILD_FORM : undefined} />
      )}
    </Step>
  );
}

export function GuildForm({
  title,
  initialName,
  initialZone,
  submitLabel,
  onSubmit,
  onCancel,
  formId,
}: {
  /** In the wizard, the footer's Create guild submits this form, so it has no button of its own. */
  formId?: string;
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
    <form id={formId} className="flex flex-col gap-3" onSubmit={submit}>
      {title && <h4 className="font-medium">{title}</h4>}
      <label className="flex flex-col gap-1 text-sm font-medium text-zinc-300">
        {T.guildName}
        <span className="font-normal text-muted">{T.guildNameHint}</span>
        <input
          type="text"
          required
          minLength={2}
          maxLength={50}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="min-h-11 rounded-md border border-line-strong bg-zinc-900 px-3 text-base text-zinc-100"
        />
      </label>
      <div className="flex flex-col gap-1">
        <Combobox
          label={T.timezone}
          placeholder={zoneLabel(zone)}
          options={options}
          onPick={(o) => setZone(o.id)}
          strongPlaceholder
        />
        <p className="text-sm text-muted">{zoneNow(zone)}</p>
        <p className="text-sm text-muted">{T.timezoneHint}</p>
      </div>
      <div className={`flex flex-wrap gap-3 ${formId ? "hidden" : ""}`}>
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
