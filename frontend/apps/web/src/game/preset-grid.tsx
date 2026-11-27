import { PRESETS, type TimePreset } from "@/game/presets";
import { cn } from "@/lib/utils";

const GROUPS = ["Bullet", "Blitz", "Rapid"] as const;

export function chip(on: boolean) {
  return cn(
    "h-9 rounded-md border px-3 text-sm font-semibold",
    on ? "border-primary bg-primary/15 text-primary" : "hover:border-primary/60",
  );
}

/** The nine preset time controls, grouped Bullet / Blitz / Rapid. `value` is a preset label. */
export function PresetGrid({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (preset: TimePreset) => void;
  disabled?: boolean;
}) {
  return (
    <>
      {GROUPS.map((g) => (
        <div key={g}>
          <div className="mb-1 text-xs text-muted-foreground">{g}</div>
          <div className="flex flex-wrap gap-2">
            {PRESETS.filter((p) => p.group === g).map((p) => (
              <button
                key={p.label}
                type="button"
                disabled={disabled}
                aria-pressed={value === p.label}
                className={cn(chip(value === p.label), "disabled:opacity-50")}
                onClick={() => onChange(p)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}
