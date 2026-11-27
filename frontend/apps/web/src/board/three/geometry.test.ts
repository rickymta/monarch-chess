import type { Square } from "chess.js";
import { describe, expect, it } from "vitest";
import type { PieceCode } from "@/catalog/types";
import {
  createClickGate,
  diffPieces,
  fitScale,
  isClick,
  setScale,
  squareToWorld,
  worldToSquare,
} from "./geometry";

describe("squareToWorld / worldToSquare", () => {
  it("places a1 at the white-side corner and h8 opposite", () => {
    expect(squareToWorld("a1")).toEqual({ x: -3.5, z: 3.5 });
    expect(squareToWorld("h8")).toEqual({ x: 3.5, z: -3.5 });
    expect(squareToWorld("e4")).toEqual({ x: 0.5, z: 0.5 });
  });

  it("maps world points back to squares", () => {
    expect(worldToSquare(3.4, -3.6)).toBe("h8");
    expect(worldToSquare(-3.5, 3.5)).toBe("a1");
    expect(worldToSquare(0.01, 0.99)).toBe("e4");
  });

  it("returns undefined off the board", () => {
    expect(worldToSquare(5, 0)).toBeUndefined();
    expect(worldToSquare(0, -4.01)).toBeUndefined();
    expect(worldToSquare(-4.2, 0)).toBeUndefined();
  });

  it("round-trips every square", () => {
    for (const f of "abcdefgh") {
      for (let r = 1; r <= 8; r++) {
        const sq = `${f}${r}` as Square;
        const { x, z } = squareToWorld(sq);
        expect(worldToSquare(x, z)).toBe(sq);
      }
    }
  });
});

describe("fitScale", () => {
  it("shrinks a wide footprint to 0.8 and lifts the base onto the board", () => {
    const r = fitScale({ min: { x: -0.5, y: -0.1, z: -0.5 }, max: { x: 0.5, y: 1, z: 0.5 } });
    expect(r.scale).toBeCloseTo(0.8);
    expect(r.yOffset).toBeCloseTo(0.08);
  });

  it("never upscales above 1.25", () => {
    const r = fitScale({ min: { x: -0.22, y: 0, z: -0.22 }, max: { x: 0.22, y: 0.6, z: 0.22 } });
    expect(r.scale).toBe(1.25);
    expect(r.yOffset).toBeCloseTo(0);
  });

  it("uses the larger of width and depth", () => {
    const r = fitScale({ min: { x: -0.2, y: 0.1, z: -0.4 }, max: { x: 0.2, y: 1, z: 0.4 } });
    expect(r.scale).toBeCloseTo(1);
    expect(r.yOffset).toBeCloseTo(-0.1);
  });

  it("falls back to identity for an empty box", () => {
    const r = fitScale({
      min: { x: Infinity, y: Infinity, z: Infinity },
      max: { x: -Infinity, y: -Infinity, z: -Infinity },
    });
    expect(r).toEqual({ scale: 1, yOffset: 0 });
  });
});

describe("setScale", () => {
  const box = (w: number, d: number) => ({
    min: { x: -w / 2, y: 0, z: -d / 2 },
    max: { x: w / 2, y: 1, z: d / 2 },
  });
  it("fits the widest node of the set into 0.8 of a square", () => {
    expect(setScale([box(0.4, 0.4), box(1, 0.5), box(0.5, 0.6)])).toBeCloseTo(0.8);
  });
  it("never upscales above 1.25", () => {
    expect(setScale([box(0.3, 0.3), box(0.44, 0.4)])).toBe(1.25);
  });
  it("ignores empty boxes and falls back to 1 when nothing is measurable", () => {
    const empty = {
      min: { x: Infinity, y: Infinity, z: Infinity },
      max: { x: -Infinity, y: -Infinity, z: -Infinity },
    };
    expect(setScale([empty, box(1.6, 1)])).toBeCloseTo(0.5);
    expect(setScale([empty])).toBe(1);
    expect(setScale([])).toBe(1);
  });
});

