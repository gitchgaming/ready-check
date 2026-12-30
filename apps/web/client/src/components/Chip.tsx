import type { ReactNode, Ref } from "react";

/** A box in option B's rows: a native radio or checkbox, drawn as a 44 px chip; blue with a check mark when selected. */
const chipClass =
  "relative flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-line-strong bg-zinc-900 px-3 text-zinc-200 has-checked:border-indigo-400 has-checked:bg-indigo-950 has-checked:text-indigo-50 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-indigo-300";

export function Chip({ type, name, checked, onChange, label, describedBy, inputRef, dim = false }: {
  type: "radio" | "checkbox";
  name: string;
  checked: boolean;
  onChange: () => void;
  label: ReactNode;
  describedBy?: string | undefined;
  inputRef?: Ref<HTMLInputElement> | undefined;
  /** A Freelancer's last selected team, which stays selected: dimmed slightly, as on Discord. */
  dim?: boolean;
}) {
  return (
    <label className={dim ? `${chipClass} opacity-75` : chipClass}>
      <input ref={inputRef} className="absolute inset-0 m-0 size-full cursor-pointer appearance-none rounded-full opacity-0" type={type} name={name} checked={checked} onChange={onChange} aria-describedby={describedBy} />
      {checked && <span aria-hidden="true">✓</span>}
      {label}
    </label>
  );
}

