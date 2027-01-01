import { useId, useState } from "react";
import { text } from "../text.js";
import { alternatives, type BlessingPlan, type Buff, type BuffCount } from "./buffList.js";
import { buffTitle, classWord } from "./buffWords.js";
import { classText } from "../components/classColors.js";
import { useHighlight } from "./highlight.js";
import { GROUP_CLASSES, type TokenCount, type TokenSlot } from "./tierTokens.js";

// The buff lines under each group and each raid (the canvas's buffs board):
// closed, one line says how many; open, missing ones are dashed red chips and
// present ones grey, each naming what it does and who brings it on hover.

const T = text.lineup;
const Caret = ({ open }: { open: boolean }) => (
  <span className="w-2.5 shrink-0 text-[10px] text-zinc-400" aria-hidden="true">
    {open ? "▾" : "▸"}
  </span>
);

/** The buff pill selected on the sheet: everyone who could bring it stays lit, on the Bench and in every raid, until it's pressed again (the owner). It's the page's one highlight (highlight.ts). */
const useBuffFocus = () => {
  const h = useHighlight();
  if (!h) return null;
  const light = h.light?.kind === "buff" ? h.light : null;
  return { focus: light ? { id: light.id, n: light.n } : null, toggle: (id: string) => h.toggle({ kind: "buff", id }), count: h.count };
};
/** Kept for the callers' props; selecting goes through the context. */
export type ShowGivers = (keys: string[]) => void;

function Chip({ buff, from, keys, missing, onShow, plan }: { buff: Buff; from?: string[]; keys?: string[]; missing?: boolean; onShow?: ShowGivers; plan?: BlessingPlan }) {
  const title = buffTitle(buff, from, missing, plan);
  // A missing pair that replaces each other reads as one choice: "Sunder Armor or Expose Armor".
  const others = alternatives(buff);
  const name = missing && others.length ? T.either(buff.name, others.map((b) => b.name).join(" or ")) : buff.name;
  const ctx = useBuffFocus();
  void keys;
  void onShow;
  if (ctx) {
    const on = ctx.focus?.id === buff.id || (!!ctx.focus && others.some((o) => o.id === ctx.focus!.id));
    return (
      <button type="button" title={title} aria-pressed={on} aria-label={T.showGivers(name, ctx.count(buff.id))} onClick={() => ctx.toggle(buff.id)} className={`min-h-6 cursor-pointer rounded-full px-[7px] py-0.5 text-[11px] pointer-coarse:min-h-11 ${missing ? "border border-dashed border-[#8a4a4a] text-[#ffb3b3]" : "border border-transparent bg-zinc-800 text-zinc-300 hover:border-zinc-500 hover:text-zinc-100"} ${on ? "buff-on" : ""}`}>
        {name}
      </button>
    );
  }
  return (
    <span title={title} className={`rounded-full px-[7px] py-0.5 text-[11px] ${missing ? "border border-dashed border-[#8a4a4a] text-[#ffb3b3]" : "bg-zinc-800 text-zinc-300"}`}>
      {name}
    </span>
  );
}

/** A group's own buffs: one line, open to see them. */
export function GroupBuffs({ buffs, open: forced, onShow }: { buffs: BuffCount[]; open: boolean; onShow?: ShowGivers }) {
  const [mine, setMine] = useState<boolean | null>(null);
  const open = mine ?? forced;
  const id = useId();
  if (buffs.length === 0)
    return (
      <p className="mt-0.5 flex min-h-5 items-center gap-1.5 rounded-[5px] bg-[#131316] px-1.5 py-[3px] text-[11px] text-zinc-400">
        <Caret open={false} />
        {T.noGroupBuffs}
      </p>
    );
  return (
    <div>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setMine(!open)} className="mt-0.5 flex min-h-6 pointer-coarse:min-h-11 w-full cursor-pointer flex-wrap items-center gap-1.5 rounded-[5px] bg-[#131316] px-1.5 py-[3px] text-left text-[11px] text-zinc-400 hover:text-zinc-100">
        <Caret open={open} />
        {T.groupBuffs(buffs.length)}
        {!open && <span className="truncate text-zinc-400">{buffs.map((b) => b.buff.name).slice(0, 2).join(" · ")}</span>}
      </button>
      {open && (
        <div id={id} className="mt-1 flex flex-wrap gap-1">
          {buffs.map((b) => (
            <Chip key={b.buff.id} buff={b.buff} from={b.from} keys={b.keys} onShow={onShow} />
          ))}
        </div>
      )}
    </div>
  );
}

