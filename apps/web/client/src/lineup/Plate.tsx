import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { RankMark, rankOf } from "../components/RankBadge.js";
import { ROLE_PATH, OS_STYLE } from "../components/RoleBadge.js";
import { text } from "../text.js";
import type { LineupPerson, SpecRole, SpotSpec } from "./api.js";
import { firstName } from "./sheet.js";
import { fitLevel, levelOnCard, specAt, type FitLevel } from "./nameFit.js";
import { useCardFit } from "./cardFit.js";

// One name plate: a class bar, the name with its rank mark, the spec it plays
// set right against two small badges, MS and OS: the lit one is what they play
// here (OS with a gold ring), the grey one plays that instead. The name and
// spec shrink to fit (nameFit.ts).
// Pressing a badge never starts a drag.

const T = text.lineup;
const GREY = "border-zinc-700 bg-zinc-800 text-zinc-500";

export function RoleGlyph({ role, size = 12 }: { role: SpecRole; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ROLE_PATH[role]} />
    </svg>
  );
}

function Badge({ role, on, os, label, onPick, large, ring }: { role: SpecRole; on: boolean; os: boolean; label: string; onPick?: () => void; large: boolean; ring?: boolean }) {
  // A ringed badge fills with its role's colour and wears the moving ring, never the gold one too.
  const look = ring ? `badge-lit badge-lit-${role}` : on ? `${OS_STYLE[role].box} ${os ? "os-ring" : ""}` : GREY;
  const box = `relative inline-flex shrink-0 items-center justify-center rounded-[5px] border ${large ? "size-11 rounded-lg" : "size-6"} ${look}`;
  if (!onPick)
    return (
      <span className={box} title={label}>
        <RoleGlyph role={role} size={large ? 18 : 12} />
        <span className="sr-only">{label}</span>
      </span>
    );
  return (
    <button
      type="button"
      className={`${box} relative cursor-pointer hover:outline hover:outline-1 hover:outline-zinc-400 ${large ? "" : "after:absolute after:-inset-[6px]"}`}
      title={label}
      aria-label={label}
      aria-pressed={on}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (!on) onPick();
      }}
    >
      <RoleGlyph role={role} size={large ? 18 : 12} />
    </button>
  );
}

export type PlateProps = {
  person: LineupPerson;
  spec: SpotSpec;
  /** On the sheet: its state words show for someone no longer in. */
  stale?: boolean;
  picked?: boolean;
  lifted?: boolean;
  /** Could bring the selected buff: lit until it's unselected. */
  lit?: boolean;
  /** The phone's 48 px rows and 44 px badges. */
  large?: boolean;
  onSpec?: (spec: SpotSpec) => void;
  /** Someone on two spots of one card: where the other one is. */
  clash?: string;
  extra?: ReactNode;
};

/** The inside of a plate; the caller's button or row holds it. */
export function PlateBody({ person: p, spec, stale, onSpec, large = false, clash, extra, ringed }: PlateProps & { ringed?: SpotSpec | null }) {
  const os = spec === "OFF" && !!p.offSpec;
  const role = os ? p.offRole! : p.role;
  const specName = (os ? p.offSpec : p.spec) ?? T.noSpec;
  const rank = rankOf(p.type, p.lead);
  const first = firstName(p);
  const full = p.name ?? first;
  // The words on the right: their state, where the other copy of them is, or their spec. No class word anywhere: the colour says it (the owner).
  const words = stale && p.state !== "IN" ? T.plateState[p.state] : clash;
  // Words that aren't a spec shorten too, before a name is cut (QA): "Saved: Barrow 2" becomes "Saved".
  const wordsShort = words?.split(":")[0];
  const level = useFitLevel({ full, first, spec: words ?? specName, short: wordsShort ?? specAt(specName, 2, T.specShort), specMayGo: !words });
  const refs = level.refs;
  return (
    <>
      <span className="plate-bar w-1 shrink-0 self-stretch" aria-hidden="true" />
      <span ref={refs.box} data-nm data-level={level.at} className="flex min-w-0 flex-1 items-center overflow-hidden whitespace-nowrap">
        <span ref={refs.name} className={`min-w-0 truncate font-semibold ${large ? "text-base" : "@max-[229px]:text-[13px] @max-[229px]:tracking-[-0.01em]"}`}>
          {level.at === 0 ? full : first}
        </span>
        {level.at < 3 && (
          // The mark never takes a press meant for the plate (QA): pressing on it picks the person.
          <span ref={refs.mark} className="pointer-events-none inline-flex shrink-0">
            <RankMark rank={rank} />
          </span>
        )}
      </span>
      <span ref={refs.spec} className={`plate-spec shrink-0 text-right whitespace-nowrap ${large ? "text-sm" : "text-xs"} ${stale ? "text-red-300" : "text-zinc-400"}`} title={words && level.at >= 2 && wordsShort !== words ? words : undefined} data-spec>
        {words ? (level.at >= 2 ? wordsShort : words) : level.at === 4 ? "" : specAt(specName, level.at, T.specShort)}
      </span>
      {extra}
      <span className={`relative z-[1] inline-flex shrink-0 items-center ${large ? "gap-1" : "gap-[2px] @max-[229px]:gap-0"}`}>
        <Badge role={p.role} on={!os} os={false} large={large} ring={ringed === "MAIN"} label={T.msBadge(p.spec ?? T.noSpec, T.roleWord[p.role], !os)} onPick={onSpec ? () => onSpec("MAIN") : undefined} />
        {p.offRole ? (
          <Badge role={p.offRole} on={os} os large={large} ring={ringed === "OFF"} label={T.osBadge(p.offSpec ?? "", T.roleWord[p.offRole], os)} onPick={onSpec ? () => onSpec("OFF") : undefined} />
        ) : (
          <span className={`invisible ${large ? "size-11" : "size-6"}`} aria-hidden="true" />
        )}
      </span>
      <span className="sr-only">{T.plate(first, specName, T.roleWord[role]) + (os ? `, ${T.plateOs}` : "")}</span>
    </>
  );
}

