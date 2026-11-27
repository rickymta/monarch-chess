import { CatalogKind } from "@monarch/api";
import type { BoardMode } from "@/board/use-board-mode";

/** The mode that shows a catalog item best: 3D sets in 3D, 2D sets in 2D, boards in either. */
export function previewModeFor(kind: CatalogKind): BoardMode | undefined {
  if (kind === CatalogKind.PIECES_3D) return "3d";
  if (kind === CatalogKind.PIECES_2D) return "2d";
  return undefined;
}
