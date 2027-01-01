import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { secondaryClass, type GateControl } from "../App.js";
import { useLiveGuild } from "../LiveUpdates.js";
import { PAGES } from "../pages.js";
import { text } from "../text.js";
import { clockOf, dayOf, shortDate, zoneName } from "../schedule/api.js";
import { getPublished, type LineupPerson, type PublishedData } from "./api.js";
import { PlateBody, plateClass } from "./Plate.js";
import { ColorsButton } from "./LineupPage.js";

// One raid's published lineup, read-only (the canvas's read-only boards):
// what raiders see, and what Discord's Full lineup button will open. Never
// the draft. A spot whose person isn't in tonight any more reads Open.

const T = text.lineup;
const COLORS_KEY = "rc-lineup-class-colors";

export function ReadOnlyLineup({ nightId, raidId, control }: { nightId: string; raidId: string; control: GateControl }) {
  const query = useQuery({ queryKey: ["lineup-published", nightId, raidId], queryFn: () => getPublished(nightId, raidId) });
  const result = query.data;
  useEffect(() => {
    if (!result) return;
    if (result.status === "signedOut") control.signedOut();
    if (result.status === "closed" && result.reason !== "not_allowed") control.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);
  const guildId = result?.status === "ok" ? result.data.guildId : undefined;
  const live = useLiveGuild(guildId);
  useEffect(() => {
    if (live.revision) void query.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.revision]);
  const back = (
    <Link to={PAGES.night} search={{ id: nightId }} className={secondaryClass}>
      {T.readOnly.back}
    </Link>
  );
  if (!result || result.status === "signedOut") return <p className="text-sm text-muted" role="status">{T.loading}</p>;
  if (result.status === "notFound")
    return (
      <div className="flex flex-col gap-3">
        <p className="text-zinc-300">{T.readOnly.gone}</p>
        {back}
      </div>
    );
  if (result.status === "closed")
    return (
      <div className="flex flex-col gap-3">
        <p className="text-zinc-300">{T.readOnly.noAccess}</p>
        {back}
      </div>
    );
  if (result.status !== "ok") return <p role="alert">{text.unreachable}</p>;
  return <Board data={result.data} nightId={nightId} />;
}

function Board({ data, nightId }: { data: PublishedData; nightId: string }) {
  const [classColors, setClassColors] = useState(() => typeof localStorage !== "undefined" && localStorage.getItem(COLORS_KEY) === "1");
  const zone = data.timezone;
  const when = `${shortDate(data.publishedAt, zone)}, ${clockOf(data.publishedAt, zone)} ${zoneName(zone)}`;
  const me = data.spots.find((s) => s.person?.me);
  return (
    <div className={`flex flex-col gap-3 ${classColors ? "class-plates" : ""}`}>
      <div className="flex flex-wrap items-end justify-between gap-2.5">
        <div className="flex min-w-0 flex-col gap-0.5">
          <Link to={PAGES.night} search={{ id: nightId }} className="mb-1 text-sm text-indigo-300 hover:underline">
            {T.readOnly.back}
          </Link>
          <span className="text-xs font-semibold tracking-[0.06em] text-indigo-300 uppercase">{T.readOnly.eyebrow(data.teamName)}</span>
          <h2 className="text-xl font-bold lg:text-[22px]">{T.readOnly.title(data.raid.label, dayOf(data.night.startsAt, zone))}</h2>
          <span className="text-[13px] text-muted">{T.readOnly.published(data.publishedBy, when)}</span>
        </div>
        <ColorsButton
          classColors={classColors}
          setClassColors={(on) => {
            setClassColors(on);
            localStorage.setItem(COLORS_KEY, on ? "1" : "0");
          }}
        />
      </div>
      {me && (
        <p className="rounded-[10px] border border-[#3f7a4f] bg-[#14251a] px-3 py-2.5 text-[13px]">
          <strong>{T.readOnly.you}</strong> · {T.where(data.raid.name, me.group)}
        </p>
      )}
      <p className="text-[13px] text-muted">{T.supply(data.supply)}</p>
      <div className="grid gap-1.5 [grid-template-columns:repeat(auto-fill,minmax(260px,340px))]">
        {Array.from({ length: data.raid.groups }, (_, g) => (
          <div key={g} className="flex min-w-0 flex-col gap-[3px] rounded-lg border border-line bg-bar p-[5px]">
            <h3 className="mb-px text-[10px] font-semibold tracking-[0.06em] text-zinc-400 uppercase">{T.group(g + 1)}</h3>
            {[1, 2, 3, 4, 5].map((slot) => {
              const s = data.spots.find((x) => x.group === g + 1 && x.slot === slot);
              if (!s?.person)
                return (
                  <div key={slot} className="flex min-h-[30px] items-center rounded-[5px] border border-dashed border-zinc-700 px-2 text-xs text-zinc-500">
                    {T.open}
                  </div>
                );
              const person: LineupPerson = { key: String(slot), ...s.person, state: "IN", outAt: null, mark: null, attendance: { satOut: null, satOutLast: null, noShows: 0, noShowLast: null, calledOut: 0 } };
              return (
                <div key={slot} className={`${plateClass({ person, spec: s.person.spec_ })} ${s.person.me ? "ring-2 ring-green-400" : ""}`}>
                  <PlateBody person={person} spec={s.person.spec_} />
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
