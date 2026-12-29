import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { secondaryClass } from "../App.js";
import { sendApi, siteFeatures, type GuildSetup, type SetupChannel } from "../session.js";
import { text } from "../text.js";
import { getGuild, type Settle, type Toast } from "./api.js";
import { ConfirmBox, Select, Step } from "./parts.js";

// E4, step 5: where join requests are posted (the officer channel) and
// auto-approve. Guild leaders change them; officers and the owner see them.

const T = text.setup;
const NONE = "none";

const needs = (channel: SetupChannel) => channel.missing.map((p) => T.permission[p]).join(", ");

/** What the page says about the current officer channel, if anything needs saying. */
function ChannelNotes({ channel }: { channel: SetupChannel | null }) {
  if (!channel) return <p className="text-amber-200">{T.noOfficerChannel}</p>;
  return (
    <>
      {channel.name === null && <p className="text-amber-200">{T.channelGone}</p>}
      {channel.name !== null && channel.missing.length > 0 && <p className="text-amber-200">{T.cantPostIn(needs(channel))}</p>}
      {channel.name !== null && !!channel.hiddenFrom?.length && (
        <p className="text-amber-200">
          {channel.hiddenFrom.length === 1 ? T.hiddenFromRole(channel.hiddenFrom[0]!.name) : T.hiddenFromRoles(channel.hiddenFrom.map((r) => r.name).join(", "))}
        </p>
      )}
      {channel.everyoneCanView && <p className="text-amber-200">{T.everyoneSees}</p>}
    </>
  );
}

export function JoinSettings({ guildId, settle, onToast }: { guildId: string; settle: Settle; onToast: (toast: Toast | undefined) => void }) {
  const guild = useQuery({ queryKey: ["guild", guildId], queryFn: () => getGuild(guildId) });
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const data: GuildSetup | undefined = guild.data?.status === "ok" ? guild.data.data : undefined;
  if (!data) return null;
  const { settings } = data;

  const save = async (body: { alertsChannelId?: string | null; autoApprove?: boolean }, done: string) => {
    onToast(undefined);
    setSaving(true);
    try {
      if (await settle(await sendApi("PUT", `/api/guilds/${guildId}/settings`, body))) onToast({ message: done });
    } finally {
      setSaving(false);
    }
  };

  const channels = data.channels ?? [];
  const pickChannel = (id: string) => {
    if (id === NONE) return void save({ alertsChannelId: null }, T.channelCleared);
    const picked = channels.find((c) => c.id === id);
    void save({ alertsChannelId: id }, T.channelSaved(picked?.name ?? id));
  };

  return (
    <Step title={T.stepJoins}>
      <div className="flex flex-col gap-2">
        {data.can.editSettings ? (
          <Select
            label={T.officerChannel}
            placeholder={T.pickChannel}
            value={settings.channel?.id ?? NONE}
            options={[
              { id: NONE, label: T.noChannel },
              ...channels.map((c) => ({
                id: c.id,
                label: c.missing.length ? T.channelCantPost(c.name ?? c.id) : T.channelLabel(c.name ?? c.id),
              })),
              // A saved channel the bot can't see any more still shows, so the select says what's saved.
              ...(settings.channel && !channels.some((c) => c.id === settings.channel!.id)
                ? [{ id: settings.channel.id, label: T.channelGone }]
                : []),
            ]}
            onChange={pickChannel}
          />
        ) : (
          <>
            <h4 className="text-sm font-medium text-zinc-300">{T.officerChannel}</h4>
            <p className="font-medium">{settings.channel?.name ? T.channelLabel(settings.channel.name) : T.noChannel}</p>
          </>
        )}
        <p className="text-sm text-zinc-400">{T.officerChannelHint}</p>
        <ChannelNotes channel={settings.channel} />
      </div>
      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-medium text-zinc-300">{T.autoApprove}</h4>
        <p>{settings.autoApprove ? T.autoApproveOn(T.autoApproveWhere(siteFeatures())) : T.autoApproveOff}</p>
        {data.can.editSettings && !confirming && (
          <button
            type="button"
            className={`${secondaryClass} self-start`}
            disabled={saving}
            onClick={() => (settings.autoApprove ? void save({ autoApprove: false }, T.autoApproveSaved(false)) : setConfirming(true))}
          >
            {settings.autoApprove ? T.turnOff : T.turnOn}
          </button>
        )}
        {confirming && (
          <ConfirmBox
            lines={T.confirmAutoApprove(T.autoApproveWhere(siteFeatures()))}
            action={T.turnOnAnyway}
            onCancel={() => setConfirming(false)}
            onConfirm={async () => {
              setConfirming(false);
              await save({ autoApprove: true }, T.autoApproveSaved(true));
            }}
          />
        )}
      </div>
      {!data.can.editSettings && <p className="text-sm text-zinc-400">{T.onlyLeaderSettings}</p>}
    </Step>
  );
}
