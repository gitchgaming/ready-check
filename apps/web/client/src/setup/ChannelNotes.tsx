import type { SetupChannel } from "../session.js";
import { text } from "../text.js";

// Settings' Discord posts card: what a chosen channel's notes say.

const P = text.wizard.posts;

const needs = (channel: SetupChannel) => channel.missing.map((p) => text.setup.permission[p]).join(", ");

/** The channel's problems and warnings, in words. */
export function ChannelNotes({ channel, posted, join }: { channel: SetupChannel | null; posted: boolean; join: boolean }) {
  if (!channel) return null;
  if (channel.name === null) return <p className="text-amber-200">{P.gone}</p>;
  if (channel.missing.length) return <p className="text-amber-200">{P.missing(needs(channel))}</p>;
  return (
    <>
      {!channel.everyoneCanView && <p className="text-amber-200">{join ? P.visitorsCantSee : P.raidersMayNotSee}</p>}
      {!join && channel.embedLinks === false && <p className="text-amber-200">{P.noEmbeds}</p>}
      <p className="text-sm text-muted">{posted ? P.posted : P.posting}</p>
    </>
  );
}
