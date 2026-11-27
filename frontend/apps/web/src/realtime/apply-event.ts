import { create } from "@bufbuild/protobuf";
import { timestampFromMs, timestampMs } from "@bufbuild/protobuf/wkt";
import { ClockSchema, Color, GameSchema, type Game, type ServerEvent } from "@monarch/api";
import { hasTimeLimit, oppositeColor, sideToMove } from "@/game/rules";

export type ApplyResult = { game: Game } | { refetch: true };

const REFETCH: ApplyResult = { refetch: true };

/**
 * Pure reducer from a server event to the cached game. Anything it cannot apply
 * with certainty (version gap, unknown deadline, state change) asks for a refetch.
 */
export function applyGameEvent(game: Game, ev: ServerEvent): ApplyResult {
  const p = ev.payload;
  switch (p.case) {
    case "moveMade": {
      const m = p.value;
      if (m.version <= game.version) return { game };
      if (m.version !== game.version + 1n || !m.move || !m.clock || !m.serverTime) return REFETCH;
      const moves = [...game.moves, m.move];
      // The first-move window is a server setting, so the deadline is unknown here.
      if (moves.length < 2) return REFETCH;
      const serverMs = timestampMs(m.serverTime);
      const next: Partial<Game> = {
        moves,
        fen: m.fen,
        clock: create(ClockSchema, { whiteMs: m.clock.whiteMs, blackMs: m.clock.blackMs }),
        version: m.version,
        turnStartedAt: timestampFromMs(serverMs),
        deadlineAt: undefined,
      };
      const toMove = sideToMove(m.fen, moves.length);
      if (hasTimeLimit(game.timeControl)) {
        const remaining = toMove === Color.WHITE ? m.clock.whiteMs : m.clock.blackMs;
        next.deadlineAt = timestampFromMs(serverMs + Number(remaining));
      }
      // The backend drops an offer once the other side moves, without a DrawDeclined.
      const justMoved = oppositeColor(toMove);
      if (game.drawOffer !== Color.UNSPECIFIED && game.drawOffer !== justMoved) {
        next.drawOffer = Color.UNSPECIFIED;
      }
      return { game: create(GameSchema, { ...game, ...next }) };
    }
    case "drawOffered":
      return { game: create(GameSchema, { ...game, drawOffer: p.value.by }) };
    case "drawDeclined":
      return { game: create(GameSchema, { ...game, drawOffer: Color.UNSPECIFIED }) };
    case "gameStarted":
    case "gameEnded":
      return REFETCH;
    default:
      return { game };
  }
}
