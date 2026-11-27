export type ToastKind = "success" | "error" | "info" | "warning";
export type ToastOptions = { id?: string; duration?: number };

export const TOAST_DURATION_MS = 3000;
export const TOAST_MAX_VISIBLE = 4;

export type ToastItem = {
  id: string;
  text: string;
  kind: ToastKind;
  duration: number;
  /** Bumped when an item is replaced in place, so the item component restarts its timer. */
  version: number;
};

let items: readonly ToastItem[] = [];
let seq = 0;
const listeners = new Set<() => void>();

function commit(next: readonly ToastItem[]) {
  items = next;
  for (const l of [...listeners]) l();
}

export const toastStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot: (): readonly ToastItem[] => items,
};

function push(kind: ToastKind, text: string, opts: ToastOptions = {}): string {
  const duration = opts.duration ?? TOAST_DURATION_MS;
  const existing = opts.id === undefined ? undefined : items.find((i) => i.id === opts.id);
  if (existing) {
    commit(
      items.map((i) =>
        i === existing ? { ...i, text, kind, duration, version: i.version + 1 } : i,
      ),
    );
    return existing.id;
  }
  const id = opts.id ?? `__mk-toast-${++seq}`;
  commit([...items, { id, text, kind, duration, version: 0 }].slice(-TOAST_MAX_VISIBLE));
  return id;
}

export const toast = {
  success: (text: string, opts?: ToastOptions) => push("success", text, opts),
  error: (text: string, opts?: ToastOptions) => push("error", text, opts),
  info: (text: string, opts?: ToastOptions) => push("info", text, opts),
  warning: (text: string, opts?: ToastOptions) => push("warning", text, opts),
  /** Deprecated alias kept for callers still using show(text, tone). */
  show: (text: string, tone: ToastKind = "info") => push(tone, text),
  dismiss(id?: string) {
    if (id === undefined) {
      if (items.length > 0) commit([]);
    } else if (items.some((i) => i.id === id)) {
      commit(items.filter((i) => i.id !== id));
    }
  },
};

/** Test helper: drop every toast. */
export function __resetToasts() {
  toast.dismiss();
}
