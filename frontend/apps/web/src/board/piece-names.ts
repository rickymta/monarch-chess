import type { PieceCode } from "@/catalog/types";

const TYPE_NAMES: Record<string, string> = {
  p: "Tốt",
  n: "Mã",
  b: "Tượng",
  r: "Xe",
  q: "Hậu",
  k: "Vua",
};

/** Vietnamese piece name, e.g. "Mã trắng". */
export function pieceLabel(code: PieceCode): string {
  return `${TYPE_NAMES[code.charAt(1)]} ${code[0] === "w" ? "trắng" : "đen"}`;
}
