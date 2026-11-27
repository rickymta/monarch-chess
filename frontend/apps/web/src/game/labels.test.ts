import { create } from "@bufbuild/protobuf";
import { Color, GameResult, GameSchema, GameStatus, Termination } from "@monarch/api";
import { PRESETS, UNLIMITED } from "./presets";
import { resultFor, terminationLabel } from "./labels";

describe("terminationLabel", () => {
  it("maps every termination to Vietnamese text", () => {
    expect(terminationLabel(Termination.CHECKMATE)).toBe("chiếu hết");
    expect(terminationLabel(Termination.RESIGN)).toBe("đầu hàng");
    expect(terminationLabel(Termination.TIMEOUT)).toBe("hết giờ");
    expect(terminationLabel(Termination.ABANDON)).toBe("bỏ cuộc (mất kết nối)");
    expect(terminationLabel(Termination.STALEMATE)).toBe("hết nước đi (pat)");
    expect(terminationLabel(Termination.REPETITION)).toBe("lặp lại ba lần");
    expect(terminationLabel(Termination.FIFTY_MOVES)).toBe("luật 50 nước");
    expect(terminationLabel(Termination.INSUFFICIENT)).toBe("không đủ quân chiếu hết");
    expect(terminationLabel(Termination.AGREEMENT)).toBe("thỏa thuận hòa");
    expect(terminationLabel(Termination.ABORTED)).toBe("ván bị huỷ");
    expect(terminationLabel(Termination.ANNULLED)).toBe("ván bị hủy kết quả");
    expect(terminationLabel(Termination.UNSPECIFIED)).toBe("");
  });
});

describe("resultFor", () => {
  const finished = (result: GameResult, over = {}) =>
    create(GameSchema, { status: GameStatus.FINISHED, result, ...over });

  it("returns win/loss/draw relative to my color", () => {
    const g = finished(GameResult.WHITE_WINS);
    expect(resultFor(g, Color.WHITE)).toBe("win");
    expect(resultFor(g, Color.BLACK)).toBe("loss");
    expect(resultFor(finished(GameResult.BLACK_WINS), Color.BLACK)).toBe("win");
    expect(resultFor(finished(GameResult.DRAW), Color.WHITE)).toBe("draw");
  });

  it("returns null for spectators on decisive games, draw stays draw", () => {
    expect(resultFor(finished(GameResult.WHITE_WINS))).toBeNull();
    expect(resultFor(finished(GameResult.WHITE_WINS), Color.UNSPECIFIED)).toBeNull();
    expect(resultFor(finished(GameResult.DRAW))).toBe("draw");
  });

  it("returns aborted for aborted/annulled games", () => {
    expect(resultFor(create(GameSchema, { status: GameStatus.ABORTED }), Color.WHITE)).toBe(
      "aborted",
    );
    expect(resultFor(finished(GameResult.UNSPECIFIED, { termination: Termination.ANNULLED }))).toBe(
      "aborted",
    );
  });

  it("returns null while the game is not over", () => {
    expect(resultFor(create(GameSchema, { status: GameStatus.ACTIVE }), Color.WHITE)).toBeNull();
    expect(resultFor(create(GameSchema, { status: GameStatus.WAITING }), Color.WHITE)).toBeNull();
  });
});

describe("PRESETS", () => {
  it("lists the exact presets", () => {
    expect(PRESETS.map((p) => `${p.group} ${p.initialSeconds / 60}+${p.incrementSeconds}`)).toEqual(
      [
        "Bullet 1+0",
        "Bullet 2+1",
        "Blitz 3+0",
        "Blitz 3+2",
        "Blitz 5+0",
        "Blitz 5+3",
        "Rapid 10+0",
        "Rapid 10+5",
        "Rapid 15+10",
      ],
    );
    expect(PRESETS[1]?.label).toBe("2+1");
    expect(UNLIMITED).toEqual({
      initialSeconds: 0,
      incrementSeconds: 0,
      label: "Không giới hạn",
    });
  });
});
