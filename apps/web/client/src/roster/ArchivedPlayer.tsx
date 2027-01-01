import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { buttonClass } from "../App.js";
import { Chip } from "../components/Chip.js";
import { PageHeader } from "../components/PageHeader.js";
import { PAGES } from "../pages.js";
import { text } from "../text.js";
import { reinstate, type ArchivedData } from "./api.js";
import type { LastChange } from "./Manage.js";
import type { Saving } from "../me/api.js";

// An archived member's player page (officers, member.reinstate): who
// archived them, when and why, and Reinstate. Their old places are listed
// ticked, each with Raider or Trial; the officer can untick a place or switch
// its type, and nothing counts until Reinstate (the owner, 2027-01-01: edit
// on their page, then reinstate). A removed team's place can't come back.

const A = text.archive;
const M = text.manage;
const card = "flex flex-col gap-3 rounded-[14px] border border-line bg-surface p-4";
const cardHead = "border-b border-line pb-3 text-[15px] font-semibold";
const date = (iso: string, zone: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: zone }).format(new Date(iso));

type Pick = { keep: boolean; type: "RAIDER" | "TRIAL" };

export function ArchivedPlayer({ data, back, last, refetch, onReinstated }: { data: ArchivedData; back: ReactNode; last: LastChange | null; refetch: Saving; onReinstated: () => void }) {
  const navigate = useNavigate();
  const queries = useQueryClient();
  const id = useId();
  const name = data.characterName ?? data.member?.displayName ?? data.displayName;
  const live = data.places.filter((p) => !p.teamRemoved);
  const [picks, setPicks] = useState<Record<string, Pick>>(() => Object.fromEntries(live.map((p) => [p.teamMemberId, { keep: true, type: p.type }])));
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const set = (placeId: string, type: Pick["type"], change: Partial<Pick>) =>
    setPicks((all) => ({ ...all, [placeId]: { ...(all[placeId] ?? { keep: false, type }), ...change } }));
  const chosen = live.filter((p) => picks[p.teamMemberId]?.keep).map((p) => ({ teamMemberId: p.teamMemberId, type: picks[p.teamMemberId]!.type }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || data.block) return;
    setBusy(true);
    setRefusal(null);
    const result = await reinstate(data.guild.id, data.memberId, { version: data.version, places: chosen });
    setBusy(false);
    if (result.status === "ok") {
      // Their page as a member again: on their first team back, or as a Freelancer.
      onReinstated();
      queries.removeQueries({ queryKey: ["player", data.memberId, "archived"] });
      await queries.invalidateQueries({ queryKey: ["player", data.memberId] });
      void navigate({ to: PAGES.player, search: { member: data.memberId }, replace: true });
      return;
    }
    if (result.status === "refused") {
      setRefusal(A.refusal(result.code, result.detail));
      await refetch();
      return;
    }
    setRefusal(M.unreachable);
  };

  return (
    <>
      <PageHeader above={back} eyebrow={A.eyebrow(data.guild.name)} title={name} />
      {last?.kind === "removeMember" && (
        <p role="status" className="text-zinc-300">
          {last.line}
        </p>
      )}
      <section className={card} aria-labelledby={`${id}-h`}>
        <h3 id={`${id}-h`} className={cardHead}>
          {A.reinstate}
        </h3>
        <p className="text-sm break-words text-zinc-300 [overflow-wrap:anywhere]">
          {A.archivedBy(data.archivedBy?.displayName ?? null, date(data.archivedAt, data.guild.timezone))}
          {data.reason && (
            <>
              {" "}
              {A.reason(data.reason)}
            </>
          )}
        </p>
        <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)} aria-label={A.button(name)}>
          <p className="text-sm text-muted">{A.reinstateLine}</p>
          {data.places.length === 0 ? (
            <p className="text-sm text-zinc-300">{A.noPlaces}</p>
          ) : (
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-1 text-sm font-semibold">{A.placesLegend}</legend>
              {data.places.map((p) => {
                if (p.teamRemoved) return <p key={p.teamMemberId} className="text-sm text-muted">{A.teamGone(p.team.name)}</p>;
                // A place whose team was restored since the page opened starts unticked.
                const pick = picks[p.teamMemberId] ?? { keep: false, type: p.type };
                const chars = p.characters.map((c) => `${c.firstName} ${c.lastName}${c.isMain ? ` (${text.player.mainWord})` : ""}`).join(", ");
                return (
                  <div key={p.teamMemberId} className="flex flex-col gap-2 rounded-lg border border-line p-3">
                    <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
                      <input type="checkbox" className="size-5 accent-indigo-500" checked={pick.keep} onChange={() => set(p.teamMemberId, p.type, { keep: !pick.keep })} />
                      {A.keepPlace(p.team.name)}
                    </label>
                    {pick.keep && (
                      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={text.player.placeOn(p.team.name)}>
                        {(["RAIDER", "TRIAL"] as const).map((t) => (
                          <Chip key={t} type="radio" name={`${id}-${p.teamMemberId}`} checked={pick.type === t} onChange={() => set(p.teamMemberId, p.type, { type: t })} label={M.place[t]} />
                        ))}
                      </div>
                    )}
                    {pick.keep && pick.type === "TRIAL" && p.type !== "TRIAL" && <p className="text-sm text-muted">{A.newTrial}</p>}
                    {chars && <p className="text-sm text-muted">{A.characters(chars)}</p>}
                  </div>
                );
              })}
              {chosen.length === 0 && <p className="text-sm text-muted">{A.noneChosen}</p>}
            </fieldset>
          )}
          <p className="text-sm text-muted">{A.signUps}</p>
          {(refusal ?? (data.block ? A.refusal(data.block.code, data.block.detail) : null)) && (
            <p role="alert" className="text-sm text-amber-200">
              {refusal ?? A.refusal(data.block!.code, data.block!.detail)}
            </p>
          )}
          <div>
            <button type="submit" className={buttonClass} aria-disabled={busy || data.block !== undefined}>
              {busy ? M.saving : A.button(name)}
            </button>
          </div>
        </form>
      </section>
    </>
  );
}
