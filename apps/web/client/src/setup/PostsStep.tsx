import { useState } from "react";
import { buttonClass } from "../App.js";
import type { GuildSetup, SetupChannel } from "../session.js";
import { text } from "../text.js";
import { joinPostCall, schedulePostCall, type Settle, type Toast } from "./api.js";
import { Select, Step } from "./parts.js";

// The wizard's Discord posts step: where the bot posts each team's schedule
// and the guild's Ask to join post (with the officers' message and a
// preview). The bot posts by itself; officers only choose where. Saves at once.

const P = text.wizard.posts;
const NONE = "none";

const needs = (channel: SetupChannel) => channel.missing.map((p) => text.setup.permission[p]).join(", ");

/** The channel's problems and warnings, in words. */
export function ChannelNotes({ channel, posted, join }: { channel: SetupChannel | null; posted: boolean; join: boolean }) {
  if (!channel) return null;
  if (channel.name === null) return <p className="text-amber-200">{P.gone}</p>;
  if (channel.missing.length) return <p className="text-amber-200">{P.missing(needs(channel))}</p>;
  return (
    <>
      {!channel.everyoneCanView && <p className="text-amber-200">{join ? P.visitorsCantSee : P.raidersMayNotSee}</p>}
      <p className="text-sm text-muted">{posted ? P.posted : P.posting}</p>
    </>
  );
}

function ChannelPicker({ channels, value, onChange }: { channels: SetupChannel[]; value: SetupChannel | null; onChange: (id: string | null) => void }) {
  const options = [
    { id: NONE, label: P.noChannel },
    ...channels.map((ch) => ({ id: ch.id, label: ch.missing.length ? P.cantPost(ch.name ?? "") : text.setup.channelLabel(ch.name ?? "") })),
  ];
  return <Select label={P.channel} placeholder={P.pickChannel} value={value?.id ?? NONE} options={options} onChange={(id) => onChange(id === NONE ? null : id)} />;
}

export function PostsStep({ data, settle, onToast }: { data: GuildSetup; settle: Settle; onToast: (toast: Toast | undefined) => void }) {
  const { posts } = data;
  const channels = data.channels ?? [];
  const [message, setMessage] = useState(posts.join.message ?? "");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  const nameOf = (id: string | null) => (id ? (channels.find((c) => c.id === id)?.name ?? null) : null);

  if (!data.can.editPosts) return <p className="text-muted">{P.onlyOfficers}</p>;

  const saveSchedule = async (teamId: string, team: string, channelId: string | null) => {
    onToast(undefined);
    if (await settle(await schedulePostCall(teamId, channelId))) onToast({ message: P.savedSchedule(team, nameOf(channelId)) });
  };
  const saveJoin = async (channelId: string | null, words: string, done: string) => {
    onToast(undefined);
    setProblem(undefined);
    const result = await joinPostCall(data.guild.id, channelId, words);
    if (result.status === "invalid" && result.field === "message") {
      setProblem(P.badMessage);
      return;
    }
    if (await settle(result)) onToast({ message: done });
  };

  return (
    <>
      {posts.teams.map((team) => (
        <Step key={team.id} title={P.scheduleTitle(team.name)}>
          <p className="text-sm text-muted">{P.scheduleIntro}</p>
          <ChannelPicker channels={channels} value={team.channel} onChange={(id) => void saveSchedule(team.id, team.name, id)} />
          <ChannelNotes channel={team.channel} posted={team.posted} join={false} />
        </Step>
      ))}
      <Step title={P.joinTitle}>
        <p className="text-sm text-muted">{P.joinIntro}</p>
        <ChannelPicker
          channels={channels}
          value={posts.join.channel}
          onChange={(id) => void saveJoin(id, posts.join.message ?? "", P.savedJoin(nameOf(id)))}
        />
        <ChannelNotes channel={posts.join.channel} posted={posts.join.posted} join={true} />
        <label className="flex flex-col gap-1 text-sm font-medium text-zinc-300">
          {P.message}
          <textarea
            className="min-h-24 rounded-[10px] border border-line-strong bg-surface p-3 text-zinc-100"
            value={message}
            maxLength={1000}
            onChange={(e) => setMessage(e.target.value)}
            aria-describedby="join-message-hint"
          />
          <span id="join-message-hint" className="text-[13px] font-normal text-muted">
            {P.messageHint}
          </span>
        </label>
        {problem && (
          <p className="text-amber-200" role="alert">
            {problem}
          </p>
        )}
        <button
          type="button"
          className={`${buttonClass} self-start`}
          disabled={saving || message === (posts.join.message ?? "")}
          onClick={() => {
            setSaving(true);
            void saveJoin(posts.join.channel?.id ?? null, message, P.savedMessage).finally(() => setSaving(false));
          }}
        >
          {saving ? P.saving : P.save}
        </button>
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium text-zinc-300">{P.preview}</p>
          <div className="flex flex-col gap-2 rounded-lg border-l-4 border-indigo-400 bg-zinc-800 p-4">
            <p className="text-lg font-bold">{P.previewTitle(data.guild.name)}</p>
            {message.trim() && <p className="whitespace-pre-wrap text-zinc-200">{message.trim()}</p>}
            <p className="text-xs text-zinc-400">{P.previewSmall(data.guild.name)}</p>
            <div className="flex flex-wrap gap-2">
              <span className="rounded bg-indigo-600 px-4 py-1.5 text-sm font-medium text-white">{P.previewButton}</span>
              <span className="rounded bg-zinc-600 px-4 py-1.5 text-sm font-medium text-white">{P.previewPrivacy}</span>
            </div>
          </div>
        </div>
      </Step>
    </>
  );
}
