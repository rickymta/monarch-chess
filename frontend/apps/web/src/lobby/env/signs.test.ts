import { describe, expect, it } from "vitest";
import { drawBoard, drawSign, fitFontSize, SIGN_SIZE, type Ctx2D } from "./signs";

/** A recording 2D context: text width is 0.5 px per font px per character. */
function fakeCtx() {
  const texts: { text: string; font: string }[] = [];
  const noop = () => undefined;
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 0,
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    shadowColor: "",
    shadowBlur: 0,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    stroke: noop,
    save: noop,
    restore: noop,
    createLinearGradient: () => ({ addColorStop: noop }),
    measureText(text: string) {
      const px = Number(/(\d+)px/.exec(ctx.font)?.[1] ?? 0);
      return { width: text.length * px * 0.5 };
    },
    fillText(text: string) {
      texts.push({ text, font: ctx.font });
    },
  };
  return { ctx: ctx as unknown as Ctx2D, texts };
}

describe("zone signs", () => {
  it("writes the zone title with its Vietnamese diacritics, centred", () => {
    const { ctx, texts } = fakeCtx();
    drawSign(ctx, SIGN_SIZE.w, SIGN_SIZE.h, "Phòng thay đồ", 0x4f3f6e);
    expect(texts.map((t) => t.text)).toEqual(["Phòng thay đồ"]);
    expect(ctx.textAlign).toBe("center");
    expect(texts[0]?.font).toMatch(/serif/);
  });

  it("shrinks the font until a long title fits the panel", () => {
    const { ctx } = fakeCtx();
    const short = fitFontSize(ctx, "Ghép trận", 864, 132);
    const long = fitFontSize(ctx, "Một cái tên khu rất dài dòng", 864, 132);
    expect(short).toBe(132);
    expect(long).toBeLessThan(short);
    ctx.font = `700 ${long}px serif`;
    expect(ctx.measureText("Một cái tên khu rất dài dòng").width).toBeLessThanOrEqual(864);
  });

  it("never goes below the minimum size", () => {
    const { ctx } = fakeCtx();
    expect(fitFontSize(ctx, "x".repeat(500), 100, 132, 24)).toBe(24);
  });

  it("draws the leaderboard title", () => {
    const { ctx, texts } = fakeCtx();
    drawBoard(ctx, 1024, 576, "BẢNG XẾP HẠNG");
    expect(texts[0]?.text).toBe("BẢNG XẾP HẠNG");
  });
});