/**
 * The level this plate shows, re-checked whenever it resizes or the font loads.
 * The room is the name's box plus the words on the right (the box takes
 * whatever the badges leave), so it's the same at every level.
 */
function useFitLevel(texts: { full: string; first: string; spec: string; short: string; specMayGo: boolean }) {
  const box = useRef<HTMLSpanElement>(null);
  const name = useRef<HTMLSpanElement>(null);
  const mark = useRef<HTMLSpanElement>(null);
  const spec = useRef<HTMLSpanElement>(null);
  const [own, setOwn] = useState<FitLevel>(0);
  const [font, setFont] = useState(0);
  const card = useCardFit();
  const key = useId();
  const markWidth = useRef(19);
  useEffect(() => {
    let live = true;
    void document.fonts?.ready.then(() => live && setFont((n) => n + 1));
    return () => {
      live = false;
    };
  }, []);
  useLayoutEffect(() => {
    const b = box.current;
    const n = name.current;
    const s = spec.current;
    if (!b || !n || !s) return;
    const measure = () => {
      if (mark.current) markWidth.current = mark.current.getBoundingClientRect().width;
      const room = b.getBoundingClientRect().width + s.getBoundingClientRect().width;
      if (room <= 0) return;
      setOwn(fitLevel({ full: textWidth(texts.full, n), first: textWidth(texts.first, n), spec: textWidth(texts.spec, s), short: textWidth(texts.short, s), mark: markWidth.current }, room, texts.specMayGo));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(b.closest(".plate") ?? b);
    return () => watch.disconnect();
  }, [texts.full, texts.first, texts.spec, texts.short, texts.specMayGo, font]);
  // Last names show only where every plate on the card fits them (the owner).
  const report = card?.report;
  useEffect(() => {
    if (!report) return;
    report(key, own);
    return () => report(key, null);
  }, [report, key, own]);
  const at = levelOnCard(own, card?.full);
  return { at, refs: { box, name, mark, spec } };
}

/** A plate's own classes: its class (tinted with Class colors on), picked, stale, lifted, lit. */
export function plateClass({ person: p, stale, picked, lifted, lit, large, badgeLit }: PlateProps & { badgeLit?: boolean }): string {
  return [
    "plate @container flex w-full items-center gap-[5px] overflow-hidden rounded-[5px] border pr-[5px] text-left text-zinc-100 select-none",
    large ? "min-h-12 gap-2 text-sm" : "min-h-[34px] text-sm",
    p.wowClass ? `cc-${p.wowClass}` : "",
    p.type === "FREE_LANCER" ? "free" : "",
    stale ? "stale" : "",
    picked ? "picked" : "",
    lifted ? "lifted" : "",
    lit ? "lit" : "",
    badgeLit && !lit ? "badge-lit-row" : "",
  ].join(" ");
}

let canvas: HTMLCanvasElement | null = null;
/** A text's width in an element's own font (letter spacing included). */
function textWidth(text: string, like: HTMLElement): number {
  canvas ??= document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return like.scrollWidth;
  const css = getComputedStyle(like);
  ctx.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
  const spacing = parseFloat(css.letterSpacing) || 0;
  return ctx.measureText(text).width + spacing * [...text].length;
}
