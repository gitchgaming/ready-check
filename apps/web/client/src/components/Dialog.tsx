import { useEffect, useId, useRef, type ReactNode } from "react";
import { text } from "../text.js";

/** A dialog's button row, set off by a rule as the spec draws it: the way back on the left, the main action on the right. */
export const dialogFooter = "-mx-5 mt-1 flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 pt-4";

/**
 * A modal on the native dialog element (focus is trapped and Escape closes
 * it): centred from 640 px, a bottom sheet below. It opens when it mounts
 * and calls onClose however it closes.
 */
/** A footer that stays at the bottom of a long dialog while its list scrolls (with `pinned`). */
export const pinnedFooter = "sticky bottom-0 z-10 -mb-5 bg-surface pb-[max(1.25rem,env(safe-area-inset-bottom))]";

/**
 * `pinned` keeps the title, with what's given (a count, say), at the top while
 * a long list scrolls under it; pair it with `pinnedFooter` on the buttons.
 */
export function Dialog({ title, eyebrow, onClose, children, progress, pinned }: { title: string; eyebrow?: string; onClose: () => void; children: ReactNode; progress?: { step: number; of: number }; pinned?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[90dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-2xl border border-line bg-surface p-0 text-zinc-100 backdrop:bg-black/70 sm:inset-0 sm:m-auto sm:max-w-[600px] sm:rounded-2xl"
    >
      <div className="flex flex-col gap-4 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <div className={pinned !== undefined ? "sticky top-0 z-10 -mx-5 -mt-5 flex flex-col gap-2 border-b border-line bg-surface px-5 pt-5 pb-3" : "contents"}>
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 grow flex-col gap-1">
            {eyebrow && <p className="text-xs font-semibold tracking-[0.06em] text-indigo-300 uppercase">{eyebrow}</p>}
            <h2 id={titleId} className="text-xl font-bold">
              {title}
            </h2>
          </div>
          <button type="button" onClick={onClose} aria-label={text.close} className="-mt-1 -mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-zinc-800 hover:text-zinc-100">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        {pinned}
        </div>
        {progress && (
          <div className="flex gap-1.5" aria-hidden="true">
            {Array.from({ length: progress.of }, (_, i) => (
              <span key={i} className={`h-1 grow rounded-full ${i < progress.step ? "bg-indigo-500" : "bg-zinc-700"}`} />
            ))}
          </div>
        )}
        {children}
      </div>
    </dialog>
  );
}
