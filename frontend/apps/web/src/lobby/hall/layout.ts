import type { Placement } from "../env/env-assets";
import { HALL } from "../zones";
import type { Obstacle } from "./controls";

/** Fixed furniture of the hall that is not a zone prop: shared so tests can check clearances. */
export const STATUE = { x: 0, z: -4, plinthRadius: 1.0 } as const;

export const COLUMN_SPOTS: readonly (readonly [number, number])[] = [
  ...[-12, 0, 12].flatMap((z): [number, number][] => [
    [-17.8, z],
    [17.8, z],
  ]),
  ...[-7, 7].flatMap((x): [number, number][] => [
    [x, -13.8],
    [x, 13.8],
  ]),
];

export const COLUMN_RADIUS = 0.75;
export const STATUE_BLOCK_RADIUS = 1.25;

/** Blocking circles for the columns and the statue. */
export function fixtureObstacles(): Obstacle[] {
  return [
    ...COLUMN_SPOTS.map(([x, z]) => ({ x, z, r: COLUMN_RADIUS })),
    { x: STATUE.x, z: STATUE.z, r: STATUE_BLOCK_RADIUS },
  ];
}

// ---- Environment layout (pure maths for `env/hall-env.ts`, spec §6) -------------------------------
// Everything below only computes positions, so it is testable without WebGL. Yaw is about +Y; a
// kit piece's front is +Z, so `yaw` points the piece's front along (sin yaw, cos yaw).

export type Side = "north" | "south" | "east" | "west";
export const SIDES: readonly Side[] = ["north", "south", "east", "west"];

/** Front faces of the perimeter walls: just outside the walkable floor, the balustrade between. */
export const WALL_FRONT = { x: HALL.halfWidth + 0.3, z: HALL.halfDepth + 0.3 } as const;
export const WALL_HEIGHT = 6;
const WALL_HALF_DEPTH = 0.15;
const PILASTER_HALF_DEPTH = 0.125;

export interface PerimeterSide {
  side: Side;
  walls: Placement[];
  pilasters: Placement[];
  balustrades: Placement[];
}

/** `n` equal modules centred on 0 covering `length`, as module centres and their stretch vs 4 m. */
function modules(length: number): { centres: number[]; stretch: number } {
  const n = Math.max(1, Math.ceil(length / 4 - 1e-9));
  const step = length / n;
  return {
    centres: Array.from({ length: n }, (_, k) => -length / 2 + step * (k + 0.5)),
    stretch: step / 4,
  };
}

/** Where the wall's front faces the hall: yaw, plus a (tangent, outward) -> (x, z) mapping. */
function sideFrame(side: Side) {
  switch (side) {
    case "north":
      return { yaw: 0, at: (t: number, out: number) => ({ x: t, z: -(WALL_FRONT.z + out) }) };
    case "south":
      return { yaw: Math.PI, at: (t: number, out: number) => ({ x: -t, z: WALL_FRONT.z + out }) };
    case "east":
      return {
        yaw: -Math.PI / 2,
        at: (t: number, out: number) => ({ x: WALL_FRONT.x + out, z: t }),
      };
    case "west":
      return {
        yaw: Math.PI / 2,
        at: (t: number, out: number) => ({ x: -(WALL_FRONT.x + out), z: -t }),
      };
  }
}

/**
 * Wall modules, pilasters and balustrade modules of the four sides. North/south walls run to the
 * outer corners, east/west walls stop at their faces, so corners close without gaps; a pilaster
 * stands in every inner corner.
 */
export function perimeterLayout(): PerimeterSide[] {
  return SIDES.map((side) => {
    const f = sideFrame(side);
    const ns = side === "north" || side === "south";
    const wallLen = ns ? 2 * (WALL_FRONT.x + 2 * WALL_HALF_DEPTH) : 2 * WALL_FRONT.z;
    const wm = modules(wallLen);
    const walls = wm.centres.map<Placement>((t) => {
      const p = f.at(t, WALL_HALF_DEPTH);
      return { ...p, yaw: f.yaw, scale: [wm.stretch, 1, 1] };
    });
    const limit = (ns ? WALL_FRONT.x : WALL_FRONT.z) - 1.2;
    const joints = wm.centres
      .slice(1)
      .map((c) => c - wallLen / wm.centres.length / 2)
      .filter((t) => Math.abs(t) < limit);
    const corner = (ns ? WALL_FRONT.x : WALL_FRONT.z) - 0.35;
    const pilasters = [...joints, -corner, corner].map<Placement>((t) => ({
      ...f.at(t, -PILASTER_HALF_DEPTH),
      yaw: f.yaw,
    }));
    const balLen = ns ? 2 * HALL.halfWidth + 0.6 : 2 * (HALL.halfDepth + 0.3 - 0.3);
    const bm = modules(balLen);
    const balustrades = bm.centres.map<Placement>((t) => ({
      ...f.at(t, -0.15),
      yaw: f.yaw,
      scale: [bm.stretch, 1, 1],
    }));
    return { side, walls, pilasters, balustrades };
  });
}

