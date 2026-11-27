import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromMs, timestampMs } from "@bufbuild/protobuf/wkt";
import {
  ClockSchema,
  Color,
  DrawDeclinedSchema,
  DrawOfferedSchema,
  GameEndedSchema,
  GameSchema,
  GameStartedSchema,
  MoveMadeSchema,
  MoveSchema,
  ServerEventSchema,
  TimeControlSchema,
  type Game,
  type ServerEvent,
} from "@monarch/api";
import { applyGameEvent } from "./apply-event";

const WHITE_TO_MOVE = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const BLACK_TO_MOVE = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1";
const SERVER_TIME = 5_000_000;

function mv(ply: number) {
  return create(MoveSchema, { ply, uci: "e2e4", san: "e4" });
}

function makeGame(over: MessageInitShape<typeof GameSchema> = {}): Game {
  return create(GameSchema, {
    id: "g1",
    fen: WHITE_TO_MOVE,
    version: 3n,
    timeControl: create(TimeControlSchema, { initialSeconds: 300, incrementSeconds: 0 }),
    clock: create(ClockSchema, { whiteMs: 300_000n, blackMs: 300_000n }),
    moves: [mv(1), mv(2)],
    ...over,
  });
}

function moveEvent(version: bigint, fen: string): ServerEvent {
  return create(ServerEventSchema, {
    topic: "game:g1",
    payload: {
      case: "moveMade",
      value: create(MoveMadeSchema, {
        gameId: "g1",
        move: mv(Number(version)),
        fen,
        clock: create(ClockSchema, { whiteMs: 290_000n, blackMs: 280_000n }),
        serverTime: timestampFromMs(SERVER_TIME),
        version,
      }),
    },
  });
}

function event(payload: ServerEvent["payload"]): ServerEvent {
  return create(ServerEventSchema, { topic: "game:g1", payload });
}

it("appends the next-version move and sets fen, clock, version and deadline", () => {
  const game = makeGame();
  const res = applyGameEvent(game, moveEvent(4n, BLACK_TO_MOVE));
  if (!("game" in res)) throw new Error("expected a game");
  expect(res.game.moves).toHaveLength(3);
  expect(res.game.fen).toBe(BLACK_TO_MOVE);
  expect(res.game.version).toBe(4n);
  expect(res.game.clock?.blackMs).toBe(280_000n);
  expect(timestampMs(res.game.turnStartedAt!)).toBe(SERVER_TIME);
  // Black is to move, so the deadline is black's remaining time.
  expect(timestampMs(res.game.deadlineAt!)).toBe(SERVER_TIME + 280_000);
  expect(game.moves).toHaveLength(2);
});

it("uses white's remaining time when white is to move", () => {
  const res = applyGameEvent(makeGame({ version: 4n }), moveEvent(5n, WHITE_TO_MOVE));
  if (!("game" in res)) throw new Error("expected a game");
  expect(timestampMs(res.game.deadlineAt!)).toBe(SERVER_TIME + 290_000);
});

it("leaves the deadline unset for an unlimited game", () => {
  const game = makeGame({
    timeControl: create(TimeControlSchema, { initialSeconds: 0, incrementSeconds: 0 }),
  });
  const res = applyGameEvent(game, moveEvent(4n, BLACK_TO_MOVE));
  if (!("game" in res)) throw new Error("expected a game");
  expect(res.game.deadlineAt).toBeUndefined();
  expect(res.game.moves).toHaveLength(3);
});

it("asks for a refetch when the move leaves fewer than two plies", () => {
  const game = makeGame({ moves: [], version: 0n });
  expect(applyGameEvent(game, moveEvent(1n, BLACK_TO_MOVE))).toEqual({ refetch: true });
});

it("RF2 returns the game unchanged for a stale or same-version event", () => {
  const game = makeGame();
  expect(applyGameEvent(game, moveEvent(3n, BLACK_TO_MOVE))).toEqual({ game });
  expect(applyGameEvent(game, moveEvent(2n, BLACK_TO_MOVE))).toEqual({ game });
});

it("RF2 asks for a refetch when a version is skipped", () => {
  expect(applyGameEvent(makeGame(), moveEvent(5n, BLACK_TO_MOVE))).toEqual({ refetch: true });
});

it("tracks draw offers and declines", () => {
  const offered = applyGameEvent(
    makeGame(),
    event({
      case: "drawOffered",
      value: create(DrawOfferedSchema, { gameId: "g1", by: Color.BLACK }),
    }),
  );
  if (!("game" in offered)) throw new Error("expected a game");
  expect(offered.game.drawOffer).toBe(Color.BLACK);
  const declined = applyGameEvent(
    offered.game,
    event({ case: "drawDeclined", value: create(DrawDeclinedSchema, { gameId: "g1" }) }),
  );
  if (!("game" in declined)) throw new Error("expected a game");
  expect(declined.game.drawOffer).toBe(Color.UNSPECIFIED);
});

it("asks for a refetch on game start and end", () => {
  expect(
    applyGameEvent(
      makeGame(),
      event({ case: "gameStarted", value: create(GameStartedSchema, {}) }),
    ),
  ).toEqual({ refetch: true });
  expect(
    applyGameEvent(
      makeGame(),
      event({ case: "gameEnded", value: create(GameEndedSchema, { gameId: "g1" }) }),
    ),
  ).toEqual({ refetch: true });
});

it("clears an offer when the non-offering side moves, keeps it when the offerer moves", () => {
  // After this move black is to move, so white just moved.
  const byBlack = applyGameEvent(
    makeGame({ drawOffer: Color.BLACK }),
    moveEvent(4n, BLACK_TO_MOVE),
  );
  if (!("game" in byBlack)) throw new Error("expected a game");
  expect(byBlack.game.drawOffer).toBe(Color.UNSPECIFIED);
  const byWhite = applyGameEvent(
    makeGame({ drawOffer: Color.WHITE }),
    moveEvent(4n, BLACK_TO_MOVE),
  );
  if (!("game" in byWhite)) throw new Error("expected a game");
  expect(byWhite.game.drawOffer).toBe(Color.WHITE);
});
