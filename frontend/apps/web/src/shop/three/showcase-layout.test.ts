import { expect, it } from "vitest";
import { arcSlots, PEDESTAL, showcaseSlots } from "./showcase-layout";

it("puts the arc middle at its centre angle", () => {
  const [a, , b] = arcSlots(["wr", "wn", "wb"], 2, 0, 1, 0);
  expect(a?.x).toBeLessThan(0);
  expect(b?.x).toBeGreaterThan(0);
  expect(arcSlots(["wk"], 2, 0, 1, 0)[0]).toMatchObject({ x: 0, z: 2 });
});

it("keeps every piece on its radius", () => {
  for (const s of arcSlots(["wr", "wn", "wb", "wk"], 3, 0.5, 1, 0)) {
    expect(Math.hypot(s.x, s.z)).toBeCloseTo(3);
  }
});

it("lays out six white pieces in front and six black one step higher behind", () => {
  const slots = showcaseSlots();
  const white = slots.filter((s) => s.code.startsWith("w"));
  const black = slots.filter((s) => s.code.startsWith("b"));
  expect(white).toHaveLength(6);
  expect(black).toHaveLength(6);
  expect(white.every((s) => s.z > 0)).toBe(true);
  expect(black.every((s) => s.z < 0)).toBe(true);
  expect(black[0]?.y).toBeCloseTo(PEDESTAL.lowerHeight + PEDESTAL.upperHeight);
  expect(white[0]?.y).toBeCloseTo(PEDESTAL.lowerHeight);
});
