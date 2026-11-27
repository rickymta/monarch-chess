import { Chess, type Color, type PieceSymbol } from "chess.js";
import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const GLYPH: Record<Color, Record<PieceSymbol, string>> = {
  w: { k: "♔", q: "♕", r: "♖", b: "♗", n: "♘", p: "♙" },
  b: { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" },
};
const PIECE_NAME: Record<PieceSymbol, string> = {
  k: "vua",
  q: "hậu",
  r: "xe",
  b: "tượng",
  n: "mã",
  p: "tốt",
};
const COLOR_NAME: Record<Color, string> = { w: "trắng", b: "đen" };
const FILES = "abcdefgh";

type Board = ReturnType<Chess["board"]>;

/** Positions after 0..n plies; stops at the first move chess.js rejects. */
function buildPositions(moves: string[]): { boards: Board[]; failedPly?: number } {
  const chess = new Chess();
  const boards: Board[] = [chess.board()];
  for (let i = 0; i < moves.length; i++) {
    try {
      chess.move(moves[i] ?? "");
    } catch {
      return { boards, failedPly: i + 1 };
    }
    boards.push(chess.board());
  }
  return { boards };
}

/** 2D replay board built from a SAN move list, with button and keyboard stepping. */
export function ReplayBoard({
  moves,
  followLatest = false,
}: {
  moves: string[];
  followLatest?: boolean;
}) {
  const { boards, failedPly } = useMemo(() => buildPositions(moves), [moves]);
  const last = boards.length - 1;
  // Replay starts at the initial position unless `followLatest`; null (also reached by stepping
  // to the end) follows the latest position, so a live game keeps showing its newest move.
  const [cursor, setCursor] = useState<number | null>(followLatest ? null : 0);
  const index = Math.min(cursor ?? last, last);
  const go = (to: number) => {
    const clamped = Math.max(0, Math.min(last, to));
    setCursor(clamped >= last ? null : clamped);
  };

  // Listen on the document so keys work without focusing the board, except while typing or in a dialog.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (el?.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])"))
        return;
      if (document.querySelector("[role=dialog]")) return;
      const target: Record<string, number> = {
        ArrowLeft: index - 1,
        ArrowRight: index + 1,
        Home: 0,
        End: last,
      };
      const to = target[e.key];
      if (to === undefined) return;
      e.preventDefault();
      go(to);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  const board = boards[index] ?? [];
  return (
    <div role="group" aria-label="Bàn cờ xem lại" className="flex flex-wrap gap-6">
      <div>
        <div className="grid w-80 grid-cols-8 border" data-testid="replay-grid">
          {board.flatMap((rank, r) =>
            rank.map((cell, f) => {
              const square = `${FILES[f]}${8 - r}`;
              const dark = (r + f) % 2 === 1;
              return (
                <div
                  key={square}
                  role="img"
                  aria-label={`${square}: ${
                    cell ? `${PIECE_NAME[cell.type]} ${COLOR_NAME[cell.color]}` : "ô trống"
                  }`}
                  className={cn(
                    "flex aspect-square items-center justify-center text-3xl leading-none",
                    dark ? "bg-primary/30" : "bg-white/10",
                  )}
                >
                  {cell ? `${GLYPH[cell.color][cell.type]}\uFE0E` : ""}
                </div>
              );
            }),
          )}
        </div>
        <div className="mt-3 flex items-center justify-center gap-2">
          <Button
            variant="outline"
            size="sm"
            aria-label="Về đầu"
            disabled={index === 0}
            onClick={() => go(0)}
          >
            <ChevronFirst className="size-4" />
          </Button>
          <Button
            variant="outline"
            size="sm"
            aria-label="Lùi một nước"
            disabled={index === 0}
            onClick={() => go(index - 1)}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <span className="min-w-16 text-center text-sm">
            {index} / {last}
          </span>
          <Button
            variant="outline"
            size="sm"
            aria-label="Tới một nước"
            disabled={index === last}
            onClick={() => go(index + 1)}
          >
            <ChevronRight className="size-4" />
          </Button>
          <Button
            variant="outline"
            size="sm"
            aria-label="Đến cuối"
            disabled={index === last}
            onClick={() => go(last)}
          >
            <ChevronLast className="size-4" />
          </Button>
        </div>
        {failedPly !== undefined && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            Không dựng lại được nước đi {failedPly}
          </p>
        )}
      </div>
      <ol className="max-h-80 w-48 list-none overflow-y-auto text-sm">
        {moves.map((san, i) => {
          const ply = i + 1;
          return (
            <li key={ply}>
              <button
                type="button"
                aria-current={ply === index ? "step" : undefined}
                className={cn(
                  "w-full rounded px-2 py-0.5 text-left hover:bg-white/5",
                  ply === index && "bg-primary/20 text-primary",
                )}
                onClick={() => go(ply)}
              >
                {ply}. {san}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
