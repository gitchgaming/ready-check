import { useId, useState } from "react";
import { buttonClass, ghostClass } from "../App.js";
import { Dialog } from "../components/Dialog.js";
import { classBg } from "../components/classColors.js";
import { RankedName, rankOf } from "../components/RankBadge.js";
import { text } from "../text.js";
import { markCall, refusedCode, rowKey, type Mark, type NightData, type NightPerson, type Refresh } from "./api.js";
import { specClass } from "./NightWho.js";

// Attendance (officers only, once a night has started): everyone who was in
// (not called out, and not left on the bench), each with Was there (the
// default), No-show or Excused. A sign-up (an Optional night, or a Freelancer)
// is Was there or No-show; a No-show counts for attendance only when they were
// in the lineup (core's countedNoShows.ts). Each tap saves at
// once as one audited mark, with a line naming it and Undo. Raiders never
// see these marks.

const N = text.night;
const A = text.night.after;
const MARKS: Mark[] = ["THERE", "NO_SHOW", "EXCUSED"];
/** What a sign-up can be marked: nobody was expecting them, so there's nothing to excuse. */
const SIGN_UP_MARKS: Mark[] = ["THERE", "NO_SHOW"];
const ON: Record<Mark, string> = { THERE: "has-checked:bg-green-700", NO_SHOW: "has-checked:bg-red-700", EXCUSED: "has-checked:bg-zinc-600" };

type Line = { words: string; tone: "done" | "problem"; undo?: { person: NightPerson; mark: Mark } };

export function TakeAttendanceDialog({ data, onClose, onChanged }: { data: NightData; onClose: () => void; onChanged: Refresh }) {
  const off = data.night.kind === "OFF_NIGHT";
  const wereIn = data.people.filter((p) => (off ? p.signedUp : p.memberId ? p.broughtIn : !p.out));
  const [marks, setMarks] = useState<Record<string, Mark>>(() => ({ ...data.marks }));
  const [line, setLine] = useState<Line>();
  const markOf = (p: NightPerson): Mark => marks[rowKey(p)] ?? "THERE";
  const count = (m: Mark) => wereIn.filter((p) => markOf(p) === m).length;

  const send = async (person: NightPerson, mark: Mark, undoing: boolean) => {
    const before = markOf(person);
    const result = await markCall(data.night.id, person, mark);
    const code = refusedCode(result);
    if (code) {
      setLine({ words: A.refusal(code), tone: "problem" });
      return;
    }
    setMarks((m) => ({ ...m, [rowKey(person)]: mark }));
    const name = person.name ?? N.noMain;
    setLine(undoing ? { words: A.undone(name, A.states[mark]), tone: "done" } : { words: mark === "EXCUSED" ? `${A.saved(name, A.states[mark])} ${A.excused}` : A.saved(name, A.states[mark]), tone: "done", undo: { person, mark: before } });
    await onChanged();
  };

  return (
    <Dialog title={A.title} eyebrow={N.eyebrow(data.teamName)} onClose={onClose}>
      <p className="-mt-2 text-sm text-muted">{off ? A.introUp : A.intro}</p>
      <ul className="flex flex-wrap gap-2" aria-label={A.title}>
        {A.summary(count("THERE"), count("NO_SHOW"), off ? null : count("EXCUSED")).map((words, i) => (
          <li key={words} className={`rounded-full border px-3 py-1 text-sm ${i === 1 && count("NO_SHOW") !== 0 ? "border-red-500 text-red-200" : "border-line-strong text-zinc-300"}`}>
            {words}
          </li>
        ))}
      </ul>
      {wereIn.length === 0 && <p className="text-muted">{A.nobody}</p>}
      {wereIn.length !== 0 && (
        <ul className="flex flex-col gap-2">
          {wereIn.map((p) => (
            <MarkRow key={rowKey(p)} person={p} marks={off || p.memberId ? SIGN_UP_MARKS : MARKS} mark={markOf(p)} onPick={(m) => void send(p, m, false)} />
          ))}
        </ul>
      )}
      {/* Pinned, so what a tap saved shows wherever the list is scrolled, and never moves the rows. */}
      <div className="sticky bottom-0 -mx-5 -mb-5 flex items-center gap-3 border-t border-line bg-surface px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div aria-live="polite" className="min-w-0 grow">
          {line && (
            <p className={`flex flex-wrap items-center gap-x-2 text-sm ${line.tone === "problem" ? "text-amber-300" : "text-green-300"}`}>
              <span>{line.words}</span>
              {line.undo && (
                <button type="button" className={`${ghostClass} -ml-4 text-sm`} onClick={() => void send(line.undo!.person, line.undo!.mark, true)}>
                  {A.undo}
                </button>
              )}
            </p>
          )}
        </div>
        <button type="button" className={`${buttonClass} shrink-0`} onClick={onClose}>
          {A.done}
        </button>
      </div>
    </Dialog>
  );
}

function MarkRow({ person, marks, mark, onPick }: { person: NightPerson; marks: Mark[]; mark: Mark; onPick: (mark: Mark) => void }) {
  const name = useId();
  const who = person.name ?? N.noMain;
  return (
    <li className={`flex flex-wrap items-center gap-3 rounded-lg border p-2 ${mark === "NO_SHOW" ? "border-red-500 bg-red-950/40" : "border-line bg-zinc-900"}`}>
      <span aria-hidden="true" className={`h-10 w-1.5 shrink-0 rounded-full ${classBg(person.wowClass)}`} />
      {/* A set width from 640 px, so the marks start beside the name and line up (owner, 2027-01-01). */}
      <div className="flex min-w-0 flex-col max-sm:flex-1 sm:w-[240px]">
        <span className="min-w-0 font-medium">
          <RankedName rank={rankOf(person.type, person.lead)} className="">
            {who}
          </RankedName>
        </span>
        <span className="text-sm text-muted">{specClass(person)}</span>
      </div>
      <fieldset className="flex max-sm:w-full overflow-hidden rounded-lg border border-line-strong">
        <legend className="sr-only">{A.markLabel(who)}</legend>
        {marks.map((m) => (
          <label key={m} className={`relative flex min-h-11 cursor-pointer items-center justify-center px-2.5 max-sm:grow text-sm font-medium has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-indigo-300 ${ON[m]}`}>
            <input type="radio" name={name} className="absolute inset-0 m-0 size-full cursor-pointer appearance-none opacity-0" checked={mark === m} onChange={() => onPick(m)} />
            {A.states[m]}
          </label>
        ))}
      </fieldset>
    </li>
  );
}
