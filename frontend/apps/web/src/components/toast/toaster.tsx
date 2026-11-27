import { CircleCheck, CircleX, Info, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { toast, toastStore, type ToastItem, type ToastKind } from "./store";
import "./toast.css";

const ICONS = { success: CircleCheck, error: CircleX, info: Info, warning: TriangleAlert } as const;

function pointerTypeOf(e: React.PointerEvent): string {
  return (e.nativeEvent as PointerEvent).pointerType ?? e.pointerType;
}

function ToastView({ item }: { item: ToastItem }) {
  const { id, text, kind, duration, version } = item;
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  const root = useRef<HTMLDivElement>(null);
  const remaining = useRef(duration);
  const seenVersion = useRef(version);
  const Icon = ICONS[kind];
  const isError = kind === "error";

  useEffect(() => {
    // A replace-by-id keeps this component (and its hover/focus state) but restarts the clock.
    if (seenVersion.current !== version) {
      seenVersion.current = version;
      remaining.current = duration;
    }
    if (paused) return;
    const startedAt = Date.now();
    const timer = setTimeout(() => toast.dismiss(id), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt));
    };
  }, [paused, id, version, duration]);

  /** Dismisses; if focus was inside, hands it to the nearest remaining toast's close button. */
  const close = () => {
    const el = root.current;
    if (el?.contains(document.activeElement)) {
      const neighbour = el.nextElementSibling ?? el.previousElementSibling;
      neighbour?.querySelector<HTMLElement>("button")?.focus();
    }
    toast.dismiss(id);
  };

  return (
    <div
      ref={root}
      // The persistent <section> is the polite live region (inserting a region that already holds
      // text is often not announced). Only errors get their own role="alert" to interrupt.
      role={isError ? "alert" : undefined}
      aria-live={isError ? "assertive" : undefined}
      data-kind={kind}
      data-paused={paused ? "true" : "false"}
      className="mk-toast pointer-events-auto relative flex items-center gap-3 overflow-hidden rounded-[10px] px-3 text-sm text-foreground"
      style={{ width: "min(360px, calc(100vw - 32px))", height: "4.5rem" }}
      // Touch is ignored: a tap fires enter without a matching leave, which would pause forever.
      onPointerEnter={(e) => {
        if (pointerTypeOf(e) !== "touch") setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        // Window-level Escape handlers (fullscreen room, lobby) bail on defaultPrevented.
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      <Icon aria-hidden="true" className="mk-toast-icon size-5 shrink-0" />
      <p title={text} className="line-clamp-2 min-w-0 flex-1 break-words">
        {text}
      </p>
      <button
        type="button"
        aria-label="Đóng thông báo"
        onClick={close}
        className={cn(
          "shrink-0 rounded p-1 text-muted-foreground transition-colors hover:text-foreground",
          "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
        )}
      >
        <X aria-hidden="true" className="size-4" />
      </button>
      <div
        key={version}
        aria-hidden="true"
        data-testid="toast-progress"
        className="mk-toast-progress absolute inset-x-0 bottom-0 h-[3px]"
        style={{ animationDuration: `${duration}ms` }}
      />
    </div>
  );
}

export function Toaster() {
  const items = useSyncExternalStore(toastStore.subscribe, toastStore.getSnapshot);
  return (
    <section
      aria-label="Thông báo"
      aria-live="polite"
      aria-relevant="additions text"
      className="mk-toaster pointer-events-none flex flex-col gap-2"
    >
      {items.map((item) => (
        <ToastView key={item.id} item={item} />
      ))}
    </section>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <Toaster />
    </>
  );
}

export function useToast(): typeof toast {
  return toast;
}

export type { ToastKind };
