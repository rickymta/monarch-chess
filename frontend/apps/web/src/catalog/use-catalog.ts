import { CatalogKind, type CatalogItem } from "@monarch/api";

export const KIND_TABS: { kind: CatalogKind; label: string }[] = [
  { kind: CatalogKind.PIECES_3D, label: "Quân 3D" },
  { kind: CatalogKind.PIECES_2D, label: "Quân 2D" },
  { kind: CatalogKind.BOARD, label: "Bàn" },
];

/** Enabled items of one kind in display order. */
export function itemsOfKind(items: CatalogItem[], kind: CatalogKind): CatalogItem[] {
  return items
    .filter((i) => i.enabled && i.kind === kind)
    .sort((a, b) => a.sortOrder - b.sortOrder);
}
