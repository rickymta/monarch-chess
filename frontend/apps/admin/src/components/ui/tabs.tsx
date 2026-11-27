import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

type Tab = { value: string; label: string };
type Props = {
  tabs: readonly Tab[];
  value: string;
  onValueChange: (value: string) => void;
  "aria-label"?: string;
  children?: ReactNode;
};

/** Controlled tab strip; the caller renders the panel for `value` as children. */
export function Tabs({ tabs, value, onValueChange, children, ...rest }: Props) {
  return (
    <div>
      <div role="tablist" aria-label={rest["aria-label"]} className="mb-4 flex gap-1 border-b">
        {tabs.map((t) => (
          <button
            key={t.value}
            role="tab"
            type="button"
            aria-selected={t.value === value}
            onClick={() => onValueChange(t.value)}
            className={cn(
              "px-3 py-2 text-sm text-muted-foreground",
              t.value === value && "border-b-2 border-primary text-primary",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">{children}</div>
    </div>
  );
}
