import { useId, useState } from "react";
import { buttonClass, ghostClass } from "../App.js";
import { Dialog } from "../components/Dialog.js";
import { classBg } from "../components/classColors.js";
import { RankMark, rankOf } from "../components/RankBadge.js";
import { text } from "../text.js";
import { markCall, refusedCode, type Mark, type NightData, type NightPerson, type Refresh } from "./api.js";
import { specClass } from "./NightWho.js";

// Attendance (officers only, once a night has started): everyone who was in (not called out),
// each with Was there (the default), No-show or Excused. Each tap saves at
// once as one audited mark, with a line naming it and Undo. Raiders never
// see these marks.

const N = text.night;
const A = text.night.after;
const MARKS: Mark[] = ["THERE", "NO_SHOW", "EXCUSED"];
const ON: Record<Mark, string> = { THERE: "has-checked:bg-green-700", NO_SHOW: "has-checked:bg-red-700", EXCUSED: "has-checked:bg-zinc-600" };

type Line = { words: string; tone: "done" | "problem"; undo?: { person: NightPerson; mark: Mark } };

export function TakeAttendanceDialog({ data, onClose, onChanged }: { data: NightData; onClose: () => void; onChanged: Refresh }) {
  const wereIn = data.people.filter((p) => !p.out);
  const [marks, setMarks] = useState<Record<string, Mark>>(() => ({ ...data.marks }));
  const [line, setLine] = useState<Line>();
  const markOf = (p: NightPerson): Mark => marks[p.teamMemberId] ?? "THERE";
  const count = (m: Mark) => wereIn.filter((p) => markOf(p) === m).length;

  const send = async (person: NightPerson, mark: Mark, undoing: boolean) => {
    const before = markOf(person);
    const result = await markCall(data.night.id, person.teamMemberId, mark);
    const code = refusedCode(result);
    if (code) {
      setLine({ words: A.refusal(code), tone: "problem" });
      return;
    }
    setMarks((m) => ({ ...m, [person.teamMemberId]: mark }));
    const name = person.name ?? N.noMain;
    setLine(undoing ? { words: A.undone(name, A.states[mark]), tone: "done" } : { words: mark === "EXCUSED" ? `${A.saved(name, A.states[mark])} ${A.excused}` : A.saved(name, A.states[mark]), tone: "done", undo: { person, mark: before } });
    await onChanged();
  };

  return (
    <Dialog title={A.title} eyebrow={N.eyebrow(data.teamName)} onClose={onClose}>
      <p className="-mt-2 text-sm text-muted">{A.intro}</p>
      <ul className="flex flex-wrap gap-2" aria-label={A.title}>
        {A.summary(count("THERE"), count("NO_SHOW"), count("EXCUSED")).map((words, i) => (
          <li key={words} className={`rounded-full border px-3 py-1 text-sm ${i === 1 && count("NO_SHOW") !== 0 ? "border-red-500 text-red-200" : "border-line-strong text-zinc-300"}`}>
            {words}
          </li>
        ))}
      </ul>
      {wereIn.length === 0 && <p className="text-muted">{A.nobody}</p>}
      {wereIn.length !== 0 && (
        <ul className="flex flex-col gap-2">
          {wereIn.map((p) => (
            <MarkRow key={p.teamMemberId} person={p} mark={markOf(p)} onPick={(m) => void send(p, m, false)} />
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

function MarkRow({ person, mark, onPick }: { person: NightPerson; mark: Mark; onPick: (mark: Mark) => void }) {
  const name = useId();
  const who = person.name ?? N.noMain;
  return (
    <li className={`flex flex-wrap items-center gap-3 rounded-lg border p-2 ${mark === "NO_SHOW" ? "border-red-500 bg-red-950/40" : "border-line bg-zinc-900"}`}>
      <span aria-hidden="true" className={`h-10 w-1.5 shrink-0 rounded-full ${classBg(person.wowClass)}`} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-1.5 font-medium">
          <span className="min-w-0 break-words">{who}</span>
          <RankMark rank={rankOf(person.type, person.lead)} />
        </span>
        <span className="text-sm text-muted">{specClass(person)}</span>
      </div>
      <fieldset className="flex max-sm:w-full overflow-hidden rounded-lg border border-line-strong">
        <legend className="sr-only">{A.markLabel(who)}</legend>
        {MARKS.map((m) => (
          <label key={m} className={`relative flex min-h-11 cursor-pointer items-center justify-center px-2.5 max-sm:grow text-sm font-medium has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-indigo-300 ${ON[m]}`}>
            <input type="radio" name={name} className="absolute inset-0 m-0 size-full cursor-pointer appearance-none opacity-0" checked={mark === m} onChange={() => onPick(m)} />
            {A.states[m]}
          </label>
        ))}
      </fieldset>
    </li>
  );
}
