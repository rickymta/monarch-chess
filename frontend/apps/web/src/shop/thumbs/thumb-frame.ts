/** Pure camera framing for thumbnails (no three.js import, so it is testable in jsdom). */
export type V3 = readonly [number, number, number];

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** The 8 corners of an axis-aligned box. */
export function boxCorners(min: V3, max: V3): V3[] {
  const out: V3[] = [];
  for (const x of [min[0], max[0]])
    for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) out.push([x, y, z]);
  return out;
}

/**
 * Distance from `center` along the unit-length-normalised `dir` at which every point fits the
 * frame: its projected offset stays within `fill` of the half height (and half width).
 * Camera looks at `center`, world up is +y.
 */
export function fitDistance(
  points: readonly V3[],
  center: V3,
  dir: V3,
  fovDeg: number,
  aspect: number,
  fill: number,
): number {
  const d = norm(dir);
  const right = norm(cross([0, 1, 0], d));
  const up = cross(d, right);
  const tanV = Math.tan((fovDeg * Math.PI) / 360) * fill;
  const tanH = tanV * aspect;
  let dist = 0;
  for (const p of points) {
    const o = sub(p, center);
    const depth = dot(o, d); // toward the camera
    const need = Math.max(Math.abs(dot(o, up)) / tanV, Math.abs(dot(o, right)) / tanH) + depth;
    dist = Math.max(dist, need);
  }
  return dist;
}

/** Unit direction from the target toward the camera. `elevation` is above the horizon. */
export function viewDirection(azimuth: number, elevation: number): V3 {
  return [
    Math.sin(azimuth) * Math.cos(elevation),
    Math.sin(elevation),
    Math.cos(azimuth) * Math.cos(elevation),
  ];
}
