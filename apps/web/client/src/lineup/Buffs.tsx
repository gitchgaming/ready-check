import { useId, useState } from "react";
import { text } from "../text.js";
import { alternatives, type Buff, type BuffCount } from "./buffList.js";
import { buffTitle } from "./buffWords.js";

// The buff lines under each group and each raid (the canvas's buffs board):
// closed, one line says how many; open, missing ones are dashed red chips and
// present ones grey, each naming what it does and who brings it on hover.

const T = text.lineup;
const Caret = ({ open }: { open: boolean }) => (
  <span className="w-2.5 shrink-0 text-[10px] text-zinc-400" aria-hidden="true">
    {open ? "▾" : "▸"}
  </span>
);

/** Pressing a present buff blinks who brings it. */
export type ShowGivers = (keys: string[]) => void;

function Chip({ buff, from, keys, missing, onShow }: { buff: Buff; from?: string[]; keys?: string[]; missing?: boolean; onShow?: ShowGivers }) {
  const title = buffTitle(buff, from, missing);
  // A missing pair that replaces each other reads as one choice: "Sunder Armor or Expose Armor".
  const others = alternatives(buff);
  const name = missing && others.length ? T.either(buff.name, others.map((b) => b.name).join(" or ")) : buff.name;
  if (!missing && onShow && keys?.length)
    return (
      <button type="button" title={title} aria-label={T.showGivers(buff.name)} onClick={() => onShow(keys)} className="min-h-6 cursor-pointer rounded-full border border-transparent bg-zinc-800 px-[7px] py-0.5 text-[11px] text-zinc-300 hover:border-zinc-500 hover:text-zinc-100 pointer-coarse:min-h-11">
        {name}
      </button>
    );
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

/** A raid's buffs and boss debuffs: "1 missing · Leader of the Pack", open to see them all. */
export function RaidBuffs({ missing, present, placed, open: forced, onShow }: { missing: Buff[]; present: BuffCount[]; placed: number; open: boolean; onShow?: ShowGivers }) {
  const [mine, setMine] = useState<boolean | null>(null);
  const open = mine ?? forced;
  const id = useId();
  const chip = placed === 0 ? "bg-zinc-800 text-zinc-300" : missing.length ? "bg-[#3d331a] text-[#ffe08a]" : "bg-[#1f3a2c] text-[#b7f0cf]";
  const words = placed === 0 ? T.nobodyPlaced : missing.length ? T.missing(missing.length) : T.allCovered;
  const firstTwo = missing.slice(0, 2).map((b) => b.name).join(", ");
  return (
    <div className="border-t border-line pt-1.5 text-xs">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setMine(!open)} className="flex min-h-7 pointer-coarse:min-h-11 w-full cursor-pointer flex-wrap items-center gap-1.5 text-left text-zinc-300 hover:text-zinc-100">
        <Caret open={open} />
        <span className="font-semibold">{T.raidBuffs}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs ${chip}`}>{words}</span>
        {!open && placed > 0 && missing.length > 0 && (
          <span className="truncate text-zinc-400">
            {firstTwo}
            {missing.length > 2 ? ` ${T.more(missing.length - 2)}` : ""}
          </span>
        )}
      </button>
      {open && (
        <div id={id} className="mt-1.5 flex flex-col gap-1.5">
          {missing.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-1 text-[10px] font-semibold tracking-[0.06em] text-zinc-400 uppercase">{T.missingHeading}</span>
              {missing.map((b) => (
                <Chip key={b.id} buff={b} missing />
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
        </div>
      )}
    </div>
  );
}
