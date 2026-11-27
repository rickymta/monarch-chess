import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import {
  ClockSchema,
  GameSchema,
  GameStatus,
  MoveSchema,
  TimeControlSchema,
  type Game,
} from "@monarch/api";
import { displayClock, formatClock } from "./clock";

const WHITE_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const BLACK_FEN = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1";
const NOW = 10_000_000;

function moves(n: number) {
  return Array.from({ length: n }, (_, i) => create(MoveSchema, { ply: i + 1 }));
}

function makeGame(over: MessageInitShape<typeof GameSchema> = {}): Game {
  return create(GameSchema, {
    status: GameStatus.ACTIVE,
    fen: WHITE_FEN,
    timeControl: create(TimeControlSchema, { initialSeconds: 300, incrementSeconds: 0 }),
    clock: create(ClockSchema, { whiteMs: 280_000n, blackMs: 270_000n }),
    moves: moves(4),
    ...over,
  });
}

describe("displayClock", () => {
  it("runs the side to move from the deadline", () => {
    const g = makeGame({ deadlineAt: timestampFromMs(NOW + 65_000) });
    expect(displayClock(g, NOW)).toEqual({ whiteMs: 65_000, blackMs: 270_000, running: "white" });
  });

  it("runs black when the FEN says black to move", () => {
    const g = makeGame({ fen: BLACK_FEN, deadlineAt: timestampFromMs(NOW + 5_000) });
    expect(displayClock(g, NOW)).toEqual({ whiteMs: 280_000, blackMs: 5_000, running: "black" });
  });

  it("falls back to ply parity when the FEN is unusable", () => {
    const g = makeGame({ fen: "", moves: moves(3), deadlineAt: timestampFromMs(NOW + 5_000) });
    expect(displayClock(g, NOW).running).toBe("black");
  });

  it("clamps at zero", () => {
    const g = makeGame({ deadlineAt: timestampFromMs(NOW - 500) });
    expect(displayClock(g, NOW).whiteMs).toBe(0);
  });

  it("does not run before two moves and reports first-move time left", () => {
    const g = makeGame({ moves: moves(1), deadlineAt: timestampFromMs(NOW + 20_000) });
    expect(displayClock(g, NOW)).toEqual({
      whiteMs: 280_000,
      blackMs: 270_000,
      running: null,
      firstMoveMsLeft: 20_000,
    });
  });

  it("falls back to turnStartedAt + default window without a deadline", () => {
    const g = makeGame({ moves: moves(0), turnStartedAt: timestampFromMs(NOW - 10_000) });
    expect(displayClock(g, NOW).firstMoveMsLeft).toBe(20_000);
  });

  it("clamps first-move time left at zero", () => {
    const g = makeGame({ moves: moves(0), deadlineAt: timestampFromMs(NOW - 1) });
    expect(displayClock(g, NOW).firstMoveMsLeft).toBe(0);
  });

  it("returns stored values and not running when not active", () => {
    const g = makeGame({ status: GameStatus.FINISHED, deadlineAt: timestampFromMs(NOW + 1000) });
    expect(displayClock(g, NOW)).toEqual({ whiteMs: 280_000, blackMs: 270_000, running: null });
  });

  it("ignores deadlineAt of a waiting game (room expiry)", () => {
    const g = makeGame({
      status: GameStatus.WAITING,
      moves: [],
      deadlineAt: timestampFromMs(NOW + 1000),
    });
    const c = displayClock(g, NOW);
    expect(c.running).toBeNull();
    expect(c.firstMoveMsLeft).toBeUndefined();
  });

  it("is infinite for unlimited games", () => {
    const g = makeGame({
      timeControl: create(TimeControlSchema, { initialSeconds: 0, incrementSeconds: 0 }),
    });
    const c = displayClock(g, NOW);
    expect(c).toEqual({ whiteMs: Infinity, blackMs: Infinity, running: null });
    expect(formatClock(c.whiteMs)).toBe("∞");
  });
});

describe("displayClock for unlimited games", () => {
  const unlimited = (over = {}) =>
    makeGame({
      timeControl: create(TimeControlSchema, { initialSeconds: 0, incrementSeconds: 0 }),
      ...over,
    });
  it("still reports the first-move window before two plies", () => {
    const g = unlimited({ moves: moves(1), deadlineAt: timestampFromMs(NOW + 20_000) });
    expect(displayClock(g, NOW)).toEqual({
      whiteMs: Infinity,
      blackMs: Infinity,
      running: null,
      firstMoveMsLeft: 20_000,
    });
  });
  it("has no countdown once two plies are played", () => {
    const g = unlimited({ deadlineAt: timestampFromMs(NOW + 20_000) });
    expect(displayClock(g, NOW).firstMoveMsLeft).toBeUndefined();
  });
});

describe("formatClock", () => {
  it("formats by magnitude", () => {
    expect(formatClock(7400)).toBe("0:07.4");
    expect(formatClock(245_000)).toBe("4:05");
    expect(formatClock(3_723_000)).toBe("1:02:03");
    expect(formatClock(10_000)).toBe("0:10");
    expect(formatClock(0)).toBe("0:00.0");
    expect(formatClock(-5)).toBe("0:00.0");
  });

  it("formatClock handles NaN", () => {
    expect(formatClock(NaN)).toBe("0:00.0");
  });
});
