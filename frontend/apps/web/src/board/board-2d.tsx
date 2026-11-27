import type { Square } from "chess.js";
import { useRef, useState, type KeyboardEvent } from "react";
import { pieceImageUrl, useCatalogManifest } from "@/catalog/assets";
import { BOARD_BOX } from "./board-size";
import { pieceLabel } from "./piece-names";
import type { BoardViewProps } from "./types";

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];
const GLYPHS: Record<string, string> = {
  p: "♟",
  n: "♞",
  b: "♝",
  r: "♜",
  q: "♛",
  k: "♚",
};

function displayOrder(orientation: BoardViewProps["orientation"]): Square[] {
  const files = orientation === "white" ? FILES : [...FILES].reverse();
  const ranks = orientation === "white" ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
  return ranks.flatMap((r) => files.map((f) => `${f}${r}` as Square));
}

const ARROWS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -8, ArrowDown: 8 };

export function Board2D(props: BoardViewProps) {
  const { pieces, orientation, selected, legalTargets, lastMove, checkSquare, theme } = props;
  const { data: manifest } = useCatalogManifest();
  const order = displayOrder(orientation);
  const rows = Array.from({ length: 8 }, (_, r) => order.slice(r * 8, r * 8 + 8));
  const refs = useRef(new Map<Square, HTMLButtonElement>());
  const [focusSq, setFocusSq] = useState<Square | undefined>();
  const tabSq = focusSq && order.includes(focusSq) ? focusSq : (selected ?? order[0]);

  function onKeyDown(e: KeyboardEvent, sq: Square) {
    const step = ARROWS[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const i = order.indexOf(sq);
    const col = i % 8;
    if ((step === -1 && col === 0) || (step === 1 && col === 7)) return;
    const next = order[i + step];
    if (!next) return;
    setFocusSq(next);
    refs.current.get(next)?.focus();
  }

  return (
    <div
      className={`${BOARD_BOX} rounded-md p-[2%]`}
      style={{ backgroundColor: theme.frame, boxShadow: `inset 0 0 0 2px ${theme.trim}` }}
    >
      <div
        role="grid"
        aria-label="Bàn cờ"
        aria-disabled={!props.interactive}
        className="grid h-full w-full grid-cols-8 grid-rows-8"
      >
        {rows.map((row, r) => (
          <div key={r} role="row" className="contents">
            {row.map((sq, c) => {
              const i = r * 8 + c;
              const fileIdx = FILES.indexOf(sq.charAt(0));
              const rank = Number(sq[1]);
              const dark = (fileIdx + rank - 1) % 2 === 0;
              const bg = dark ? theme.dark : theme.light;
              const ink = dark ? theme.light : theme.dark;
              const code = pieces.get(sq);
              const set = code?.[0] === "w" ? props.whiteSet2d : props.blackSet2d;
              const url = code && manifest ? pieceImageUrl(manifest, set, code) : undefined;
              const isSel = selected === sq;
              const isTarget = legalTargets.includes(sq);
              const isLast = !!lastMove && (lastMove[0] === sq || lastMove[1] === sq);
              const label = `${sq}, ${code ? pieceLabel(code) : "trống"}`;
              return (
                <div key={sq} role="gridcell" className="contents">
                  <button
                    ref={(el) => {
                      if (el) refs.current.set(sq, el);
                      else refs.current.delete(sq);
                    }}
                    type="button"
                    aria-label={label}
                    aria-pressed={isSel}
                    tabIndex={sq === tabSq ? 0 : -1}
                    onFocus={() => setFocusSq(sq)}
                    onKeyDown={(e) => onKeyDown(e, sq)}
                    onClick={() => props.interactive && props.onSquareClick(sq)}
                    className="relative flex items-center justify-center focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-primary"
                    style={{ backgroundColor: bg, color: ink }}
                  >
                    {isLast ? <span className="absolute inset-0 bg-primary/20" /> : null}
                    {isSel ? <span className="absolute inset-0 bg-primary/45" /> : null}
                    {checkSquare === sq ? (
                      <span
                        className="absolute inset-0"
                        style={{
                          background:
                            "radial-gradient(circle, var(--color-destructive) 0%, transparent 70%)",
                        }}
                      />
                    ) : null}
                    {url ? (
                      <img
                        src={url}
                        alt=""
                        draggable={false}
                        className="relative h-[88%] w-[88%]"
                      />
                    ) : code ? (
                      <span
                        aria-hidden="true"
                        className="relative text-[min(8vw,3rem)] leading-none"
                        style={{
                          color:
                            code[0] === "w" ? "var(--color-foreground)" : "var(--color-background)",
                        }}
                      >
                        {GLYPHS[code.charAt(1)]}
                      </span>
                    ) : null}
                    {isTarget ? (
                      code ? (
                        <span className="absolute inset-[6%] rounded-full border-4 border-primary/60" />
                      ) : (
                        <span className="absolute h-[28%] w-[28%] rounded-full bg-primary/60" />
                      )
                    ) : null}
                    {i % 8 === 0 ? (
                      <span className="absolute left-0.5 top-0 text-[10px] font-semibold leading-none">
                        {sq[1]}
                      </span>
                    ) : null}
                    {i >= 56 ? (
                      <span className="absolute bottom-0 right-0.5 text-[10px] font-semibold leading-none">
                        {sq[0]}
                      </span>
                    ) : null}
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
