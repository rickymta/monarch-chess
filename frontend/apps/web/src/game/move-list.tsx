import type { Move } from "@monarch/api";
import { cn } from "@/lib/utils";

interface Props {
  moves: Move[];
  /** Plies shown on the board; the matching move is highlighted. */
  current: number;
  /** When set, moves are clickable and jump to that ply. */
  onSelect?(ply: number): void;
}

export function MoveList({ moves, current, onSelect }: Props) {
  const rows = Array.from({ length: Math.ceil(moves.length / 2) }, (_, i) => i);
  const cell = (ply: number) => {
    const m = moves[ply - 1];
    if (!m) return <span />;
    const cls = cn("rounded px-1.5 py-0.5 text-left text-sm", ply === current && "bg-primary/20");
    return onSelect ? (
      <button type="button" className={cn(cls, "hover:bg-white/5")} onClick={() => onSelect(ply)}>
        {m.san || m.uci}
      </button>
    ) : (
      <span className={cls}>{m.san || m.uci}</span>
    );
  };
  if (moves.length === 0) {
    return <p className="text-sm text-muted-foreground">Chưa có nước đi.</p>;
  }
  return (
    <div
      aria-label="Danh sách nước đi"
      className="room-move-list flex gap-3 overflow-x-auto lg:max-h-72 lg:flex-col lg:gap-0 lg:overflow-y-auto"
    >
      {rows.map((i) => (
        <div
          key={i}
          className="flex shrink-0 items-center gap-1 lg:grid lg:grid-cols-[2rem_1fr_1fr]"
        >
          <span className="text-xs text-muted-foreground">{i + 1}.</span>
          {cell(i * 2 + 1)}
          {cell(i * 2 + 2)}
        </div>
      ))}
    </div>
  );
}
