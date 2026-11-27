import { describe, expect, it } from "vitest";
import { HALL, LOBBY_ZONES, zoneAt } from "../zones";
import { resolveObstacles } from "./controls";
import {
  CORNER_PLANTERS,
  SIDES,
  WALL_FRONT,
  decorLayout,
  fixtureObstacles,
  floorTiles,
  hiddenSides,
  perimeterLayout,
  runnerBetween,
} from "./layout";

describe("hiddenSides (wall cutaway)", () => {
  it("hides nothing for a camera well inside the hall", () => {
    expect([...hiddenSides(0, 6)]).toEqual([]);
    expect([...hiddenSides(10, -8)]).toEqual([]);
  });
  it("hides the side the camera is beyond", () => {
    expect([...hiddenSides(0, 25)]).toEqual(["south"]);
    expect([...hiddenSides(0, -25)]).toEqual(["north"]);
    expect([...hiddenSides(25, 0)]).toEqual(["east"]);
    expect([...hiddenSides(-25, 0)]).toEqual(["west"]);
  });
  it("hides two sides beyond a corner, and a wall the camera is right next to", () => {
    expect(new Set(hiddenSides(25, 25))).toEqual(new Set(["east", "south"]));
    expect(hiddenSides(0, WALL_FRONT.z - 0.5).has("south")).toBe(true);
    expect(hiddenSides(0, WALL_FRONT.z - 3).has("south")).toBe(false);
  });
});

describe("perimeterLayout", () => {
  const sides = perimeterLayout();
  it("has the four sides with walls, pilasters and balustrades", () => {
    expect(sides.map((s) => s.side)).toEqual([...SIDES]);
    for (const s of sides) {
      expect(s.walls.length).toBeGreaterThanOrEqual(8);
      expect(s.pilasters.length).toBeGreaterThan(s.walls.length - 2);
      expect(s.balustrades.length).toBeGreaterThanOrEqual(8);
    }
  });
  it("keeps walls and balustrades outside the walkable floor", () => {
    for (const s of sides) {
      for (const p of [...s.walls, ...s.balustrades]) {
        const edge = Math.max(Math.abs(p.x) - HALL.halfWidth, Math.abs(p.z) - HALL.halfDepth);
        expect(edge, s.side).toBeGreaterThanOrEqual(0);
      }
    }
  });
  it("faces every wall's front into the hall", () => {
    for (const s of sides) {
      for (const p of s.walls) {
        const yaw = p.yaw ?? 0;
        const ahead = { x: p.x + Math.sin(yaw), z: p.z + Math.cos(yaw) };
        expect(Math.hypot(ahead.x, ahead.z)).toBeLessThan(Math.hypot(p.x, p.z));
      }
    }
  });
  it("runs the long walls past the corners so they close", () => {
    const north = sides.find((s) => s.side === "north")!;
    const xs = north.walls.map((w) => w.x);
    const half = (2 * (WALL_FRONT.x + 0.3)) / north.walls.length / 2;
    expect(Math.max(...xs) + half).toBeGreaterThanOrEqual(WALL_FRONT.x + 0.3 - 1e-6);
  });
});

describe("floorTiles", () => {
  const tiles = floorTiles();
  it("covers the floor with 2 m tiles in a checker", () => {
    expect(tiles).toHaveLength((HALL.halfWidth * 2 * HALL.halfDepth * 2) / 4);
    const a = tiles.filter((t) => t.parity === 0).length;
    expect(Math.abs(a - (tiles.length - a))).toBeLessThanOrEqual(1);
    const t = tiles.find((x) => x.x === -18 + 2 && x.z === -14);
    const nb = tiles.find((x) => x.x === -18 && x.z === -14);
    expect(t?.parity).not.toBe(nb?.parity);
  });
});

describe("decorLayout", () => {
  const { items, obstacles } = decorLayout();
  const all = [...fixtureObstacles(), ...obstacles];
  it("keeps decor off the pads", () => {
    for (const i of items) expect(zoneAt(i.at.x, i.at.z, LOBBY_ZONES), i.piece).toBeUndefined();
  });
  it("leaves the spawn and the corner planters' neighbours walkable", () => {
    expect(resolveObstacles(0, 0, 0.45, all)).toEqual({ x: 0, z: 0 });
    expect(CORNER_PLANTERS).toHaveLength(4);
  });
  it("flags only the extras for low quality", () => {
    expect(items.some((i) => !i.extra)).toBe(true);
    expect(items.some((i) => i.extra)).toBe(true);
  });
});

describe("runnerBetween", () => {
  it("returns the centre, heading and length of a run", () => {
    const r = runnerBetween({ x: 0, z: 0 }, { x: 0, z: 10 });
    expect(r).toMatchObject({ x: 0, z: 5, yaw: 0, length: 10 });
    expect(runnerBetween({ x: 0, z: 0 }, { x: 4, z: 0 }).yaw).toBeCloseTo(Math.PI / 2);
  });
});
