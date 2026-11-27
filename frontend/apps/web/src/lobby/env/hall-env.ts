import {
  BoxGeometry,
  Color,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Shape,
  ExtrudeGeometry,
  Uint32BufferAttribute,
  type Camera,
  type InstancedMesh,
  type Material,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Obstacle } from "../hall/controls";
import {
  COLUMN_RADIUS,
  COLUMN_SPOTS,
  RUNNER_COLOR,
  RUNNER_WIDTH,
  lanternSpots,
  runnerPlan,
  SIDES,
  STATUE,
  STATUE_BLOCK_RADIUS,
  STATUE_RING_RADIUS,
  TILE,
  TILE_GAP,
  decorLayout,
  floorTiles,
  hiddenSides,
  perimeterLayout,
  type Side,
} from "../hall/layout";
import { PAD_HEIGHT } from "../hall/props";
import { doorSpot, type DoorSpot } from "../scenes/door";
import { HALL, type LobbyZone } from "../zones";
import { type EnvAssets, type Placement, disposeInstances } from "./env-assets";
import {
  GATE_HIDE_DISTANCE,
  type DressItem,
  type Quality,
  instantiateItems,
  zoneDressing,
} from "./zone-dressing";

/**
 * The hall's architecture and dressing built from the environment kit (spec §6): stone floor with
 * gold inlay, a walled perimeter with a camera cutaway, columns, the statue pedestal, zone dais
 * and props, runner carpets and decor. Everything is derived from the zone list.
 */

export interface HallEnv {
  root: Group;
  /** Fixed furniture and prop circles (zone NPCs / figures are added by the caller). */
  obstacles: Obstacle[];
  /** Height of the statue pedestal's top: where the statue stands. */
  statueY: number;
  /** Hides the wall runs the camera is behind. Returns true when anything changed. */
  update(camera: Camera): boolean;
  dispose(): void;
}

