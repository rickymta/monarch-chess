import { HALL } from "../zones";

/**
 * Pure movement helpers for the hall (no DOM, no three.js), so they can be unit tested.
 * World axes: +x right, +z towards the viewer at spawn, y up. A camera "yaw" is the azimuth of
 * the camera around its target: atan2(camera.x - target.x, camera.z - target.z).
 */

export type Dir = "forward" | "back" | "left" | "right";
export type Keys = Record<Dir, boolean>;
export interface Vec2 {
  x: number;
  z: number;
}
export interface Obstacle extends Vec2 {
  r: number;
}

const KEY_DIRS: Record<string, Dir> = {
  KeyW: "forward",
  ArrowUp: "forward",
  KeyS: "back",
  ArrowDown: "back",
  KeyA: "left",
  ArrowLeft: "left",
  KeyD: "right",
  ArrowRight: "right",
};

export function keyToDir(code: string): Dir | undefined {
  return KEY_DIRS[code];
}

/** Unit direction in world space for the pressed keys, relative to the camera (W = away from it). */
export function moveVector(keys: Keys, cameraYaw: number): Vec2 {
  const f = (keys.forward ? 1 : 0) - (keys.back ? 1 : 0);
  const r = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
  if (f === 0 && r === 0) return { x: 0, z: 0 };
  const sin = Math.sin(cameraYaw);
  const cos = Math.cos(cameraYaw);
  // forward = (-sin, -cos); right = (cos, -sin)
  const x = f * -sin + r * cos;
  const z = f * -cos + r * -sin;
  const len = Math.hypot(x, z);
  return { x: x / len, z: z / len };
}

/** Keeps a circle of `radius` inside the hall rectangle. */
export function clampToHall(x: number, z: number, radius: number): Vec2 {
  const mx = HALL.halfWidth - radius;
  const mz = HALL.halfDepth - radius;
  return { x: Math.max(-mx, Math.min(mx, x)), z: Math.max(-mz, Math.min(mz, z)) };
}

/** Pushes a circle at (x, z) out of every obstacle circle it overlaps. */
export function resolveObstacles(
  x: number,
  z: number,
  radius: number,
  obstacles: readonly Obstacle[],
): Vec2 {
  let px = x;
  let pz = z;
  for (const o of obstacles) {
    const dx = px - o.x;
    const dz = pz - o.z;
    const min = o.r + radius;
    const d2 = dx * dx + dz * dz;
    if (d2 >= min * min) continue;
    const d = Math.sqrt(d2);
    if (d < 1e-6) {
      px = o.x + min;
    } else {
      px = o.x + (dx / d) * min;
      pz = o.z + (dz / d) * min;
    }
  }
  return { x: px, z: pz };
}

/** One step from `pos` towards `target`, at most `maxStep` long; `arrived` once it lands on it. */
export function stepToward(
  pos: Vec2,
  target: Vec2,
  maxStep: number,
): Vec2 & { arrived: boolean; dx: number; dz: number } {
  const dx = target.x - pos.x;
  const dz = target.z - pos.z;
  const d = Math.hypot(dx, dz);
  if (d <= maxStep || d < 1e-9) return { x: target.x, z: target.z, arrived: true, dx, dz };
  const k = maxStep / d;
  return { x: pos.x + dx * k, z: pos.z + dz * k, arrived: false, dx, dz };
}

export interface PointerSample {
  x: number;
  y: number;
  t: number;
}

/** A tap is a press and release that barely moved and was quick (otherwise it was a drag). */
export function isTap(down: PointerSample, up: PointerSample, ms = 500): boolean {
  return Math.hypot(up.x - down.x, up.y - down.y) < 6 && up.t - down.t < ms;
}

/**
 * Where to head next on the way from `pos` to `target`: the target itself when the straight line
 * is clear, otherwise a waypoint beside the first obstacle the line would hit, on the side the
 * line already leans to. Re-evaluated every step, so the path bends smoothly around circles.
 */
export function steerAround(
  pos: Vec2,
  target: Vec2,
  radius: number,
  obstacles: readonly Obstacle[],
  margin = 0.35,
): Vec2 {
  const dx = target.x - pos.x;
  const dz = target.z - pos.z;
  const len2 = dx * dx + dz * dz;
  if (len2 < 1e-9) return target;
  let best: { t: number; o: Obstacle } | undefined;
  for (const o of obstacles) {
    const clear = o.r + radius + margin * 0.5;
    // A target inside the obstacle cannot be reached anyway; let the push-out settle it.
    if (Math.hypot(target.x - o.x, target.z - o.z) < o.r + radius) continue;
    const t = ((o.x - pos.x) * dx + (o.z - pos.z) * dz) / len2;
    if (t <= 0 || t >= 1) continue;
    const cx = pos.x + dx * t - o.x;
    const cz = pos.z + dz * t - o.z;
    if (cx * cx + cz * cz >= clear * clear) continue;
    if (!best || t < best.t) best = { t, o };
  }
  if (!best) return target;
  const { o } = best;
  const len = Math.sqrt(len2);
  // Perpendicular to the path, pointing away from the obstacle's centre.
  let nx = -dz / len;
  let nz = dx / len;
  const side = (o.x - pos.x) * nx + (o.z - pos.z) * nz;
  if (side > 0) {
    nx = -nx;
    nz = -nz;
  }
  const out = o.r + radius + margin;
  return { x: o.x + nx * out, z: o.z + nz * out };
}

/**
 * Camera yaw (see the header) that looks at a zone from the hall-centre side, slightly angled,
 * so the props on the pad's far half (see `hall/props.ts`) are in view behind the player.
 */
export function zoneViewYaw(center: readonly [number, number]): number {
  return Math.atan2(-center[0] * 0.35, -center[1]);
}

/** The signed smallest angle from `from` to `to`, in (-π, π]. */
export function angleDelta(from: number, to: number): number {
  const d = to - from;
  return Math.atan2(Math.sin(d), Math.cos(d));
}
