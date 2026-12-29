import { useEffect, useId, useRef, type ReactNode } from "react";

/**
 * A modal on the native dialog element (focus is trapped and Escape closes
 * it): centred from 640 px, a bottom sheet below. It opens when it mounts
 * and calls onClose however it closes.
 */
export function Dialog({ title, eyebrow, onClose, children }: { title: string; eyebrow?: string; onClose: () => void; children: ReactNode }) {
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
      className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[90dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-2xl border border-line bg-surface p-0 text-zinc-100 backdrop:bg-black/70 sm:inset-0 sm:m-auto sm:max-w-lg sm:rounded-2xl"
    >
      <div className="flex flex-col gap-4 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <div className="flex flex-col gap-1">
          {eyebrow && <p className="text-sm font-medium text-indigo-300">{eyebrow}</p>}
          <h2 id={titleId} className="text-xl font-semibold">
            {title}
          </h2>
        </div>
        {children}
      </div>
    </dialog>
  );
}
