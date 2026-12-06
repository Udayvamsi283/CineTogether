import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidthClass?: string;
}

/**
 * Accessible native modal <dialog> using showModal() and top-layer backdrop,
 * following Modern Web Guidance (no redundant role="dialog" or manual focus trap).
 */
export const ModalDialog: React.FC<ModalDialogProps> = ({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidthClass = 'w-[min(92vw,42rem)]',
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const pointerDownOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const isOutsideRect = (e: React.PointerEvent<HTMLDialogElement>, el: HTMLDialogElement) => {
    const r = el.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={() => {
        if (dialogRef.current) {
          dialogRef.current.returnValue = '';
        }
        onClose();
      }}
      onPointerDown={(e) => {
        if (dialogRef.current) {
          pointerDownOutsideRef.current = isOutsideRect(e, dialogRef.current);
        }
      }}
      onPointerUp={(e) => {
        if (
          pointerDownOutsideRef.current &&
          dialogRef.current &&
          isOutsideRect(e, dialogRef.current)
        ) {
          onClose();
        }
        pointerDownOutsideRef.current = false;
      }}
      className="rounded-2xl shadow-2xl"
    >
      <div
        className={`${maxWidthClass} flex max-h-[88vh] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#12121a] text-zinc-100 shadow-2xl`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-4">
          <div>
            <h1 id={titleId} className="text-lg font-semibold text-zinc-100">
              {title}
            </h1>
            {subtitle && <p className="mt-0.5 text-xs text-zinc-400">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="ct-scroller overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </dialog>
  );
};
