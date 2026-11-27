import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type Tone = "info" | "error" | "success";
type ToastApi = { show(text: string, tone?: Tone): void };
type Item = { id: number; text: string; tone: Tone };

const ToastContext = createContext<ToastApi>({ show: () => {} });

/** `useToast().show("Đã lưu", "success")` shows a message for 4 seconds. */
export function useToast(): ToastApi {
  return useContext(ToastContext);
}

let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const show = useCallback((text: string, tone: Tone = "info") => {
    const id = nextId++;
    setItems((cur) => [...cur, { id, text, tone }]);
    setTimeout(() => setItems((cur) => cur.filter((i) => i.id !== id)), 4000);
  }, []);
  const api = useMemo(() => ({ show }), [show]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-x-4 bottom-6 z-50 flex flex-col items-center gap-2"
      >
        {items.map((i) => (
          <div
            key={i.id}
            className={cn(
              "pointer-events-auto rounded-md border bg-card px-4 py-2 text-sm text-foreground shadow-lg",
              i.tone === "error" && "border-destructive",
              i.tone === "success" && "border-primary",
            )}
          >
            {i.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
