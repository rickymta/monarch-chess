import type { PieceCode } from "@/catalog/types";

/** Pure layout of the showcase pedestal (no three.js import, so it is testable in jsdom). */
export interface Slot {
  code: PieceCode;
  x: number;
  y: number;
  z: number;
}

export const PEDESTAL = {
  lowerRadius: 4.9,
  lowerHeight: 0.3,
  upperRadius: 3.4,
  upperHeight: 0.3,
} as const;

/** Models are drawn this much larger than on the board so the set reads clearly. */
export const PIECE_SCALE = 1.4;

/** K and Q sit in the middle of each row. */
export const WHITE_ORDER: readonly PieceCode[] = ["wr", "wn", "wq", "wk", "wb", "wp"];
export const BLACK_ORDER: readonly PieceCode[] = ["br", "bn", "bq", "bk", "bb", "bp"];

/** Points on an arc: angle 0 is +z (toward the default camera), growing toward +x. */
export function arcSlots(
  codes: readonly PieceCode[],
  radius: number,
  centerAngle: number,
  spread: number,
  y: number,
): Slot[] {
  const n = codes.length;
  return codes.map((code, i) => {
    const t = n === 1 ? 0 : (i / (n - 1)) * 2 - 1;
    const a = centerAngle + t * spread;
    return { code, x: Math.sin(a) * radius, y, z: Math.cos(a) * radius };
  });
}

/** White on the lower ring in front, black one step higher on the upper step behind. */
export function showcaseSlots(): Slot[] {
  return [
    ...arcSlots(WHITE_ORDER, 4.0, 0, (50 * Math.PI) / 180, PEDESTAL.lowerHeight),
    ...arcSlots(
      BLACK_ORDER,
      2.6,
      Math.PI,
      (68 * Math.PI) / 180,
      PEDESTAL.lowerHeight + PEDESTAL.upperHeight,
    ),
  ];
}