/** Kit materials use vertex colours (the baked occlusion tint); without the attribute they draw black. */
function whiteVertexColors<G extends BufferGeometry>(g: G): G {
  const n = g.getAttribute("position").count;
  g.setAttribute("color", new Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  return g;
}

/** Deterministic pseudo-random in [0, 1) (mulberry32), so the floor looks the same every visit. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One mesh worth of tiles: quads of `size`, each with its UVs covering one texture repeat, turned
 * a quarter-step and offset at random so identical tiles do not read as a pattern.
 */
export function tileGeometry(
  tiles: readonly { x: number; z: number }[],
  size: number,
  seed: number,
): BufferGeometry {
  const rand = rng(seed);
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const h = size / 2;
  const corners: [number, number][] = [
    [-h, -h],
    [h, -h],
    [h, h],
    [-h, h],
  ];
  const uvs: [number, number][] = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  tiles.forEach((t, n) => {
    const rot = Math.floor(rand() * 4);
    const ou = rand();
    const ov = rand();
    corners.forEach(([cx, cz], k) => {
      pos.push(t.x + cx, 0, t.z + cz);
      nor.push(0, 1, 0);
      const [u, v] = uvs[(k + rot) % 4] as [number, number];
      uv.push(u + ou, v + ov);
    });
    const b = n * 4;
    // Counter-clockwise seen from above (+y).
    idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
  });
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  // The kit's occlusion maps read the second UV set.
  g.setAttribute("uv1", new Float32BufferAttribute(uv, 2));
  g.setIndex(new Uint32BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return whiteVertexColors(g);
}

/** Gold inlay: a rectangle of thin strips near the walls and a ring around the statue. */
function inlayGeometry(): BufferGeometry {
  const t = 0.012;
  const w = 0.14;
  const parts: BufferGeometry[] = [];
  const long = HALL.halfWidth * 2 - 2;
  const short = HALL.halfDepth * 2 - 2;
  const strip = (lx: number, lz: number, x: number, z: number) => {
    const g = new BoxGeometry(lx, t, lz);
    g.translate(x, t / 2, z);
    parts.push(g.toNonIndexed());
  };
  strip(long, w, 0, -(HALL.halfDepth - 1));
  strip(long, w, 0, HALL.halfDepth - 1);
  strip(w, short, -(HALL.halfWidth - 1), 0);
  strip(w, short, HALL.halfWidth - 1, 0);
  for (const [ro, ri] of [
    [STATUE_RING_RADIUS + 0.09, STATUE_RING_RADIUS - 0.09],
    [STATUE_RING_RADIUS - 0.3, STATUE_RING_RADIUS - 0.4],
  ] as const) {
    const shape = new Shape();
    shape.absarc(0, 0, ro, 0, Math.PI * 2, false);
    const hole = new Shape();
    hole.absarc(0, 0, ri, 0, Math.PI * 2, true);
    shape.holes.push(hole);
    const g = new ExtrudeGeometry(shape, { depth: t, bevelEnabled: false, curveSegments: 72 });
    g.rotateX(-Math.PI / 2);
    g.translate(STATUE.x, 0, STATUE.z);
    // Extrude gives uv + normal; drop to the shared attribute set.
    const ng = g.toNonIndexed();
    ng.deleteAttribute("uv");
    parts.push(ng);
  }
  for (const p of parts) p.deleteAttribute("uv");
  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return whiteVertexColors(merged);
}

/** Flat runner carpets (5 mm, no visible thickness) with thin gold edge lines, one mesh per material. */
function runnerGeometries(
  runners: readonly { x: number; z: number; yaw: number; length: number }[],
) {
  const velvet: BufferGeometry[] = [];
  const gold: BufferGeometry[] = [];
  const box = (
    w: number,
    h: number,
    l: number,
    r: (typeof runners)[number],
    off: number,
    y: number,
    uvScale: number,
  ) => {
    const g = new BoxGeometry(w, h, l);
    const uv = g.getAttribute("uv");
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, uv.getX(i) * w * uvScale, uv.getY(i) * l * uvScale);
    g.setAttribute("uv1", uv.clone());
    g.translate(off, y + h / 2, 0);
    g.rotateY(r.yaw);
    g.translate(r.x, 0, r.z);
    return g;
  };
  for (const r of runners) {
    velvet.push(box(RUNNER_WIDTH, 0.005, r.length, r, 0, 0.003, 0.5));
    for (const s of [-1, 1]) {
      gold.push(box(0.05, 0.007, r.length, r, s * (RUNNER_WIDTH / 2 - 0.1), 0.003, 1));
    }
  }
  const out = { velvet: mergeGeometries(velvet), gold: mergeGeometries(gold) };
  [...velvet, ...gold].forEach((g) => g.dispose());
  whiteVertexColors(out.velvet);
  whiteVertexColors(out.gold);
  return out;
}

function padSlabs(zones: readonly LobbyZone[]): BufferGeometry {
  const parts = zones.map((z) => {
    const g = new BoxGeometry(z.size[0], PAD_HEIGHT, z.size[1]);
    g.translate(z.center[0], PAD_HEIGHT / 2, z.center[1]);
    g.setAttribute("uv1", g.getAttribute("uv").clone());
    return g;
  });
  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return whiteVertexColors(merged);
}

/**
 * Lets groups of instances (by index range per side) be hidden at no extra draw: hidden modules
 * get a collapsed matrix, shown ones their original.
 */
function collapsible(group: Group, ranges: ReadonlyMap<Side, [number, number]>) {
  const ims: { im: InstancedMesh; base: Float32Array }[] = [];
  group.traverse((o) => {
    const im = o as InstancedMesh;
    if (im.isInstancedMesh) ims.push({ im, base: im.instanceMatrix.array.slice() as Float32Array });
  });
  return (hidden: ReadonlySet<Side>) => {
    for (const { im, base } of ims) {
      const arr = im.instanceMatrix.array as Float32Array;
      for (const [side, [start, n]] of ranges) {
        const from = start * 16;
        const to = (start + n) * 16;
        if (hidden.has(side)) {
          for (let i = from; i < to; i += 16) {
            arr.fill(0, i, i + 16);
            arr[i + 15] = 1;
          }
        } else arr.set(base.subarray(from, to), from);
      }
      im.instanceMatrix.needsUpdate = true;
    }
  };
}

export function buildHallEnv(
  assets: EnvAssets,
  zones: readonly LobbyZone[],
  quality: Quality,
): HallEnv {
  const high = quality === "high";
  const root = new Group();
  root.name = "hall-env";
  const geometries: BufferGeometry[] = [];
  const materials: Material[] = [];
  const disposers: { dispose(): void }[] = [];
  const obstacles: Obstacle[] = [];
  const add = (obj: Mesh) => (root.add(obj), obj);

  // ---- Floor: marble / granite tiles on a grout slab ------------------------------------------
  const tiles = floorTiles();
  const size = TILE - TILE_GAP;
  const grout = new Mesh(
    new PlaneGeometry(HALL.halfWidth * 2 + 160, HALL.halfDepth * 2 + 160),
    new MeshStandardMaterial({ color: 0x241d17, roughness: 0.95 }),
  );
  grout.rotation.x = -Math.PI / 2;
  grout.position.y = -0.02;
  grout.receiveShadow = high;
  geometries.push(grout.geometry);
  materials.push(grout.material as Material);
  add(grout);
  (["M_Marble", "M_Granite"] as const).forEach((name, parity) => {
    const g = tileGeometry(
      tiles.filter((t) => t.parity === parity),
      size,
      1234 + parity,
    );
    geometries.push(g);
    const m = add(new Mesh(g, assets.material(name)));
    m.receiveShadow = high;
  });
  const inlay = inlayGeometry();
  geometries.push(inlay);
  add(new Mesh(inlay, assets.material("M_Gold"))).receiveShadow = high;

  const slabs = padSlabs(zones);
  geometries.push(slabs);
  const slab = add(new Mesh(slabs, assets.material("M_Granite")));
  slab.receiveShadow = high;

  // ---- Perimeter: wall runs share instance buffers; a hidden side's modules are collapsed -------
  // (one draw per material instead of one per side). Balustrades stay on, and cast no shadow.
  const wallAt: Placement[] = [];
  const pilAt: Placement[] = [];
  const balAt: Placement[] = [];
  const wallRange = new Map<Side, [number, number]>();
  const pilRange = new Map<Side, [number, number]>();
  for (const p of perimeterLayout()) {
    wallRange.set(p.side, [wallAt.length, p.walls.length]);
    pilRange.set(p.side, [pilAt.length, p.pilasters.length]);
    wallAt.push(...p.walls);
    pilAt.push(...p.pilasters);
    balAt.push(...p.balustrades);
  }
  const walls = assets.instances("Kit_Wall4", wallAt);
  const pil = assets.instances("Kit_Pilaster", pilAt);
  const bal = assets.instances("Kit_Balustrade4", balAt);
  root.add(walls, pil, bal);
  disposers.push({
    dispose: () => (disposeInstances(walls), disposeInstances(pil), disposeInstances(bal)),
  });
  const runs = [collapsible(walls, wallRange), collapsible(pil, pilRange)];

  // ---- Columns and the statue pedestal ---------------------------------------------------------
  const cols = assets.instances(
    "Kit_Column",
    COLUMN_SPOTS.map(([x, z]) => ({ x, z })),
    { shadows: high },
  );
  const ped = assets.instances("Kit_Pedestal", [{ x: STATUE.x, z: STATUE.z }], { shadows: high });
  root.add(cols, ped);
  disposers.push({ dispose: () => (disposeInstances(cols), disposeInstances(ped)) });
  for (const [x, z] of COLUMN_SPOTS) obstacles.push({ x, z, r: COLUMN_RADIUS });
  obstacles.push({ x: STATUE.x, z: STATUE.z, r: STATUE_BLOCK_RADIUS });

  // ---- Everything with a placement: zone dressing, runners, decor -------------------------------
  const items: DressItem[] = [];
  const gates: { items: DressItem[]; x: number; z: number; hidden: boolean }[] = [];
  const lanterns: { side: Side; item: DressItem }[] = [];
  const runnerGates: { door: DoorSpot; arch: boolean }[] = [];
  zones.forEach((zone) => {
    const d = zoneDressing(zone, quality);
    items.push(...d.items);
    if (d.gate) {
      gates.push({
        items: d.items.filter((it) => it.gate),
        x: d.gate.door.x,
        z: d.gate.door.z,
        hidden: false,
      });
    }
    obstacles.push(...d.obstacles);
    const door = doorSpot(zone);
    runnerGates.push({ door, arch: !!d.gate });
  });
  const runners = runnerPlan(runnerGates);
  const velvet = assets.material("M_Velvet").clone();
  velvet.color.multiply(new Color(RUNNER_COLOR));
  materials.push(velvet);
  const rg = runnerGeometries(runners);
  geometries.push(rg.velvet, rg.gold);
  add(new Mesh(rg.velvet, velvet)).receiveShadow = high;
  add(new Mesh(rg.gold, assets.material("M_Gold")));

  const decor = decorLayout();
  for (const it of decor.items) {
    if (high || !it.extra) items.push({ piece: it.piece, at: it.at, shadow: false });
  }
  for (const { extra, ...o } of decor.obstacles) if (high || !extra) obstacles.push(o);
  if (high) {
    for (const l of lanternSpots()) {
      const it: DressItem = { piece: "Prop_Lantern_Wall", at: l.at };
      items.push(it);
      lanterns.push({ side: l.side, item: it });
    }
  }
  const inst = instantiateItems(assets, items, root);
  disposers.push(inst);

  root.traverse((o) => (o.frustumCulled = true));

  let shown = "";
  return {
    root,
    obstacles,
    statueY: 0.75,
    update(camera) {
      const h = hiddenSides(camera.position.x, camera.position.z);
      let changed = false;
      const key = SIDES.filter((x) => h.has(x)).join();
      if (key !== shown) {
        shown = key;
        for (const r of runs) r(h);
        for (const l of lanterns) inst.setVisible(l.item, !h.has(l.side));
        changed = true;
      }
      for (const g of gates) {
        const near =
          Math.hypot(camera.position.x - g.x, camera.position.z - g.z) < GATE_HIDE_DISTANCE;
        if (g.hidden !== near) {
          g.hidden = near;
          for (const it of g.items) inst.setVisible(it, !near);
          changed = true;
        }
      }
      return changed;
    },
    dispose() {
      disposers.forEach((d) => d.dispose());
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      root.removeFromParent();
    },
  };
}
