import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";

type Props = {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** "lg" for side-by-side content such as diffs. */
  size?: "md" | "lg";
};

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Minimal modal: backdrop click and Escape close it, Tab stays inside, focus starts on the
 * first control and returns to the previously focused element on close.
 */
export function Dialog({ open, title, onClose, children, size = "md" }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  // A click closes only when it also began on the backdrop, so drag-selecting text out of a field is safe.
  const downOnBackdrop = useRef(false);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    return () => previous?.focus();
  }, [open]);
  if (!open) return null;

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== "Tab") return;
    const items = [...(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 grid place-items-center bg-black/60 p-4"
      onMouseDown={(e) => {
        downOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && downOnBackdrop.current) onClose();
        downOnBackdrop.current = false;
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`w-full ${size === "lg" ? "max-w-4xl" : "max-w-md"} rounded-lg border bg-card p-5 text-foreground`}
        onKeyDown={onKeyDown}
      >
        <h2 className="mb-3 font-heading text-lg text-primary">{title}</h2>
        {children}
      </div>
    </div>
  );
}
