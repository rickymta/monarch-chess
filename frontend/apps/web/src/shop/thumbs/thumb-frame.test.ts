import { expect, it } from "vitest";
import { boxCorners, fitDistance, viewDirection, type V3 } from "./thumb-frame";

/** Largest |y| / depth ratio of the points seen from a camera at `dist`, looking along -dir. */
function ratio(points: V3[], dir: V3, dist: number) {
  return Math.max(...points.map((p) => Math.abs(p[1]) / (dist - p[2])));
}

it("builds 8 corners", () => {
  expect(boxCorners([0, 0, 0], [1, 2, 3])).toHaveLength(8);
});

it("view direction is a unit vector with the requested elevation", () => {
  const d = viewDirection(0.4, 0.6);
  expect(Math.hypot(...d)).toBeCloseTo(1);
  expect(d[1]).toBeCloseTo(Math.sin(0.6));
});

it("fits a box seen head-on to the requested fill of the frame", () => {
  const pts = boxCorners([-1, -1, -1], [1, 1, 1]);
  const dir: V3 = [0, 0, 1];
  const dist = fitDistance(pts, [0, 0, 0], dir, 40, 1, 0.8);
  const tan = Math.tan((40 * Math.PI) / 360);
  expect(ratio(pts, dir, dist)).toBeCloseTo(tan * 0.8, 5);
});

it("is limited by width when the frame is narrow", () => {
  const pts = boxCorners([-2, -0.1, -0.1], [2, 0.1, 0.1]);
  const wide = fitDistance(pts, [0, 0, 0], [0, 0, 1], 40, 2, 1);
  const narrow = fitDistance(pts, [0, 0, 0], [0, 0, 1], 40, 1, 1);
  expect(narrow).toBeGreaterThan(wide);
});