/** One foldable section of a raid's buffs: "1 missing · Leader of the Pack", open to see them all. Utility counts nothing as missing. */
function BuffSection({ title, missing, present, placed, open: forced, onShow, blessings, utility = false }: { title: string; missing: Buff[]; present: BuffCount[]; placed: number; open: boolean; onShow?: ShowGivers; blessings?: BlessingPlan; utility?: boolean }) {
  const [mine, setMine] = useState<boolean | null>(null);
  const open = mine ?? forced;
  const id = useId();
  const chip = placed === 0 || utility ? "bg-zinc-800 text-zinc-300" : missing.length ? "bg-[#3d331a] text-[#ffe08a]" : "bg-[#1f3a2c] text-[#b7f0cf]";
  const words = placed === 0 ? T.nobodyPlaced : utility ? T.utilityCount(present.length) : missing.length ? T.missing(missing.length) : T.allCovered;
  const firstTwo = missing.slice(0, 2).map((b) => b.name).join(", ");
  // The selected pill's count goes on this heading line, where it moves nothing (UX).
  const focus = useBuffFocus();
  const picked = focus?.focus ? [...missing, ...present.map((c) => c.buff)].find((b) => b.id === focus.focus!.id || alternatives(b).some((o) => o.id === focus.focus!.id)) : undefined;
  return (
    <div className="border-t border-line pt-1.5 text-xs">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setMine(!open)} className="flex min-h-7 pointer-coarse:min-h-11 w-full cursor-pointer flex-wrap items-center gap-1.5 text-left text-zinc-300 hover:text-zinc-100">
        <Caret open={open} />
        <span className="font-semibold">{title}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs ${chip}`}>{words}</span>
        {picked && focus && (
          <span className="font-semibold text-white" role="status">
            {/* On a phone the short form, so the heading never wraps onto the pills (UX). */}
            <span className="hidden sm:inline">{T.canBring(focus.count(picked.id), picked.name)}</span>
            <span className="sm:hidden">{T.canBringIt(focus.count(picked.id))}</span>
          </span>
        )}
        {!open && placed > 0 && missing.length > 0 && (
          <span className="truncate text-zinc-400">
            {firstTwo}
            {missing.length > 2 ? ` ${T.more(missing.length - 2)}` : ""}
          </span>
        )}
      </button>
      {open && (
        <div id={id} className="mt-1.5 mb-2 flex flex-col gap-1.5">
          {missing.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-1 text-[10px] font-semibold tracking-[0.06em] text-zinc-400 uppercase">{T.missingHeading}</span>
              {missing.map((b) => (
                <Chip key={b.id} buff={b} missing plan={blessings} />
              ))}
            </div>
          )}
          {present.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-1 text-[10px] font-semibold tracking-[0.06em] text-zinc-400 uppercase">{T.present}</span>
              {present.map((b) => (
                <Chip key={b.buff.id} buff={b.buff} from={b.from} keys={b.keys} onShow={onShow} />
              ))}
            </div>
          )}
          {blessings && blessings.rows.length > 0 && <BlessingGrid plan={blessings} />}
        </div>
      )}
    </div>
  );
}

/** A raid's tier tokens, first of its foldable sections (UX): the slots it drops, then a pill per token group with how many placed can use it, which lights them like a buff pill. */
function TokenSection({ slots, counts, open: forced }: { slots: readonly TokenSlot[]; counts: TokenCount[]; open: boolean }) {
  const [mine, setMine] = useState<boolean | null>(null);
  const open = mine ?? forced;
  const id = useId();
  const h = useHighlight();
  const lit = h?.light?.kind === "token" ? h.light.group : null;
  const most = counts.filter((c) => c.most);
  const who = (c: TokenCount) => T.tokenWho(T.tokenGroup[c.group], GROUP_CLASSES[c.group].map(classWord).join(", "));
  return (
    <div className="border-t border-line pt-1.5 text-xs">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setMine(!open)} className="flex min-h-7 pointer-coarse:min-h-11 w-full cursor-pointer flex-wrap items-center gap-x-1.5 text-left text-zinc-300 hover:text-zinc-100">
        <Caret open={open} />
        <span className="font-semibold">{T.tierTokens}</span>
        <span className="text-zinc-400">{`· ${slots.map((s) => T.tokenSlot[s]).join(", ")}`}</span>
        {lit && (
          <span className="font-semibold text-white" role="status">
            {`· ${who(counts.find((c) => c.group === lit)!)}`}
          </span>
        )}
        {!open && !lit && most.length > 0 && <span className="truncate text-zinc-400">{`· ${T.mostContested(most.map((c) => T.tokenGroup[c.group]).join(", "))}`}</span>}
      </button>
      {open && (
        <div id={id} className="mt-1.5 mb-2 flex flex-wrap items-center gap-1">
          {counts.map((c) => {
            const on = lit === c.group;
            const label = T.tokenPill(T.tokenGroup[c.group], c.count, c.most);
            // "Most contested" is bold on a grey pill: some group always is, and amber here means something to fix (UX).
            return (
              <button key={c.group} type="button" title={who(c)} aria-pressed={on} aria-label={T.tokenLabel(label, who(c))} onClick={() => h?.toggle({ kind: "token", group: c.group })} className={`min-h-6 cursor-pointer rounded-full border px-[7px] py-0.5 text-[11px] pointer-coarse:min-h-11 border-transparent bg-zinc-800 text-zinc-300 hover:border-zinc-500 hover:text-zinc-100 ${on ? "buff-on" : ""}`}>
                {T.tokenPill(T.tokenGroup[c.group], c.count, false)}
                {c.most && <strong className="font-semibold text-zinc-100">{T.mostContestedTag}</strong>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** A raid's buffs in foldable sections (the owner): its tier tokens, raid buffs, boss debuffs and utility; Show buffs opens them all. */
export function RaidBuffs({ missing, present, placed, open, onShow, blessings, tokens }: { missing: Buff[]; present: BuffCount[]; placed: number; open: boolean; onShow?: ShowGivers; blessings?: BlessingPlan; tokens?: { slots: readonly TokenSlot[]; counts: TokenCount[] } }) {
  const of = (scopes: string[]) => ({ missing: missing.filter((b) => scopes.includes(b.scope)), present: present.filter((c) => scopes.includes(c.buff.scope)) });
  return (
    <div className="flex flex-col">
      {tokens && tokens.slots.length > 0 && <TokenSection slots={tokens.slots} counts={tokens.counts} open={open} />}
      <BuffSection title={T.raidBuffs} {...of(["raid", "resist"])} placed={placed} open={open} onShow={onShow} blessings={blessings} />
      <BuffSection title={T.bossDebuffs} {...of(["boss"])} placed={placed} open={open} onShow={onShow} />
      <BuffSection title={T.utility} {...of(["target"])} placed={placed} open={open} onShow={onShow} utility />
    </div>
  );
}

/** Who blesses which class: one row per Paladin, one column per class seated (auto-assigned, the owner's pick). */
function BlessingGrid({ plan }: { plan: BlessingPlan }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[10px] font-semibold tracking-[0.06em] text-zinc-400 uppercase">{T.blessingsHeading}</span>
      <div className="overflow-x-auto">
        <table className="border-separate border-spacing-x-2 text-[11px]" aria-label={T.blessingsLabel}>
          <thead>
            <tr>
              <td />
              {plan.classes.map((c) => (
                <th key={c} scope="col" className={`text-left font-semibold ${classText(c)}`}>
                  {classWord(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {plan.rows.map((r) => (
              <tr key={r.key ?? r.name}>
                <th scope="row" className="text-left font-semibold text-zinc-200">
                  {r.name}
                </th>
                {plan.classes.map((c) => (
                  <td key={c} className="text-zinc-300">
                    {r.byClass[c] ? T.blessingWord[r.byClass[c]] : ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
