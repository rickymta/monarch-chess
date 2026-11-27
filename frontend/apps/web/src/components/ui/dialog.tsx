import { cn } from "@/lib/utils";
import { useEffect, useRef, type ReactNode } from "react";

type Props = {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Extra classes for the box, e.g. a wider `max-w-*` (default is `max-w-md`). */
  className?: string;
};

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]",
]
  .map((sel) => `${sel}:not([tabindex="-1"])`)
  .join(", ");

/**
 * Open dialogs, oldest first: only the topmost one handles Tab, Escape and focus.
 * Order follows effect order, so this assumes sibling dialogs, not a Dialog nested in another.
 */
const stack: symbol[] = [];

/**
 * Minimal modal: backdrop click and Escape close it. Focus moves into the box on open
 * (to `[data-autofocus]` when present, else the first control), Tab / Shift+Tab cycle inside it,
 * and focus returns to the opener on close. With stacked dialogs only the top one reacts.
 */
export function Dialog({ open, title, onClose, children, className }: Props) {
  const box = useRef<HTMLDivElement>(null);
  // Callers pass inline handlers; keep the effect keyed on `open` so focus is set only once.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const token = Symbol("dialog");
    stack.push(token);
    const isTop = () => stack[stack.length - 1] === token;
    const opener = document.activeElement as HTMLElement | null;
    const focusables = () =>
      Array.from(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    (
      box.current?.querySelector<HTMLElement>("[data-autofocus]") ??
      focusables()[0] ??
      box.current
    )?.focus();
    let backwards = false;
    const onKey = (e: KeyboardEvent) => {
      if (!isTop()) return;
      if (e.key === "Escape") {
        // Handled here: outer Escape handlers (the room focus layout) must not act on it too.
        e.preventDefault();
        return onCloseRef.current();
      }
      if (e.key !== "Tab") return;
      backwards = e.shiftKey;
      const items = focusables();
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return e.preventDefault();
      const active = document.activeElement;
      if (!box.current?.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    // Safety net for the browser's own tab order (a radio group is one stop, not many).
    const onFocusIn = (e: FocusEvent) => {
      if (!isTop() || !box.current || box.current.contains(e.target as Node)) return;
      const items = focusables();
      ((backwards ? items[items.length - 1] : items[0]) ?? box.current).focus();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      stack.splice(stack.indexOf(token), 1);
      if (opener?.isConnected) opener.focus();
    };
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/60 p-4" onClick={onClose}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cn(
          "max-h-full w-full max-w-md overflow-y-auto rounded-lg border bg-card p-5 text-foreground outline-none",
          className,
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-3 font-heading text-lg text-primary">{title}</h2>
        {children}
      </div>
    </div>
  );
}
