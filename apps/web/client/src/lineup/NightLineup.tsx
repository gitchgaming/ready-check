import { Link } from "@tanstack/react-router";
import { buttonClass } from "../App.js";
import { PAGES } from "../pages.js";
import { listNames, text } from "../text.js";
import type { NightData } from "../schedule/api.js";

// The Night page's lineup (layout B, UX 2027-01-01): no card. Officers get
// the draft's state in muted words and one Open lineup button at the right of
// the top line (`LineupButton`); under the header, only when there's one, an
// amber line for spots to fill and raids raiders can't see yet, and a line
// with a raider's own lineup lines and View for each published raid
// (`LineupNotes`).

const T = text.lineup.night;
const smallLink = "inline-flex min-h-8 items-center rounded-md px-1.5 text-[13px] font-semibold text-indigo-300 underline-offset-4 hover:underline pointer-coarse:min-h-11";

const shows = (data: NightData) => data.lineup !== undefined && data.lineup !== null && data.night.raids.length !== 0 && !data.night.cancelled;

/** The draft's state, muted, and Open lineup (officers only). `fill` makes the button as wide as its cell (phones). */
export function LineupButton({ data, fill = false, stateShown = true }: { data: NightData; fill?: boolean; stateShown?: boolean }) {
  const l = data.lineup;
  if (!shows(data) || !l || l.state === null) return null;
  return (
    <>
      {/* Short of room (a laptop) it is read out but not shown, so the top stays one line. */}
      {stateShown && <span className="text-[13px] whitespace-nowrap text-muted max-[1599px]:sr-only">{T.stateLine(T.state[l.state])}</span>}
      <Link to={PAGES.lineup} search={{ night: data.night.id }} className={`${buttonClass} min-h-11 ${fill ? "w-full" : ""}`}>
        {T.open}
      </Link>
    </>
  );
}

/** Under the header: the amber line and the published line, each only when there's something to say. */
/** `warningsOnly`: once the night has started its raids' panels show everyone, so only an officer's warnings stay (UX, PR 136). */
export function LineupNotes({ data, warningsOnly = false }: { data: NightData; warningsOnly?: boolean }) {
  const l = data.lineup;
  if (!shows(data) || !l) return null;
  const officer = l.state !== null;
  const raids = data.night.raids.filter((r) => l.publishedRaidIds.includes(r.id));
  const mine = l.mine ?? [];
  // Their own lines link to their raids; View offers the rest (officers get every raid).
  const linked = new Set(officer ? [] : mine.flatMap((m) => (m.state === "placed" && m.raidId ? [m.raidId] : [])));
  const others = raids.filter((r) => !linked.has(r.id));
  const warn = officer ? [...(l.toFill ? [T.toFill(l.toFill)] : []), ...(l.unpublished?.length ? [T.unpublished(listNames(l.unpublished))] : [])] : [];
  return (
    <>
      {warn.length > 0 && (
        <p role="note" title={warn.join(" · ")} className="rounded-[10px] border border-[#6b5a1f] bg-[#2a2413] px-3 py-1.5 text-[13px] text-[#ffe08a] lg:truncate">
          {warn.join(" · ")}
        </p>
      )}
      {!warningsOnly && (mine.length > 0 || others.length > 0) && (
        <div aria-label={T.heading} role="group" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
          {mine.length > 0 && (
            <span className="flex flex-wrap items-center gap-x-2 rounded-[10px] border border-[#3f7a4f] bg-[#14251a] px-2.5 py-0.5">
              <span className="font-semibold">{T.yours}</span>
              {mine.map((m) => (
                <MineLine key={m.card} line={m} night={data.night.id} />
              ))}
            </span>
          )}
          {others.length > 0 && (
            <span className="flex flex-wrap items-center gap-x-1">
              <span className="text-muted">{T.viewLabel}</span>
              {others.map((r) => (
                <Link key={r.id} to={PAGES.lineup} search={{ night: data.night.id, raid: r.id }} className={smallLink} aria-label={T.view(r.name)}>
                  {r.name}
                </Link>
              ))}
            </span>
          )}
        </div>
      )}
    </>
  );
}

type Mine = NonNullable<NonNullable<NightData["lineup"]>["mine"]>[number];

function MineLine({ line: m, night }: { line: Mine; night: string }) {
  if (m.state === "sub" && !m.raidId) return <span className="inline-flex min-h-8 items-center pointer-coarse:min-h-11">{T.sub(m.raid!)}</span>;
  if (m.state === "sub")
    return (
      <Link to={PAGES.lineup} search={{ night, raid: m.raidId! }} className="inline-flex min-h-8 items-center pointer-coarse:min-h-11 underline decoration-[#3f7a4f] underline-offset-4 hover:decoration-current">
        {T.sub(m.raid!)}
      </Link>
    );
  if (m.state !== "placed") return <span className="inline-flex min-h-8 items-center pointer-coarse:min-h-11">{m.state === "not_placed" ? T.notPlaced(m.card) : T.noLineup(m.card)}</span>;
  return (
    <Link to={PAGES.lineup} search={{ night, raid: m.raidId! }} className="inline-flex min-h-8 items-center pointer-coarse:min-h-11 underline decoration-[#3f7a4f] underline-offset-4 hover:decoration-current">
      {T.placed(m.raid!, m.group!, m.os)}
    </Link>
  );
}
