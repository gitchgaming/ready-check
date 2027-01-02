import type { ReactNode } from "react";
import { RankMark, rankOf } from "../components/RankBadge.js";
import { ROLE_PATH, OS_STYLE } from "../components/RoleBadge.js";
import { text } from "../text.js";
import type { LineupPerson, SpecRole, SpotSpec } from "./api.js";
import { firstName } from "./sheet.js";

// One name plate: a class bar, the first name with its rank mark, the spec
// it plays, and two small badges on the right, MS and OS: the lit one is
// what they play here (OS with a gold ring), the grey one plays that instead.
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
  /** The clash line is short and must read whole ("Saved: Hyjal 2"): the name gives way to it, down to a few letters (UX). */
  whole?: boolean;
  extra?: ReactNode;
};

/** The inside of a plate; the caller's button or row holds it. */
export function PlateBody({ person: p, spec, stale, onSpec, large = false, clash, whole = false, extra, ringed }: PlateProps & { ringed?: SpotSpec | null }) {
  const os = spec === "OFF" && !!p.offSpec;
  const role = os ? p.offRole! : p.role;
  const specName = (os ? p.offSpec : p.spec) ?? T.noSpec;
  // Short, so every plate has the same slots (the owner, UX): "Resto", with "Restoration Druid" on hover and for screen readers.
  const classWord = p.wowClass && T.classes[p.wowClass] ? T.classes[p.wowClass] : null;
  const short = T.specShort[specName] ?? specName;
  const fullSpec = classWord ? `${specName} ${classWord}` : specName;
  const rank = rankOf(p.type, p.lead);
  const mark = whole && !!clash && !(stale && p.state !== "IN");
  // A line in place of the spec ("Called out", "Saved: Hyjal 2") is read whole; the name gives way to it.
  const said = (stale && p.state !== "IN") || !!clash;
  return (
    <>
      <span className="plate-bar w-1 shrink-0 self-stretch" aria-hidden="true" />
      {large ? (
        <>
          <span className={`min-w-0 truncate font-semibold ${mark ? "min-w-[5ch] shrink" : "shrink-0"} max-w-[55%] text-base`} data-plate-name>{firstName(p)}</span>
          {/* On a red "Saved: …" row the rank mark gives way first on a narrow plate, so the name fits (UX). */}
          {p.name && (mark ? <span className="hidden shrink-0 @[300px]:inline-flex"><RankMark rank={rank} /></span> : <RankMark rank={rank} />)}
        </>
      ) : (
        // The name slot takes what's left: the name, then its rank mark, which wraps out of sight when both don't fit, so the name is never cut (UX).
        <span className="flex h-5 min-w-0 flex-1 flex-wrap items-center gap-x-[5px] overflow-hidden" data-plate-name-slot>
          <span className="max-w-full truncate leading-5 font-semibold" title={firstName(p)} data-plate-name>{firstName(p)}</span>
          {p.name && (
            <span className="inline-flex h-5 items-center" data-plate-rank>
              <RankMark rank={rank} />
            </span>
          )}
        </span>
      )}
      <span title={said ? undefined : fullSpec} data-plate-spec className={`plate-spec ${said ? "shrink-0 whitespace-nowrap" : large ? "min-w-0 flex-1 truncate" : "w-[47px] shrink-0 truncate"} ${large ? "text-sm" : "text-xs"} ${stale ? "text-red-300" : "text-zinc-400"}`}>
        {stale && p.state !== "IN" ? T.plateState[p.state] : clash ? clash : (
          <>
            {short}
            {large && classWord && <span className="hidden @[270px]:inline">{` ${classWord}`}</span>}
          </>
        )}
      </span>
      {extra}
      <span className={`relative z-[1] ml-auto inline-flex shrink-0 items-center ${large ? "gap-[3px]" : "gap-[2px]"}`}>
        <Badge role={p.role} on={!os} os={false} large={large} ring={ringed === "MAIN"} label={T.msBadge(p.spec ?? T.noSpec, T.roleWord[p.role], !os)} onPick={onSpec ? () => onSpec("MAIN") : undefined} />
        <span className={`text-[11px] ${large ? "" : "hidden"} ${p.offRole ? "text-zinc-600" : "invisible"}`} aria-hidden="true">
          /
        </span>
        {p.offRole ? (
          <Badge role={p.offRole} on={os} os large={large} ring={ringed === "OFF"} label={T.osBadge(p.offSpec ?? "", T.roleWord[p.offRole], os)} onPick={onSpec ? () => onSpec("OFF") : undefined} />
        ) : (
          <span className={`invisible ${large ? "size-11" : "size-6"}`} aria-hidden="true" />
        )}
      </span>
      <span className="sr-only">{T.plate(firstName(p), fullSpec, T.roleWord[role]) + (os ? `, ${T.plateOs}` : "")}</span>
    </>
  );
}

/** A plate's own classes: its role's tint (or its class's, with Class colors on), picked, stale, lifted, lit. */
export function plateClass({ person: p, spec, stale, picked, lifted, lit, large, badgeLit }: PlateProps & { badgeLit?: boolean }): string {
  const os = spec === "OFF" && !!p.offSpec;
  const role = os ? p.offRole! : p.role;
  return [
    "plate @container flex w-full items-center overflow-hidden rounded-[5px] border text-left text-zinc-100 select-none",
    // One plate everywhere on a computer (UX, 2027-01-02): 34 px tall, 5 px between parts, 14 px names.
    large ? "min-h-12 gap-1.5 pr-1.5 text-sm" : "min-h-[34px] gap-[5px] pr-[5px] text-sm",
    `t-${role}`,
    p.wowClass ? `cc-${p.wowClass}` : "",
    p.type === "FREE_LANCER" ? "free" : "",
    stale ? "stale" : "",
    picked ? "picked" : "",
    lifted ? "lifted" : "",
    lit ? "lit" : "",
    badgeLit && !lit ? "badge-lit-row" : "",
  ].join(" ");
}
