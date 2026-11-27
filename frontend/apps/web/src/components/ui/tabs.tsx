import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type Option<T extends string> = { value: T; label: string };

/** Accessible single-select tabs (WAI-ARIA tabs pattern, automatic activation). */
export function Tabs<T extends string>({
  label,
  value,
  options,
  onChange,
  children,
}: {
  label: string;
  value: T;
  options: Option<T>[];
  onChange: (value: T) => void;
  children?: ReactNode;
}) {
  const id = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const select = (i: number) => {
    const next = options[(i + options.length) % options.length];
    if (!next) return;
    onChange(next.value);
    refs.current[(i + options.length) % options.length]?.focus();
  };
  const onKeyDown = (e: KeyboardEvent, index: number) => {
    const target =
      e.key === "ArrowRight"
        ? index + 1
        : e.key === "ArrowLeft"
          ? index - 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? options.length - 1
              : undefined;
    if (target === undefined) return;
    e.preventDefault();
    select(target);
  };
  const tabId = (v: string) => `${id}-tab-${v}`;
  const panelId = `${id}-panel`;
  return (
    <div>
      <div role="tablist" aria-label={label} className="flex flex-wrap gap-2">
        {options.map((o, i) => {
          const selected = o.value === value;
          return (
            <button
              key={o.value}
              ref={(el) => {
                refs.current[i] = el;
              }}
              id={tabId(o.value)}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={panelId}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(o.value)}
              onKeyDown={(e) => onKeyDown(e, i)}
              className={cn(
                "h-9 rounded-md border px-3 text-sm font-semibold",
                selected
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border hover:bg-white/5",
              )}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      <div id={panelId} role="tabpanel" aria-labelledby={tabId(value)} className="mt-3">
        {children}
      </div>
    </div>
  );
}
