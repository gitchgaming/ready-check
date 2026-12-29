import { createContext, useContext, useEffect, useId, useRef, type ReactNode } from "react";
import { dangerClass, secondaryClass } from "../App.js";
import type { ApiResult, SetupData } from "../session.js";
import { text } from "../text.js";
import type { Run } from "./api.js";

// The setup page's small shared pieces: a step's box, loading and problem
// notes, a labelled select, and the page's own confirm.

const T = text.setup;

export type Server = SetupData["servers"][number];


/** In the wizard a step's parts sit under the wizard's own heading: no box, and no number in their titles. */
export const InWizard = createContext(false);

export function Step({ title, children }: { title: string; children: ReactNode }) {
  const bare = useContext(InWizard);
  if (bare)
    return (
      <section className="flex flex-col gap-3">
        <h3 className="text-base font-semibold text-zinc-200">{title.replace(/^\d+\.\s*/, "")}</h3>
        {children}
      </section>
    );
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
      <h3 className="text-lg font-semibold">{title}</h3>
      {children}
    </section>
  );
}

export function Loading() {
  return (
    <p className="text-sm text-muted" role="status">
      {text.loading}
    </p>
  );
}

export function ApiProblem({ result }: { result: Exclude<ApiResult<unknown>, { status: "ok" }> }) {
  const message =
    result.status === "busy" ? text.busy(result.retryAfter) : result.status === "closed" ? T.notAllowed : text.unreachable;
  return (
    <p className="text-zinc-300" role="alert">
      {message}
    </p>
  );
}

export function Select({
  label,
  value,
  options,
  onChange,
  placeholder,
}: {
  label: string;
  placeholder: string;
  value: string;
  options: { id: string; label: string }[];
  onChange: (id: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium text-zinc-300">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-11 rounded-md border border-line-strong bg-zinc-900 px-3 text-base text-zinc-100"
      >
        {value === "" && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}


/** The page's own confirm, never a browser dialog, with Cancel focused. */
export function ConfirmBox({
  lines,
  action,
  onCancel,
  onConfirm,
}: {
  lines: string[];
  action: string;
  onCancel: () => void;
  onConfirm: Run;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const warning = useId();
  useEffect(() => cancel.current?.focus(), []);
  return (
    <div role="alertdialog" aria-labelledby={warning} className="flex flex-col gap-3 rounded-md border border-red-500 p-3">
      <div id={warning} className="flex flex-col gap-2">
        {lines.map((line, i) => (
          <p key={i} className={i === 0 ? "font-medium" : "text-zinc-300"}>
            {line}
          </p>
        ))}
      </div>
      <div className="flex flex-wrap gap-3">
        <button ref={cancel} type="button" className={secondaryClass} onClick={onCancel}>
          {T.cancel}
        </button>
        <button type="button" className={dangerClass} onClick={() => void onConfirm()}>
          {action}
        </button>
      </div>
    </div>
  );
}
