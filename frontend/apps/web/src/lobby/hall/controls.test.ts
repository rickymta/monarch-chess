import { describe, expect, it } from "vitest";
import { HALL } from "../zones";
import {
  clampToHall,
  isTap,
  keyToDir,
  moveVector,
  resolveObstacles,
  steerAround,
  angleDelta,
  zoneViewYaw,
  stepToward,
  type Keys,
} from "./controls";

const none: Keys = { forward: false, back: false, left: false, right: false };

describe("moveVector", () => {
  it("is zero with no keys or opposite keys", () => {
    expect(moveVector(none, 0)).toEqual({ x: 0, z: 0 });
    expect(moveVector({ ...none, forward: true, back: true }, 1)).toEqual({ x: 0, z: 0 });
  });
  it("walks away from the camera", () => {
    // Camera on +z looking at -z.
    const v = moveVector({ ...none, forward: true }, 0);
    expect(v.x).toBeCloseTo(0);
    expect(v.z).toBeCloseTo(-1);
    // Camera on +x looking at -x.
    const w = moveVector({ ...none, forward: true }, Math.PI / 2);
    expect(w.x).toBeCloseTo(-1);
    expect(w.z).toBeCloseTo(0);
  });
  it("strafes right of the view and normalises diagonals", () => {
    const r = moveVector({ ...none, right: true }, 0);
    expect(r.x).toBeCloseTo(1);
    const d = moveVector({ ...none, forward: true, right: true }, 0.7);
    expect(Math.hypot(d.x, d.z)).toBeCloseTo(1);
  });
});

describe("keyToDir", () => {
  it("maps WASD and arrows", () => {
    expect(keyToDir("KeyW")).toBe("forward");
    expect(keyToDir("ArrowDown")).toBe("back");
    expect(keyToDir("KeyA")).toBe("left");
    expect(keyToDir("ArrowRight")).toBe("right");
    expect(keyToDir("KeyQ")).toBeUndefined();
  });
});

describe("clampToHall", () => {
  it("keeps points inside, shrunk by the radius", () => {
    expect(clampToHall(100, -100, 0.5)).toEqual({
      x: HALL.halfWidth - 0.5,
      z: -(HALL.halfDepth - 0.5),
    });
    expect(clampToHall(1, 2, 0.5)).toEqual({ x: 1, z: 2 });
  });
});

describe("resolveObstacles", () => {
  it("pushes out of a circle along the centre line", () => {
    const p = resolveObstacles(1, 0, 0.5, [{ x: 0, z: 0, r: 1 }]);
    expect(p.x).toBeCloseTo(1.5);
    expect(p.z).toBeCloseTo(0);
  });
  it("leaves free points alone and handles the exact centre", () => {
    expect(resolveObstacles(5, 5, 0.5, [{ x: 0, z: 0, r: 1 }])).toEqual({ x: 5, z: 5 });
    const p = resolveObstacles(0, 0, 0.5, [{ x: 0, z: 0, r: 1 }]);
    expect(Math.hypot(p.x, p.z)).toBeCloseTo(1.5);
  });
});

describe("stepToward", () => {
  it("moves a bounded step and reports arrival", () => {
    const s = stepToward({ x: 0, z: 0 }, { x: 10, z: 0 }, 2);
    expect(s).toMatchObject({ x: 2, z: 0, arrived: false });
    expect(stepToward({ x: 9, z: 0 }, { x: 10, z: 0 }, 2)).toMatchObject({ x: 10, arrived: true });
  });
});

describe("isTap", () => {
  it("accepts short still presses only", () => {
    const d = { x: 10, y: 10, t: 0 };
    expect(isTap(d, { x: 12, y: 11, t: 200 })).toBe(true);
    expect(isTap(d, { x: 30, y: 10, t: 200 })).toBe(false);
    expect(isTap(d, { x: 10, y: 10, t: 800 })).toBe(false);
  });
});

describe("steerAround", () => {
  const plinth = [{ x: 0, z: -4, r: 1.25 }];
  it("heads straight for the target when the line is clear", () => {
    expect(steerAround({ x: 3, z: 0 }, { x: 3, z: -10 }, 0.45, plinth)).toEqual({ x: 3, z: -10 });
  });
  it("detours beside an obstacle in the way", () => {
    const w = steerAround({ x: 0, z: 0 }, { x: 0, z: -10 }, 0.45, plinth);
    expect(Math.abs(w.x)).toBeGreaterThan(1.25 + 0.45);
    expect(w.z).toBeCloseTo(-4);
  });
  it("passes on the side the path already leans to", () => {
    const w = steerAround({ x: 0.5, z: 0 }, { x: 0.5, z: -10 }, 0.45, plinth);
    expect(w.x).toBeGreaterThan(0);
  });
  it("reaches the target by following waypoints", () => {
    let pos = { x: 0, z: 0 };
    const target = { x: 0, z: -10 };
    for (let i = 0; i < 400 && Math.hypot(pos.x - target.x, pos.z - target.z) > 0.01; i++) {
      const goal = steerAround(pos, target, 0.45, plinth);
      const s = stepToward(pos, goal, 0.07);
      pos = resolveObstacles(s.x, s.z, 0.45, plinth);
    }
    expect(pos.z).toBeCloseTo(-10);
  });
});

describe("zoneViewYaw", () => {
  it("puts the camera on the hall-centre side of the zone", () => {
    // Zone to the north: camera south of the player (yaw 0); zone to the south: yaw π.
    expect(zoneViewYaw([0, -10])).toBeCloseTo(0);
    expect(Math.abs(zoneViewYaw([0, 10]))).toBeCloseTo(Math.PI);
    const y = zoneViewYaw([12, -7]);
    expect(Math.sin(y)).toBeLessThan(0);
    expect(Math.cos(y)).toBeGreaterThan(0);
  });
  it("angleDelta wraps to the short way round", () => {
    expect(angleDelta(3, -3)).toBeCloseTo(2 * Math.PI - 6);
    expect(angleDelta(0, 1)).toBeCloseTo(1);
  });
});
