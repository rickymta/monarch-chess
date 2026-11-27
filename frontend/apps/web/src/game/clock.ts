import { timestampMs } from "@bufbuild/protobuf/wkt";
import { GameStatus, type Game } from "@monarch/api";

/**
 * Fallback first-move window. The server's value is configurable; this is only
 * used when the game carries no `deadlineAt` for the first move.
 */
export const DEFAULT_FIRST_MOVE_MS = 30_000;

export interface DisplayClock {
  whiteMs: number;
  blackMs: number;
  running: "white" | "black" | null;
  firstMoveMsLeft?: number;
}

/** Side to move: FEN active color, falling back to ply parity. */
function sideToMove(game: Game): "white" | "black" {
  const active = game.fen.split(" ")[1];
  if (active === "w") return "white";
  if (active === "b") return "black";
  return game.moves.length % 2 === 0 ? "white" : "black";
}

export function displayClock(game: Game, nowServerMs: number): DisplayClock {
  const tc = game.timeControl;
  const unlimited = !!tc && tc.initialSeconds === 0 && tc.incrementSeconds === 0;
  // The server applies the first-move window even to unlimited games.
  const firstMoves = game.status === GameStatus.ACTIVE && game.moves.length < 2;
  if (unlimited && !firstMoves) {
    return { whiteMs: Infinity, blackMs: Infinity, running: null };
  }
  const whiteMs = unlimited ? Infinity : Number(game.clock?.whiteMs ?? 0n);
  const blackMs = unlimited ? Infinity : Number(game.clock?.blackMs ?? 0n);
  // For non-active games deadlineAt is not a clock (e.g. waiting-room expiry).
  if (game.status !== GameStatus.ACTIVE) {
    return { whiteMs, blackMs, running: null };
  }
  const deadline = game.deadlineAt ? timestampMs(game.deadlineAt) : undefined;
  if (game.moves.length < 2) {
    const end =
      deadline ??
      (game.turnStartedAt ? timestampMs(game.turnStartedAt) + DEFAULT_FIRST_MOVE_MS : undefined);
    const result: DisplayClock = { whiteMs, blackMs, running: null };
    if (end !== undefined) result.firstMoveMsLeft = Math.max(0, end - nowServerMs);
    return result;
  }
  const running = sideToMove(game);
  const left = Math.max(0, (deadline ?? nowServerMs) - nowServerMs);
  return running === "white"
    ? { whiteMs: left, blackMs, running }
    : { whiteMs, blackMs: left, running };
}

const pad = (n: number) => String(n).padStart(2, "0");

export function formatClock(ms: number): string {
  if (ms === Infinity) return "∞";
  const safe = Math.max(0, ms);
  if (safe < 10_000) {
    const tenths = Math.floor(safe / 100);
    return `0:0${Math.floor(tenths / 10)}.${tenths % 10}`;
  }
  const total = Math.floor(safe / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
