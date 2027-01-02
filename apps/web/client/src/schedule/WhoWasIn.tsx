import { useEffect, useId, useState } from "react";
import { buttonClass, secondaryClass } from "../App.js";
import { Dialog, dialogFooter, pinnedFooter } from "../components/Dialog.js";
import { classText } from "../components/classColors.js";
import { text } from "../text.js";
import { getWho, whoCall, type WhoPerson, type WhoWasIn } from "./api.js";

// Who was in a raid on one of its nights (the owner's "who's already saved",
// 2027-01-01): the lineup, ticked, then its subs and anyone added, with the
// rest of the team behind "+ Add someone". Everyone ticked on a night with a
// kill is saved to the raid until the reset. Someone saved to another copy
// of the raid is shown locked, with where. Officers only; opened from the
// raid's row in Results.

const W = text.schedule.who;

function Row({ person: p, ticked, onToggle }: { person: WhoPerson; ticked: boolean; onToggle: (on: boolean) => void }) {
  const id = useId();
  const locked = p.savedTo !== null && !ticked;
  return (
    <li className="flex min-h-11 items-center gap-3 border-t border-line py-1.5 first:border-t-0">
      <input
        id={id}
        type="checkbox"
        className="size-5 shrink-0 accent-indigo-500"
        checked={ticked}
        disabled={locked}
        aria-describedby={p.savedTo ? `${id}-saved` : undefined}
        onChange={(e) => onToggle(e.target.checked)}
      />
      <label htmlFor={id} className={`flex min-w-0 grow flex-wrap items-baseline gap-x-2 ${locked ? "text-muted" : ""}`}>
        <span className={`font-semibold ${locked ? "" : classText(p.wowClass)}`}>{p.name ?? W.noName}</span>
        {p.spec && <span className="text-[13px] text-muted">{p.spec}</span>}
        {p.away && <span className="text-[13px] text-amber-300">{W.away[p.away]}</span>}
      </label>
      {p.savedTo && (
        <span id={`${id}-saved`} className={`shrink-0 text-[13px] ${ticked ? "text-red-300" : "text-muted"}`}>
          <span aria-hidden="true">🔒 </span>
          {W.savedTo(p.savedTo)}
        </span>
      )}
    </li>
  );
}

function Section({ heading, people, ticked, onToggle }: { heading: string; people: WhoPerson[]; ticked: ReadonlySet<string>; onToggle: (key: string, on: boolean) => void }) {
  if (people.length === 0) return null;
  return (
    <section className="flex flex-col">
      <h3 className="text-xs font-semibold tracking-[0.08em] text-muted uppercase">{heading}</h3>
      <ul>
        {people.map((p) => (
          <Row key={p.key} person={p} ticked={ticked.has(p.key)} onToggle={(on) => onToggle(p.key, on)} />
        ))}
      </ul>
    </section>
  );
}

export function WhoWasInDialog({ raidId, raidNightId, raidName, onClose, onSaved }: { raidId: string; raidNightId: string; raidName: string; onClose: () => void; onSaved: (words: string) => void }) {
  const [who, setWho] = useState<WhoWasIn | null | "failed">(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const load = async (keep?: ReadonlySet<string>) => {
    const r = await getWho(raidId, raidNightId);
    if (r.status !== "ok") return setWho("failed");
    setWho(r.data);
    setTicked(new Set(keep ?? r.data.people.filter((p) => p.in).map((p) => p.key)));
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raidId, raidNightId]);
  const toggle = (key: string, on: boolean) =>
    setTicked((t) => {
      const next = new Set(t);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const send = async (keys: string[] | null) => {
    setBusy(true);
    setError(undefined);
    const r = await whoCall(raidId, raidNightId, keys);
    setBusy(false);
    if (r.status === "ok") {
      onSaved(W.saved);
      return onClose();
    }
    const code = r.status === "conflict" ? r.code : undefined;
    if (code === "saved_elsewhere") {
      setError(W.refused.saved_elsewhere);
      return load(ticked);
    }
    setError(code === "no_result" || code === "not_member" || code === "raid_cancelled" || code === "night_cancelled" ? W.refused[code] : W.refused.other);
  };
  if (who === null || who === "failed")
    return (
      <Dialog title={W.title} eyebrow={W.eyebrow(raidName)} onClose={onClose}>
        <p className="text-sm text-muted" role={who === "failed" ? "alert" : "status"}>
          {who === "failed" ? W.failed : W.loading}
        </p>
      </Dialog>
    );
  const shown = [...who.people, ...(adding ? who.others : [])];
  const order = new Map(shown.map((p, i) => [p.key, i]));
  const keys = [...ticked].filter((k) => order.has(k)).sort((a, b) => order.get(a)! - order.get(b)!);
  // Back to the lineup only sets the ticks back (UX); Save sends it, as the lineup when it matches.
  const usual = [...who.people, ...who.others].filter((p) => p.usual).map((p) => p.key);
  const atUsual = keys.length === usual.length && usual.every((k) => ticked.has(k));
  const unchanged = keys.length === who.people.filter((p) => p.in).length && who.people.every((p) => !p.in || ticked.has(p.key));
  const save = () => {
    if (unchanged && (who.edited ? !atUsual : true)) return onClose();
    void send(atUsual ? null : keys);
  };
  return (
    <Dialog
      title={W.title}
      eyebrow={W.eyebrow(who.name)}
      onClose={onClose}
      pinned={
        <p className="text-sm font-semibold" aria-live="polite" data-who-count>
          {W.count(keys.length, who.size)}
        </p>
      }
    >
      <p className="text-sm text-zinc-300">{who.kill ? W.lead : W.noKill}</p>
      {error && (
        <p role="alert" className="rounded-lg border border-red-800 bg-red-950/60 px-3 py-2 text-sm text-red-200">
          {error}
        </p>
      )}
      <Section heading={W.lineup} people={who.people.filter((p) => p.from === "LINEUP")} ticked={ticked} onToggle={toggle} />
      <Section heading={W.subs} people={who.people.filter((p) => p.from === "SUB")} ticked={ticked} onToggle={toggle} />
      <Section heading={W.added} people={who.people.filter((p) => p.from === "ADDED")} ticked={ticked} onToggle={toggle} />
      {who.others.length > 0 &&
        (adding ? (
          <Section heading={W.addHeading} people={who.others} ticked={ticked} onToggle={toggle} />
        ) : (
          <button type="button" className="min-h-11 self-start text-sm font-medium text-indigo-300 hover:text-indigo-200" onClick={() => setAdding(true)}>
            {W.add}
          </button>
        ))}
      <div className={`${dialogFooter} ${pinnedFooter}`}>
        {!atUsual ? (
          <button type="button" className="min-h-11 text-sm font-medium text-indigo-300 hover:text-indigo-200" onClick={() => setTicked(new Set(usual))}>
            {W.reset}
          </button>
        ) : (
          <span />
        )}
        <span className="flex gap-2">
          <button type="button" className={secondaryClass} onClick={onClose}>
            {W.cancel}
          </button>
          <button type="button" className={buttonClass} disabled={busy} onClick={save}>
            {W.save}
          </button>
        </span>
      </div>
    </Dialog>
  );
}
