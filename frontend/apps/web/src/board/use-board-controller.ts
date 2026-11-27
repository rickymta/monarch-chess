import { Chess, type Square } from "chess.js";
import { useCallback, useMemo, useState } from "react";
import type { PieceCode } from "@/catalog/types";
import type { BoardViewProps, Color, PendingPromotion, PromotionPiece } from "./types";

type View = Omit<
  BoardViewProps,
  "theme" | "whiteSet2d" | "blackSet2d" | "whiteSet3d" | "blackSet3d"
>;

interface Opts {
  fen: string;
  myColor?: Color;
  canMove: boolean;
  onMove(uci: string): void;
  lastUci?: string;
}

interface Local {
  fen: string;
  selected?: Square;
  pending?: PendingPromotion;
}

const SQUARE_RE = /^[a-h][1-8]$/;

function parseLast(uci?: string): [Square, Square] | undefined {
  if (!uci || uci.length < 4) return undefined;
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  return SQUARE_RE.test(from) && SQUARE_RE.test(to) ? [from as Square, to as Square] : undefined;
}

/**
 * Local selection and legal-move hints only. The server stays authoritative:
 * chess.js is used purely to suggest targets, never to decide game state.
 */
export function useBoardController({ fen, myColor, canMove, onMove, lastUci }: Opts) {
  const [flipped, setFlipped] = useState(false);
  const [localRaw, setLocal] = useState<Local>({ fen });
  // A new fen invalidates any selection or pending promotion.
  let local = localRaw;
  if (localRaw.fen !== fen) {
    local = { fen };
    setLocal(local);
  }

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return undefined;
    }
  }, [fen]);

  const pieces = useMemo(() => {
    const map = new Map<Square, PieceCode>();
    if (!chess) return map;
    for (const row of chess.board())
      for (const cell of row) if (cell) map.set(cell.square, (cell.color + cell.type) as PieceCode);
    return map;
  }, [chess]);

  const checkSquare = useMemo(() => {
    if (!chess || !chess.inCheck()) return undefined;
    const turn = chess.turn();
    for (const [sq, code] of pieces) if (code === `${turn}k`) return sq;
    return undefined;
  }, [chess, pieces]);

  const moves = useMemo(
    () => (chess && local.selected ? chess.moves({ square: local.selected, verbose: true }) : []),
    [chess, local.selected],
  );
  const legalTargets = useMemo(() => [...new Set(moves.map((m) => m.to))] as Square[], [moves]);

  const myChar = myColor === "white" ? "w" : "b";
  const myTurn = !!chess && canMove && !!myColor && chess.turn() === myChar;

  const onSquareClick = useCallback(
    (sq: Square) => {
      if (!myTurn || local.pending) return;
      if (local.selected && legalTargets.includes(sq)) {
        const move = moves.find((m) => m.to === sq);
        if (move?.promotion) {
          setLocal({ fen, pending: { from: local.selected, to: sq, color: myColor } });
        } else {
          setLocal({ fen });
          onMove(`${local.selected}${sq}`);
        }
        return;
      }
      const piece = pieces.get(sq);
      const own = piece !== undefined && piece[0] === myChar;
      setLocal({ fen, selected: own && sq !== local.selected ? sq : undefined });
    },
    [myTurn, myChar, myColor, local, legalTargets, moves, pieces, fen, onMove],
  );

  const choosePromotion = useCallback(
    (p: PromotionPiece) => {
      if (!local.pending) return;
      const { from, to } = local.pending;
      setLocal({ fen });
      onMove(`${from}${to}${p}`);
    },
    [local.pending, fen, onMove],
  );

  const cancelPromotion = useCallback(() => setLocal({ fen }), [fen]);
  const flip = useCallback(() => setFlipped((f) => !f), []);

  const base: Color = myColor ?? "white";
  const orientation: Color = flipped ? (base === "white" ? "black" : "white") : base;

  const view: View = {
    pieces,
    orientation,
    selected: local.selected,
    legalTargets,
    lastMove: parseLast(lastUci),
    checkSquare,
    interactive: myTurn,
    onSquareClick,
  };
  return { view, pendingPromotion: local.pending, choosePromotion, cancelPromotion, flip };
}
