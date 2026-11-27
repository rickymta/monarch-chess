import { GameResult, GameStatus, Termination } from "@monarch/api";

export const STATUS_LABEL: Record<number, string> = {
  [GameStatus.WAITING]: "Đang chờ",
  [GameStatus.ACTIVE]: "Đang chơi",
  [GameStatus.FINISHED]: "Đã kết thúc",
  [GameStatus.ABORTED]: "Đã huỷ",
};

export const RESULT_LABEL: Record<number, string> = {
  [GameResult.WHITE_WINS]: "Trắng thắng",
  [GameResult.BLACK_WINS]: "Đen thắng",
  [GameResult.DRAW]: "Hoà",
};

export const TERMINATION_LABEL: Record<number, string> = {
  [Termination.CHECKMATE]: "Chiếu hết",
  [Termination.RESIGN]: "Đầu hàng",
  [Termination.TIMEOUT]: "Hết giờ",
  [Termination.ABANDON]: "Bỏ ván",
  [Termination.STALEMATE]: "Hết nước đi",
  [Termination.REPETITION]: "Lặp thế cờ",
  [Termination.FIFTY_MOVES]: "Luật 50 nước",
  [Termination.INSUFFICIENT]: "Thiếu lực",
  [Termination.AGREEMENT]: "Thoả thuận hoà",
  [Termination.ABORTED]: "Bị huỷ",
  [Termination.ANNULLED]: "Đã annul",
};

/** "5+3" style label; unlimited when both fields are zero. */
export function formatTimeControl(
  tc: { initialSeconds: number; incrementSeconds: number } | undefined,
): string {
  if (!tc || (tc.initialSeconds === 0 && tc.incrementSeconds === 0)) return "Không giới hạn";
  const minutes = tc.initialSeconds / 60;
  const base = Number.isInteger(minutes) ? `${minutes}` : `${tc.initialSeconds}s`;
  return `${base}+${tc.incrementSeconds}`;
}

/** mm:ss from milliseconds. */
export function formatClock(ms: bigint | number): string {
  const total = Math.max(0, Math.floor(Number(ms) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