/** Bit of a side in `hiddenMask` (index in `SIDES`). */
export const SIDE_BIT: Record<Side, number> = { north: 1, south: 2, east: 4, west: 8 };

/**
 * Bitmask (`SIDE_BIT`) of the sides whose tall walls must be hidden so they never block the view:
 * those the camera is beyond, or within `margin` of (right behind the camera, they would fill the
 * screen). Allocation free: it runs every frame.
 */
export function hiddenMask(camX: number, camZ: number, margin = 1.5): number {
  let m = 0;
  if (camZ < -(WALL_FRONT.z - margin)) m |= SIDE_BIT.north;
  if (camZ > WALL_FRONT.z - margin) m |= SIDE_BIT.south;
  if (camX > WALL_FRONT.x - margin) m |= SIDE_BIT.east;
  if (camX < -(WALL_FRONT.x - margin)) m |= SIDE_BIT.west;
  return m;
}

/** The sides of `hiddenMask` as a set (for tests and tools). */
export function hiddenSides(camX: number, camZ: number, margin = 1.5): Set<Side> {
  const m = hiddenMask(camX, camZ, margin);
  return new Set(SIDES.filter((s) => (m & SIDE_BIT[s]) !== 0));
}

/** Distance from point p to the segment a-b (all in the floor plane). */
export function segmentDistance(
  a: { x: number; z: number },
  b: { x: number; z: number },
  p: { x: number; z: number },
): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.z - (a.z + t * dz));
}

export const TILE = 2;
export const TILE_GAP = 0.04;

/** Centres of the 2 x 2 m floor tiles, with the checker parity (0 = marble, 1 = granite). */
export function floorTiles(): { x: number; z: number; parity: 0 | 1 }[] {
  const nx = Math.round((HALL.halfWidth * 2) / TILE);
  const nz = Math.round((HALL.halfDepth * 2) / TILE);
  const out: { x: number; z: number; parity: 0 | 1 }[] = [];
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      out.push({
        x: -HALL.halfWidth + TILE * (i + 0.5),
        z: -HALL.halfDepth + TILE * (j + 0.5),
        parity: ((i + j) % 2) as 0 | 1,
      });
    }
  }
  return out;
}

/** Radius of the gold ring inlaid around the statue. */
export const STATUE_RING_RADIUS = 3.4;

/** Corner planters (with a big plant each), clear of columns and pads. */
export const CORNER_PLANTERS: readonly (readonly [number, number])[] = [
  [-17.7, -13.7],
  [17.7, -13.7],
  [-17.7, 13.7],
  [17.7, 13.7],
];

export interface DecorItem {
  piece: string;
  at: Placement;
  /** Skipped on `low` quality. */
  extra?: boolean;
}

/** Hall decor that is not tied to a zone: candle stands, corner plants, wall benches. */
/** Ground a decor item must stay off: a pad (with margin) or a gateway. */
export type Avoid =
  | { kind: "rect"; x: number; z: number; hw: number; hd: number }
  | { kind: "circle"; x: number; z: number; r: number };

const clashes = (avoid: readonly Avoid[], x: number, z: number) =>
  avoid.some((a) =>
    a.kind === "rect"
      ? Math.abs(x - a.x) < a.hw && Math.abs(z - a.z) < a.hd
      : Math.hypot(x - a.x, z - a.z) < a.r,
  );

export function decorLayout(avoid: readonly Avoid[] = []): {
  items: DecorItem[];
  obstacles: (Obstacle & { extra?: boolean })[];
} {
  const items: DecorItem[] = [];
  const obstacles: (Obstacle & { extra?: boolean })[] = [];
  // A candle stand on the hall side of every column.
  // (Each stand is ~6k triangles, so only the six columns facing the zones get one.)
  for (const [x, z] of COLUMN_SPOTS.filter(([x, z]) => Math.abs(x) === 7 || z === 0)) {
    const inwardX = Math.abs(x) > 15 ? -Math.sign(x) * 1.05 : 0;
    const inwardZ = Math.abs(z) > 13 ? -Math.sign(z) * 1.05 : 0;
    const p = { x: x + inwardX, z: z + inwardZ };
    items.push({ piece: "Prop_CandleStick_Stand", at: { ...p, scale: 1.15 }, extra: true });
    obstacles.push({ ...p, r: 0.25, extra: true });
  }
  for (const [x, z] of CORNER_PLANTERS) {
    items.push({ piece: "Kit_Planter", at: { x, z, scale: 1.3 } });
    items.push({ piece: "Prop_Plant_1_Big", at: { x, y: 0.91, z, scale: 0.5, yaw: x + z } });
    obstacles.push({ x, z, r: 0.55 });
  }
  // Bench pairs along the walls, facing the hall.
  const bench = (x: number, z: number, yaw: number) => {
    items.push({ piece: "Prop_Bench", at: { x, z, yaw, scale: 1.0 }, extra: true });
    const along = Math.abs(Math.cos(yaw)) > 0.5 ? 1 : 0;
    for (const o of [-0.8, 0.8]) {
      obstacles.push({ x: x + (along ? o : 0), z: z + (along ? 0 : o), r: 0.42, extra: true });
    }
  };
  for (const s of [-1, 1]) {
    for (const x of [-3.3, 3.3]) bench(x, s * (HALL.halfDepth - 0.7), s < 0 ? 0 : Math.PI);
    for (const z of [-6.2, 6.2])
      bench(s * (HALL.halfWidth - 0.7), z, s < 0 ? Math.PI / 2 : -Math.PI / 2);
  }
  return {
    items: items.filter((i) => !clashes(avoid, i.at.x, i.at.z)),
    obstacles: obstacles.filter((o) => !clashes(avoid, o.x, o.z)),
  };
}

