import { Color, GameResult, GameStatus, Termination, type Game } from "@monarch/api";

const TERMINATION_LABELS: Record<Termination, string> = {
  [Termination.UNSPECIFIED]: "",
  [Termination.CHECKMATE]: "chiếu hết",
  [Termination.RESIGN]: "đầu hàng",
  [Termination.TIMEOUT]: "hết giờ",
  [Termination.ABANDON]: "bỏ cuộc (mất kết nối)",
  [Termination.STALEMATE]: "hết nước đi (pat)",
  [Termination.REPETITION]: "lặp lại ba lần",
  [Termination.FIFTY_MOVES]: "luật 50 nước",
  [Termination.INSUFFICIENT]: "không đủ quân chiếu hết",
  [Termination.AGREEMENT]: "thỏa thuận hòa",
  [Termination.ABORTED]: "ván bị huỷ",
  [Termination.ANNULLED]: "ván bị hủy kết quả",
};

export function terminationLabel(t: Termination): string {
  return TERMINATION_LABELS[t] ?? "";
}

export type GameOutcome = "win" | "loss" | "draw" | "aborted";

/** Outcome from my point of view; null while undecided or unknown for a spectator. */
export function resultFor(game: Game, myColor?: Color): GameOutcome | null {
  if (game.status === GameStatus.ABORTED || game.termination === Termination.ANNULLED) {
    return "aborted";
  }
  if (game.status !== GameStatus.FINISHED) return null;
  if (game.result === GameResult.DRAW) return "draw";
  if (myColor !== Color.WHITE && myColor !== Color.BLACK) return null;
  if (game.result === GameResult.WHITE_WINS) return myColor === Color.WHITE ? "win" : "loss";
  if (game.result === GameResult.BLACK_WINS) return myColor === Color.BLACK ? "win" : "loss";
  return null;
}
