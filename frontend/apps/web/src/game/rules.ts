import { Color } from "@monarch/api";

type TimeControlLike = { initialSeconds: number; incrementSeconds: number } | undefined;

/** Side to move: the FEN active colour, falling back to ply parity when the FEN is unusable. */
export function sideToMove(fen: string, plies: number): Color {
  const active = fen.split(" ")[1];
  if (active === "w") return Color.WHITE;
  if (active === "b") return Color.BLACK;
  return plies % 2 === 0 ? Color.WHITE : Color.BLACK;
}

/** Whether a time control runs a clock (0+0 is "Không giới hạn"). */
export function hasTimeLimit(tc: TimeControlLike): boolean {
  return !!tc && (tc.initialSeconds > 0 || tc.incrementSeconds > 0);
}

/** The other seat; anything that is not white maps to white. */
export function oppositeColor(c: Color): Color {
  return c === Color.WHITE ? Color.BLACK : Color.WHITE;
}
