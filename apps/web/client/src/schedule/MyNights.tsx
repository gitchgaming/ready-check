import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { secondaryClass } from "../App.js";
import { PAGES } from "../pages.js";
import { text } from "../text.js";
import type { Saving } from "../me/api.js";
import { dayOf, mineCall, type PageNight } from "./api.js";
import { Range, Tag, raidsSummary } from "./parts.js";

// Someone's own coming nights as rows, each with their state: In or Called
// out on a Mandatory night, Signed up or not on an Optional one (a Freelancer
// signs up for either, and waits on the bench of a Mandatory one). My character's
// "Your nights" adds one button to change it; Home's "Your next nights" only
// shows the state (calling out is on the Next night card).

const N = text.night;
const S = text.schedule;
const M = text.me;

export type Toggled = { words: string; undo: Saving };

/** Flips their state on a night; answers the toast's words and how to put it back, or null when it was refused. */
export async function toggleMine(night: PageNight, zone: string) {
  // An Optional night, or a Freelancer's any night, is signed up for; the team's own call out of a Mandatory one.
  const off = night.kind === "OFF_NIGHT";
  const signsUp = off || night.mine?.freelancer === true;
  const before = signsUp ? { signedUp: night.mine?.signedUp ?? false } : { out: night.mine?.out ?? false };
  const after = signsUp ? { signedUp: !before.signedUp } : { out: !before.out };
  const sent = await mineCall(night.id, after);
  if (sent.status !== "ok") return null;
  const day = dayOf(night.startsAt, zone, "short");
  const words = signsUp ? (after.signedUp ? (off ? N.toast.up : N.toast.bench)(day) : N.toast.notUp(day)) : after.out ? N.toast.out(day) : N.toast.in(day);
  const done: Toggled = { words, undo: async () => void (await mineCall(night.id, before)) };
  return done;
}

/** Their state on a night in words, with its colour: In, Called out, Signed up, On the bench or Not signed up. */
export function nightStateOf(night: PageNight): { state: string; tone: string } {
  const off = night.kind === "OFF_NIGHT";
  const mine = night.mine ?? { out: false, signedUp: false, freelancer: false, broughtIn: false };
  const signsUp = off || mine.freelancer;
  const upWords = off ? M.states.up : mine.broughtIn ? M.states.in : M.states.bench;
  const state = signsUp ? (mine.signedUp ? upWords : M.states.notUp) : mine.out ? M.states.out : M.states.in;
  const tone = signsUp ? (mine.signedUp ? (off ? "text-indigo-300" : mine.broughtIn ? "text-green-300" : "text-sky-300") : "text-muted") : mine.out ? "text-amber-300" : "text-green-300";
  return { state, tone };
}

export function MyNightRow({ night, zone, onToggle, control }: { night: PageNight; zone: string; onToggle?: (night: PageNight) => void; /** An officer's button for someone else, under the state. */ control?: ReactNode }) {
  const off = night.kind === "OFF_NIGHT";
  const mine = night.mine ?? { out: false, signedUp: false, freelancer: false, broughtIn: false };
  const signsUp = off || mine.freelancer;
  const { state, tone } = nightStateOf(night);
  const action = signsUp ? (mine.signedUp ? N.mine.cancelSignUp : N.mine.signUp) : mine.out ? N.mine.imIn : N.mine.callOut;
  const canChange = !night.cancelled && !night.started && night.raids.some((r) => !r.cancelled);
  return (
    <li className="flex items-center gap-3 border-t border-line py-2.5 first:border-t-0">
      <div className="flex min-w-0 grow flex-col">
        <Link to={PAGES.night} search={{ id: night.id }} className="font-medium text-zinc-100 underline-offset-4 hover:underline">
          {/* Beside a button the time often goes on its own line, so there's no dot to leave hanging. */}
          <span className="flex flex-wrap gap-x-2">
            <span>{dayOf(night.startsAt, zone, "short")}</span>
            <span>
              <Range startsAt={night.startsAt} endsAt={night.endsAt} zone={zone} />
            </span>
          </span>
        </Link>
        {/* With a button (My character) the state is the second line, as the spec draws it; else the raids are, and the state sits at the right. */}
        <span className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
          {night.cancelled && <Tag tone="warn">{S.cancelledTag}</Tag>}
          {onToggle ? (
            <span className={`font-medium ${tone}`}>{state}</span>
          ) : (
            <span>{[night.raids.length ? raidsSummary(night.raids) || M.noRaids : M.noRaids, off ? M.offNightOptIn : ""].filter(Boolean).join(" · ")}</span>
          )}
        </span>
      </div>
      {!onToggle && !(control && canChange) && <span className={`shrink-0 text-[13px] font-semibold ${tone}`}>{state}</span>}
      {canChange && control && (
        <span className="flex shrink-0 flex-col items-end gap-1">
          {signsUp && <span className={`text-[13px] font-semibold ${tone}`}>{state}</span>}
          {control}
        </span>
      )}
      {canChange && onToggle && (
        <button type="button" className={`${secondaryClass} min-h-11 shrink-0 px-3 text-sm`} onClick={() => onToggle(night)}>
          {action}
        </button>
      )}
    </li>
  );
}
