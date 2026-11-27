import { cn } from "@/lib/utils";
import type { BoardMode } from "./use-board-mode";

interface Props {
  mode: BoardMode;
  setMode(m: BoardMode): void;
  /** Without WebGL there is nothing to switch to; the control renders nothing. */
  webgl: boolean;
}

const OPTIONS: BoardMode[] = ["2d", "3d"];

/** Segmented "2D | 3D" control. Pass `useBoardMode()` straight in. */
export function BoardSwitch({ mode, setMode, webgl }: Props) {
  if (!webgl) return null;
  return (
    <div
      role="group"
      aria-label="Kiểu bàn cờ"
      className="inline-flex h-8 overflow-hidden rounded-md border border-border text-xs font-semibold"
    >
      {OPTIONS.map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          onClick={() => setMode(m)}
          className={cn(
            "px-3 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
            mode === m ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-white/5",
          )}
        >
          {m.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