export const RUNNER_COLOR = 0x6a2c3e;
export const RUNNER_WIDTH = 1.6;
/** Runners start this far beyond the outer edge of the statue's gold ring. */
export const RUNNER_START = STATUE_RING_RADIUS + 0.09 + 0.25;

export interface RunnerSpec {
  /** Centre. */
  x: number;
  z: number;
  /** Heading of the run (the length axis points along (sin yaw, cos yaw)). */
  yaw: number;
  length: number;
}

/** A straight runner between two points: centre, heading and length. */
export function runnerBetween(
  from: { x: number; z: number },
  to: { x: number; z: number },
): RunnerSpec {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  return {
    x: (from.x + to.x) / 2,
    z: (from.z + to.z) / 2,
    yaw: Math.atan2(dx, dz),
    length: Math.hypot(dx, dz),
  };
}

/**
 * Runner carpets from the statue's ring to each gate. `stops` are where each run ends (in front
 * of a gate arch, or at an open zone's door). Runs that would be too short outside the ring are
 * dropped, and a run starts farther out when a neighbour leaves too little room, so runners never
 * overlap each other or the ring.
 */
export function runnerPlan(
  gates: readonly { door: { x: number; z: number; yaw: number }; arch: boolean }[],
): RunnerSpec[] {
  const nrm = (g: (typeof gates)[number], k: number) => ({
    x: g.door.x + Math.sin(g.door.yaw) * k,
    z: g.door.z + Math.cos(g.door.yaw) * k,
  });
  const stops = gates.map((g) => (g.arch ? nrm(g, 1.2) : nrm(g, 0)));
  const polar = stops.map((s) => ({
    ang: Math.atan2(s.x - STATUE.x, s.z - STATUE.z),
    dist: Math.hypot(s.x - STATUE.x, s.z - STATUE.z),
  }));
  const alive = polar.map(() => true);
  const starts: number[] = polar.map(() => RUNNER_START);
  for (let pass = 0; pass < 3; pass++) {
    polar.forEach((p, i) => {
      let start = RUNNER_START;
      polar.forEach((q, j) => {
        if (i === j || !alive[j]) return;
        const d = Math.abs(Math.atan2(Math.sin(p.ang - q.ang), Math.cos(p.ang - q.ang)));
        if (d < 1e-3) return;
        start = Math.max(start, (RUNNER_WIDTH + 0.15) / (2 * Math.sin(Math.min(d, Math.PI) / 2)));
      });
      starts[i] = start;
      alive[i] = p.dist - start >= 1.5 && start < RUNNER_START + 0.5;
    });
  }
  const out: RunnerSpec[] = [];
  const mats: RunnerSpec[] = [];
  gates.forEach((g, i) => {
    const p = polar[i];
    if (!p) return;
    if (alive[i]) {
      const k = starts[i] ?? RUNNER_START;
      out.push(
        runnerBetween(
          { x: STATUE.x + Math.sin(p.ang) * k, z: STATUE.z + Math.cos(p.ang) * k },
          stops[i] as { x: number; z: number },
        ),
      );
      return;
    }
    // Too close to its neighbours to reach the ring: a mat in front of the gate, square to it.
    const end = nrm(g, g.arch ? 0.5 : 0);
    const start = nrm(g, g.arch ? 3.1 : 2.6);
    if (Math.hypot(start.x - STATUE.x, start.z - STATUE.z) >= RUNNER_START + 1) {
      mats.push(runnerBetween(start, end));
    }
  });
  return [...out, ...mats];
}

/** Wall lanterns: on a few pilasters of each side, on their hall-facing face (high quality). */
export function lanternSpots(): { side: Side; at: Placement }[] {
  const out: { side: Side; at: Placement }[] = [];
  for (const side of perimeterLayout()) {
    const joints = side.pilasters.slice(0, -2);
    for (const k of [Math.floor(joints.length / 4) + 1, Math.floor((joints.length * 3) / 4)]) {
      const p = joints[k];
      if (!p) continue;
      const yaw = p.yaw ?? 0;
      out.push({
        side: side.side,
        at: {
          x: p.x + Math.sin(yaw) * 0.125,
          y: 2.5,
          z: p.z + Math.cos(yaw) * 0.125,
          yaw,
          scale: 0.8,
        },
      });
    }
  }
  return out;
}
