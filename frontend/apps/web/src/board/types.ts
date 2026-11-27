import type { Square } from "chess.js";
import type { BoardTheme, PieceCode } from "@/catalog/types";

export type Color = "white" | "black";
export type PromotionPiece = "q" | "r" | "b" | "n";

/** Props shared by the 2D and 3D renderers. */
export interface BoardViewProps {
  pieces: Map<Square, PieceCode>;
  orientation: Color;
  selected?: Square;
  legalTargets: Square[];
  lastMove?: [Square, Square];
  checkSquare?: Square;
  interactive: boolean;
  onSquareClick(sq: Square): void;
  theme: BoardTheme;
  whiteSet2d: string;
  blackSet2d: string;
  whiteSet3d: string;
  blackSet3d: string;
}

export interface PendingPromotion {
  from: Square;
  to: Square;
  color: Color;
}
