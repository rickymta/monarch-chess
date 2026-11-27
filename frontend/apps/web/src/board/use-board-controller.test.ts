import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useBoardController } from "./use-board-controller";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const PROMO = "8/P7/8/8/8/8/8/k6K w - - 0 1";

describe("useBoardController", () => {
  it("selects own piece and shows legal targets, then moves", () => {
    const onMove = vi.fn();
    const { result } = renderHook(() =>
      useBoardController({ fen: START, myColor: "white", canMove: true, onMove }),
    );
    act(() => result.current.view.onSquareClick("e2"));
    expect(result.current.view.selected).toBe("e2");
    expect([...result.current.view.legalTargets].sort()).toEqual(["e3", "e4"]);
    act(() => result.current.view.onSquareClick("e4"));
    expect(onMove).toHaveBeenCalledWith("e2e4");
  });

  it("does not select opponent pieces", () => {
    const { result } = renderHook(() =>
      useBoardController({ fen: START, myColor: "black", canMove: true, onMove: vi.fn() }),
    );
    expect(result.current.view.orientation).toBe("black");
    act(() => result.current.view.onSquareClick("e2"));
    expect(result.current.view.selected).toBeUndefined();
  });

  it("selects nothing when canMove is false", () => {
    const { result } = renderHook(() =>
      useBoardController({ fen: START, myColor: "white", canMove: false, onMove: vi.fn() }),
    );
    act(() => result.current.view.onSquareClick("e2"));
    expect(result.current.view.selected).toBeUndefined();
    expect(result.current.view.interactive).toBe(false);
  });

  it("asks for promotion then emits 5-char uci", () => {
    const onMove = vi.fn();
    const { result } = renderHook(() =>
      useBoardController({ fen: PROMO, myColor: "white", canMove: true, onMove }),
    );
    act(() => result.current.view.onSquareClick("a7"));
    act(() => result.current.view.onSquareClick("a8"));
    expect(result.current.pendingPromotion).toEqual({ from: "a7", to: "a8", color: "white" });
    expect(onMove).not.toHaveBeenCalled();
    act(() => result.current.choosePromotion("n"));
    expect(onMove).toHaveBeenCalledWith("a7a8n");
    expect(result.current.pendingPromotion).toBeUndefined();
  });

  it("cancelPromotion clears the pending promotion", () => {
    const onMove = vi.fn();
    const { result } = renderHook(() =>
      useBoardController({ fen: PROMO, myColor: "white", canMove: true, onMove }),
    );
    act(() => result.current.view.onSquareClick("a7"));
    act(() => result.current.view.onSquareClick("a8"));
    act(() => result.current.cancelPromotion());
    expect(result.current.pendingPromotion).toBeUndefined();
    expect(onMove).not.toHaveBeenCalled();
  });

  it("clears selection when fen changes", () => {
    const { result, rerender } = renderHook(
      ({ fen }) => useBoardController({ fen, myColor: "white", canMove: true, onMove: vi.fn() }),
      { initialProps: { fen: START } },
    );
    act(() => result.current.view.onSquareClick("e2"));
    expect(result.current.view.selected).toBe("e2");
    rerender({ fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1" });
    expect(result.current.view.selected).toBeUndefined();
  });

  it("clicking a non-target clears or reselects", () => {
    const onMove = vi.fn();
    const { result } = renderHook(() =>
      useBoardController({ fen: START, myColor: "white", canMove: true, onMove }),
    );
    act(() => result.current.view.onSquareClick("e2"));
    act(() => result.current.view.onSquareClick("d2"));
    expect(result.current.view.selected).toBe("d2");
    act(() => result.current.view.onSquareClick("e5"));
    expect(result.current.view.selected).toBeUndefined();
    expect(onMove).not.toHaveBeenCalled();
  });

  it("derives lastMove, checkSquare and flip", () => {
    const fen = "rnb1kbnr/pppp1ppp/8/4p3/7q/5P2/PPPPP1PP/RNBQKBNR w KQkq - 1 3";
    const { result } = renderHook(() =>
      useBoardController({
        fen,
        myColor: "white",
        canMove: true,
        onMove: vi.fn(),
        lastUci: "d8h4",
      }),
    );
    expect(result.current.view.lastMove).toEqual(["d8", "h4"]);
    expect(result.current.view.checkSquare).toBe("e1");
    act(() => result.current.flip());
    expect(result.current.view.orientation).toBe("black");
  });

  it("does not select on the opponent's turn", () => {
    const fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    const { result } = renderHook(() =>
      useBoardController({ fen, myColor: "white", canMove: true, onMove: vi.fn() }),
    );
    act(() => result.current.view.onSquareClick("d2"));
    expect(result.current.view.selected).toBeUndefined();
    expect(result.current.view.interactive).toBe(false);
  });

  it("emits castling as the king move", () => {
    const onMove = vi.fn();
    const { result } = renderHook(() =>
      useBoardController({
        fen: "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1",
        myColor: "white",
        canMove: true,
        onMove,
      }),
    );
    act(() => result.current.view.onSquareClick("e1"));
    act(() => result.current.view.onSquareClick("g1"));
    expect(onMove).toHaveBeenCalledWith("e1g1");
  });

  it("does not resurrect a selection when fen goes A to B to A", () => {
    const B = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    const { result, rerender } = renderHook(
      ({ fen }) => useBoardController({ fen, myColor: "white", canMove: true, onMove: vi.fn() }),
      { initialProps: { fen: START } },
    );
    act(() => result.current.view.onSquareClick("e2"));
    rerender({ fen: B });
    rerender({ fen: START });
    expect(result.current.view.selected).toBeUndefined();
  });
});
