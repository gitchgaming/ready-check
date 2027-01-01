import { Link } from "@tanstack/react-router";
import { PAGES } from "../pages.js";
import { listNames, text } from "../text.js";
import type { NightData } from "../schedule/api.js";

// The Night page's lineup card: officers get one Open lineup button with the
// draft's state (and how many published spots need filling again);
// everyone gets View lineup for each published raid, and their own line per
// card once they're in a published lineup.

const T = text.lineup.night;
const link = "inline-flex min-h-11 items-center justify-center rounded-[10px] border border-line-strong px-3.5 text-sm font-semibold hover:bg-zinc-800";

export function LineupLines({ data }: { data: NightData }) {
  const l = data.lineup;
  if (!l) return null;
  const officer = l.state !== null;
  const raids = data.night.raids.filter((r) => l.publishedRaidIds.includes(r.id));
  const mine = l.mine ?? [];
  // A night published with only subs still tells its subs (their lines alone, with no View).
  if (!officer && raids.length === 0 && !mine.length) return null;
  if (data.night.raids.length === 0 || data.night.cancelled) return null;
  // Their own lines link to their raids; View offers the rest (officers get every raid).
  const linked = new Set(officer ? [] : (l.mine ?? []).flatMap((m) => (m.state === "placed" && m.raidId ? [m.raidId] : [])));
  const others = raids.filter((r) => !linked.has(r.id));
  return (
    <section aria-labelledby="lineup-title" className="flex flex-col gap-2.5 rounded-[14px] border border-line bg-surface px-4 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="lineup-title" className="text-base font-bold">
          {T.heading}
        </h3>
        {officer && (
          <span className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className={`rounded-full px-2 py-0.5 ${l.state === "PUBLISHED" ? "bg-[#1f3a2c] text-[#b7f0cf]" : "bg-zinc-800 text-zinc-300"}`}>{T.state[l.state!]}</span>
            {!!l.toFill && <span className="rounded-full bg-[#3d331a] px-2 py-0.5 text-[#ffe08a]">{T.toFill(l.toFill)}</span>}
          </span>
        )}
      </div>
      {officer && !!l.unpublished?.length && (
        <p role="note" className="rounded-[10px] border border-[#6b5a1f] bg-[#2a2413] px-3 py-2 text-[13px] text-[#ffe08a]">
          {T.unpublished(listNames(l.unpublished))}
        </p>
      )}
      {l.mine && l.mine.length > 0 && (
        <div className="flex flex-col gap-0.5 rounded-[10px] border border-[#3f7a4f] bg-[#14251a] px-3 py-2.5 text-[13px]">
          <span className="font-semibold">{T.yours}</span>
          {/* Each line opens that raid's lineup, so a raider needs no row of buttons. */}
          {l.mine.map((m) => <MineLine key={m.card} line={m} night={data.night.id} />)}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {officer && (
          <Link to={PAGES.lineup} search={{ night: data.night.id }} className={`${link} border-accent bg-accent text-white hover:bg-indigo-500`}>
            {T.open}
          </Link>
        )}
        {others.length > 0 && (
          <>
            <span className="text-[13px] text-muted">{T.viewLabel}</span>
            {others.map((r) => (
              <Link key={r.id} to={PAGES.lineup} search={{ night: data.night.id, raid: r.id }} className={link} aria-label={T.view(r.name)}>
                {r.name}
              </Link>
            ))}
          </>
        )}
      </div>
      {!officer && raids.length === 0 && !mine.length && <p className="text-[13px] text-muted">{T.none}</p>}
    </section>
  );
}

type Mine = NonNullable<NonNullable<NightData["lineup"]>["mine"]>[number];

function MineLine({ line: m, night }: { line: Mine; night: string }) {
  if (m.state === "sub" && !m.raidId) return <span className="flex min-h-11 items-center">{T.sub(m.raid!)}</span>;
  if (m.state === "sub")
    return (
      <Link to={PAGES.lineup} search={{ night, raid: m.raidId! }} className="flex min-h-11 items-center underline decoration-[#3f7a4f] underline-offset-4 hover:decoration-current">
        {T.sub(m.raid!)}
      </Link>
    );
  if (m.state !== "placed") return <span className="flex min-h-11 items-center">{m.state === "not_placed" ? T.notPlaced(m.card) : T.noLineup(m.card)}</span>;
  return (
    <Link to={PAGES.lineup} search={{ night, raid: m.raidId! }} className="flex min-h-11 items-center underline decoration-[#3f7a4f] underline-offset-4 hover:decoration-current">
      {T.placed(m.raid!, m.group!, m.os)}
    </Link>
  );
}