describe("isClick", () => {
  const down = { x: 100, y: 100, t: 1000 };
  it("accepts a short, still press", () => {
    expect(isClick(down, { x: 103, y: 104, t: 1200 })).toBe(true);
  });
  it("rejects a drag", () => {
    expect(isClick(down, { x: 106, y: 100, t: 1100 })).toBe(false);
  });
  it("rejects a long press", () => {
    expect(isClick(down, { x: 100, y: 100, t: 1301 })).toBe(false);
  });
});

function pos(entries: Record<string, PieceCode>): Map<Square, PieceCode> {
  return new Map(Object.entries(entries) as [Square, PieceCode][]);
}

describe("diffPieces", () => {
  it("keeps unchanged pieces and slides a moved one", () => {
    const d = diffPieces(pos({ e2: "wp", e8: "bk" }), pos({ e4: "wp", e8: "bk" }));
    expect(d.moves).toEqual([{ from: "e2", to: "e4", code: "wp" }]);
    expect(d.removes).toEqual([]);
    expect(d.adds).toEqual([]);
  });

  it("removes a captured piece", () => {
    const d = diffPieces(pos({ d4: "wn", e5: "bp" }), pos({ e5: "wn" }));
    expect(d.moves).toEqual([{ from: "d4", to: "e5", code: "wn" }]);
    expect(d.removes).toEqual([{ sq: "e5", code: "bp" }]);
    expect(d.adds).toEqual([]);
  });

  it("handles castling as two moves", () => {
    const d = diffPieces(pos({ e1: "wk", h1: "wr" }), pos({ g1: "wk", f1: "wr" }));
    expect(d.moves).toContainEqual({ from: "e1", to: "g1", code: "wk" });
    expect(d.moves).toContainEqual({ from: "h1", to: "f1", code: "wr" });
    expect(d.moves).toHaveLength(2);
  });

  it("treats promotion as remove + add", () => {
    const d = diffPieces(pos({ a7: "wp" }), pos({ a8: "wq" }));
    expect(d.moves).toEqual([]);
    expect(d.removes).toEqual([{ sq: "a7", code: "wp" }]);
    expect(d.adds).toEqual([{ sq: "a8", code: "wq" }]);
  });

  it("matches the nearest same-code piece", () => {
    const d = diffPieces(pos({ a2: "wp", g2: "wp" }), pos({ a2: "wp", h3: "wp" }));
    expect(d.moves).toEqual([{ from: "g2", to: "h3", code: "wp" }]);
  });
});

describe("createClickGate", () => {
  const ev = (over: Partial<Parameters<ReturnType<typeof createClickGate>["down"]>[0]> = {}) => ({
    button: 0,
    isPrimary: true,
    pointerId: 1,
    clientX: 10,
    clientY: 10,
    timeStamp: 100,
    ...over,
  });

  it("treats a left press and release in place as a click", () => {
    const gate = createClickGate();
    gate.down(ev());
    expect(gate.up(ev({ timeStamp: 150 }))).toBe(true);
  });

  it("ignores right-button presses", () => {
    const gate = createClickGate();
    gate.down(ev({ button: 2 }));
    expect(gate.up(ev({ button: 2 }))).toBe(false);
  });

  it("does not click after a left drag beyond 5 px", () => {
    const gate = createClickGate();
    gate.down(ev());
    expect(gate.up(ev({ clientX: 17 }))).toBe(false);
  });

  it("ignores non-primary pointers", () => {
    const gate = createClickGate();
    gate.down(ev({ isPrimary: false }));
    expect(gate.up(ev())).toBe(false);
  });

  it("ignores a release from a different pointer", () => {
    const gate = createClickGate();
    gate.down(ev());
    expect(gate.up(ev({ pointerId: 2 }))).toBe(false);
  });

  it("does not click after cancel", () => {
    const gate = createClickGate();
    gate.down(ev());
    gate.cancel();
    expect(gate.up(ev())).toBe(false);
  });

  it("a right press during a left hold resets the gate", () => {
    const gate = createClickGate();
    gate.down(ev());
    gate.down(ev({ button: 2 }));
    expect(gate.up(ev())).toBe(false);
  });

  it("allows only one click per press", () => {
    const gate = createClickGate();
    gate.down(ev());
    expect(gate.up(ev())).toBe(true);
    expect(gate.up(ev())).toBe(false);
  });
});
