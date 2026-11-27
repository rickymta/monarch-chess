import {
  Color,
  type Group,
  type InstancedMesh,
  type Mesh,
  MeshBasicMaterial,
  type MeshStandardMaterial,
  type Object3D,
  type Texture,
} from "three";
import type { Obstacle } from "../hall/controls";
import { segmentDistance } from "../hall/layout";
import {
  PAD_HEIGHT,
  PODIUM_STEPS,
  PODIUM_Z,
  checkerTexture,
  padLocalSize,
  padToWorld,
  padYaw,
} from "../hall/props";
import { doorSpot, type DoorSpot } from "../scenes/door";
import type { LobbyZone, ZoneProp } from "../zones";
import { type EnvAssets, type Placement, disposeInstances } from "./env-assets";
import { createBoardTexture, createSignTexture } from "./signs";

/**
 * Everything standing on and around a zone's pad, derived from the zone's config only (centre,
 * size, colour, `prop`, `scene`, title): the dais edging, the velvet carpet, the prop set, and for
 * interior zones the gateway arch with its floating name sign and banners. `zoneDressing` is pure
 * placement maths (items + blocking circles); `instantiateItems` turns items into scene objects.
 */

export type Quality = "low" | "high";

/** Per-item look, for pieces that cannot share the library material. */
export type Special =
  | { kind: "sign"; title: string; color: number }
  | { kind: "veil"; color: number; strength: number }
  | { kind: "screen"; texture: "checker" | "board"; title: string };

export interface DressItem {
  piece: string;
  /** World placement (y includes the pad height). */
  at: Placement;
  /** Colour multiplied into the piece's velvet / banner cloth (a clone shared by equal tints). */
  tint?: number;
  special?: Special;
  /** Casts and receives shadows on `high`. */
  shadow?: boolean;
  /** Skipped on `low`. */
  extra?: boolean;
  /** Part of the zone's gateway (arch, sign, banners): hidden while the camera is near it. */
  gate?: boolean;
}

export interface ZoneDressing {
  items: DressItem[];
  /** World-space circles the player cannot walk into. */
  obstacles: Obstacle[];
  /** Interior zones: the gateway at the zone's door. */
  gate?: { door: DoorSpot; arch: Placement; sign: Placement };
}

/**
 * A gateway hides when it would stand between the camera and the player (the arch is 4.2 m
 * wide: its piers would block the character), or when the camera is right at it.
 */
export function gateBlocksView(
  cam: { x: number; z: number },
  player: { x: number; z: number } | undefined,
  gate: { x: number; z: number },
): boolean {
  if (Math.hypot(cam.x - gate.x, cam.z - gate.z) < 3) return true;
  return player !== undefined && segmentDistance(cam, player, gate) < ARCH.width / 2 + 0.3;
}

export const ARCH = { width: 4.2, height: 4.6, depth: 0.6, opening: 2.6 } as const;
export const SIGN_SCALE = 1.25;
/** Smallest pad (in its local frame, x by z) each prop set is laid out for; smaller pads squeeze it. */
export const PAD_MIN: Record<ZoneProp, readonly [number, number]> = {
  portals: [9.6, 6],
  tables: [8.6, 6],
  podium: [9, 7],
  screens: [8.6, 6.4],
  kiosk: [8.6, 6.4],
  wardrobe: [7.4, 4.8],
};
/** Mid-depth of `Kit_SignFrame` (z -0.04..0.07), the plane its back panel mirrors about. */
const SIGN_MID_Z = 0.015;
/** Mid-depth of `Kit_ScreenFrame` (z -0.15..0.23). */
const SCREEN_MID_Z = 0.04;
/** Centre of a pier relative to the arch centre, along the arch's width. */
const PIER_X = (ARCH.width + ARCH.opening) / 4;
const DAIS_EDGE = 0.3;

const darken = (color: number, k: number) => new Color(color).multiplyScalar(k).getHex();

type Blocker = Obstacle & { extra?: boolean };

/**
 * A pad-local frame: local (x, z) with back at -z, mapped to world placements and obstacles.
 * Props laid out for `PAD_MIN` are squeezed towards the centre on smaller pads (`raw` placements,
 * the dais and the podium steps, keep their coordinates).
 */
function frame(zone: LobbyZone) {
  const yaw0 = padYaw(zone);
  const [lw, ld] = padLocalSize(zone);
  const [mw, md] = PAD_MIN[zone.prop];
  const kx = Math.min(1, lw / mw);
  const kz = Math.min(1, ld / md);
  const items: DressItem[] = [];
  const obstacles: Blocker[] = [];
  let lastExtra = false;
  /** Squeezes a local point for a small pad and keeps it clear of the rim (edge strip + margin). */
  const fit = (lx: number, lz: number): [number, number] => {
    const mx = Math.max(0, lw / 2 - 0.45);
    const mz = Math.max(0, ld / 2 - 0.45);
    return [Math.max(-mx, Math.min(mx, lx * kx)), Math.max(-mz, Math.min(mz, lz * kz))];
  };
  const put = (
    piece: string,
    lx: number,
    lz: number,
    o: {
      y?: number;
      yaw?: number;
      scale?: Placement["scale"];
      tint?: number;
      special?: Special;
      shadow?: boolean;
      extra?: boolean;
      raw?: boolean;
    } = {},
  ) => {
    lastExtra = !!o.extra;
    const w = o.raw ? padToWorld(zone, lx, lz) : padToWorld(zone, ...fit(lx, lz));
    items.push({
      piece,
      at: { x: w.x, y: PAD_HEIGHT + (o.y ?? 0), z: w.z, yaw: yaw0 + (o.yaw ?? 0), scale: o.scale },
      tint: o.tint,
      special: o.special,
      shadow: o.shadow,
      extra: o.extra,
    });
  };
  /** A blocking circle for the piece just put (it is dropped with it on low quality). */
  const block = (lx: number, lz: number, r: number, raw = false) =>
    obstacles.push({
      ...(raw ? padToWorld(zone, lx, lz) : padToWorld(zone, ...fit(lx, lz))),
      r,
      extra: lastExtra || undefined,
    });
  return { items, obstacles, put, block };
}
type Frame = ReturnType<typeof frame>;

/** The pad's edging (edge and corner pieces) and the carpet inside it. */
function dais(zone: LobbyZone, f: Frame) {
  const [w, d] = padLocalSize(zone);
  const sides: { len: number; at: (t: number) => [number, number]; yaw: number }[] = [
    { len: w - 2 * DAIS_EDGE, at: (t) => [t, -d / 2 + DAIS_EDGE / 2], yaw: Math.PI },
    { len: w - 2 * DAIS_EDGE, at: (t) => [t, d / 2 - DAIS_EDGE / 2], yaw: 0 },
    { len: d - 2 * DAIS_EDGE, at: (t) => [-w / 2 + DAIS_EDGE / 2, t], yaw: -Math.PI / 2 },
    { len: d - 2 * DAIS_EDGE, at: (t) => [w / 2 - DAIS_EDGE / 2, t], yaw: Math.PI / 2 },
  ];
  for (const s of sides) {
    const n = Math.max(1, Math.round(s.len));
    const step = s.len / n;
    for (let k = 0; k < n; k++) {
      const [lx, lz] = s.at(-s.len / 2 + step * (k + 0.5));
      // Sunk by the pad height, so the edge tops out level with the pad (feet never meet a step).
      f.put("Kit_DaisEdge", lx, lz, { y: -PAD_HEIGHT, yaw: s.yaw, scale: [step, 1, 1], raw: true });
    }
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      f.put("Kit_DaisCorner", sx * (w / 2 - DAIS_EDGE / 2), sz * (d / 2 - DAIS_EDGE / 2), {
        y: -PAD_HEIGHT,
        raw: true,
      });
    }
  }
  f.put("Kit_Carpet", 0, 0, {
    scale: [w - 2 * DAIS_EDGE - 0.2, 1, d - 2 * DAIS_EDGE - 0.2],
    tint: darken(zone.color, 0.8),
    raw: true,
  });
}

const PROPS: Record<ZoneProp, (zone: LobbyZone, f: Frame) => void> = {
  portals(_zone, f) {
    const gates = [
      { x: -2.8, color: 0x4cc9a0, strength: 1 },
      { x: 0, color: 0x6b7078, strength: 0.25 },
      { x: 2.8, color: 0xe0b44c, strength: 1 },
    ];
    const s = 1.15;
    for (const g of gates) {
      f.put("Kit_PortalGate", g.x, -2.2, {
        scale: s,
        special: { kind: "veil", color: g.color, strength: g.strength },
      });
      for (const side of [-1, 1]) f.block(g.x + side * 0.95 * s, -2.2, 0.3);
    }
    for (const x of [-4.35, 4.35]) {
      f.put("Prop_CandleStick_Stand", x, -2.2, { scale: 0.95, extra: true });
      f.block(x, -2.2, 0.25);
    }
  },
  tables(_zone, f) {
    const spots: [number, number][] = [
      [-3, -1.6],
      [3, -1.6],
      [0, -2.8],
    ];
    spots.forEach(([x, z], i) => {
      f.put("Kit_ChessTable", x, z, { shadow: true });
      f.block(x, z, 0.85);
      for (const side of [-1, 1]) {
        f.put("Prop_Chair_1", x + side * 0.98, z, { yaw: (side * Math.PI) / 2, extra: i !== 1 });
        f.block(x + side * 0.98, z, 0.28);
      }
    });
    for (const x of [-3.4, 3.4]) {
      f.put("Prop_Bookcase_2", x, -2.95, { extra: true });
      for (const o of [-0.5, 0.5]) f.block(x + o, -2.95, 0.4);
    }
  },
  podium(zone, f) {
    for (const s of PODIUM_STEPS) {
      f.put(`Kit_PodiumStep${s.rank}`, s.x, PODIUM_Z, { shadow: true, raw: true });
      f.block(s.x, PODIUM_Z, 0.75, true);
    }
    f.put("Kit_ScreenFrame", 0, -3.05, {
      scale: 0.55,
      special: { kind: "screen", texture: "board", title: zone.title.toUpperCase() },
    });
    for (const sx of [-1, 1]) {
      f.block(sx * 2.7, -3.05, 0.3);
      f.put("Kit_Trophy", sx * 3.3, -1.8, { scale: 1.5 });
      f.block(sx * 3.3, -1.8, 0.3);
      f.put("Prop_Banner_2_Cloth", sx * 3.6, -3.0, { scale: 1.3, tint: 0xe0b44c });
    }
  },
  screens(_zone, f) {
    f.put("Kit_ScreenFrame", 0, -3.0, {
      scale: 0.62,
      special: { kind: "screen", texture: "checker", title: "" },
    });
    for (const sx of [-1, 1]) {
      f.block(sx * 3.0, -3.0, 0.35);
      const x = sx * 3.0;
      f.put("Kit_DaisEdge", x, -1.3, { scale: [3, 2.2, 3.3] });
      f.put("Prop_Bench", x, -0.4, { yaw: Math.PI, scale: 0.85, extra: true, shadow: true });
      f.put("Prop_Bench", x, -1.3, {
        y: 0.22,
        yaw: Math.PI,
        scale: 0.85,
        extra: true,
        shadow: true,
      });
      for (const o of [-0.8, 0, 0.8]) f.block(x + o, -0.85, 0.6);
    }
  },
  kiosk(_zone, f) {
    f.put("Prop_Stall_Empty", -0.9, -2.45, { scale: 1.2, shadow: true });
    for (const x of [-1.7, -0.9, -0.1]) f.block(x, -2.45, 0.5);
    f.put("Kit_Planter", -3.5, -1.3);
    f.put("Prop_Chalice", -3.5, -1.3, { y: 0.7, scale: 2.2, extra: true });
    f.block(-3.5, -1.3, 0.4);
    f.put("Kit_Planter", 1.6, -2.7);
    f.put("Prop_Vase_2", 1.6, -2.7, { y: 0.7, extra: true });
    f.block(1.6, -2.7, 0.4);
    f.put("Prop_Chest_Wood", 3.4, -3.0, { scale: 1.2, extra: true });
    f.block(3.4, -3.0, 0.6);
  },
  wardrobe(_zone, f) {
    for (const sx of [-1, 1]) {
      f.put("Kit_Wardrobe", sx * 2.5, -2.0, { scale: 1.1, shadow: true });
      f.block(sx * 2.5, -2.0, 0.75);
    }
    f.put("Kit_Mirror", 0, -2.1, { scale: 1.2 });
    f.block(0, -2.1, 0.6);
    f.put("Prop_Dummy", 0, -1.2, { yaw: 0.3, extra: true });
    f.block(0, -1.2, 0.4);
    f.put("Prop_Plant_7_Big", -3.2, -1.0, { scale: 2, extra: true });
    f.block(-3.2, -1.0, 0.45);
  },
};

/** The gateway arch standing at `doorSpot`, facing the hall centre, with its pier obstacles. */
export function gateway(zone: LobbyZone, door: DoorSpot = doorSpot(zone)) {
  const arch: Placement = { x: door.x, z: door.z, yaw: door.yaw };
  const sign: Placement = {
    x: door.x,
    y: ARCH.height + 0.25,
    z: door.z,
    yaw: door.yaw,
    scale: SIGN_SCALE,
  };
  // The arch's width runs along its local x: (cos yaw, -sin yaw) in world space.
  const rx = Math.cos(door.yaw);
  const rz = -Math.sin(door.yaw);
  const piers = [-1, 1].map((s) => ({
    x: door.x + s * PIER_X * rx,
    z: door.z + s * PIER_X * rz,
    yaw: door.yaw,
    side: s,
  }));
  const obstacles: Obstacle[] = piers.map((p) => ({ x: p.x, z: p.z, r: 0.45 }));
  return { arch, sign, piers, obstacles };
}

export function zoneDressing(zone: LobbyZone, quality: Quality = "high"): ZoneDressing {
  const f = frame(zone);
  dais(zone, f);
  PROPS[zone.prop](zone, f);
  let gate: ZoneDressing["gate"];
  if (zone.scene === "interior") {
    const door = doorSpot(zone);
    const g = gateway(zone, door);
    f.items.push({ piece: "Kit_Arch", at: g.arch, gate: true });
    f.items.push({
      piece: "Kit_SignFrame",
      gate: true,
      at: g.sign,
      special: { kind: "sign", title: zone.title, color: zone.color },
    });
    for (const p of g.piers) {
      f.items.push({
        piece: "Prop_Banner_1_Cloth",
        at: { x: p.x, y: 0.8, z: p.z, yaw: p.yaw, scale: 1.1 },
        tint: zone.color,
        extra: true,
        gate: true,
      });
    }
    f.obstacles.push(...g.obstacles);
    gate = { door, arch: g.arch, sign: g.sign };
  }
  const low = quality === "low";
  const items = low ? f.items.filter((i) => !i.extra) : f.items;
  // Obstacles of dropped props go too (invisible blockers otherwise).
  const obstacles = f.obstacles
    .filter((o) => !(low && o.extra))
    .map(({ x, z, r }) => ({ x, z, r }));
  return { items, obstacles, gate };
}

// ---- Instantiation ----------------------------------------------------------------------------

/** Library materials a zone tint applies to. */
export const TINTABLE: ReadonlySet<string> = new Set(["M_Velvet", "MP_Banner"]);

export interface Instantiated {
  dispose(): void;
  /** Shows or hides one item: batched items collapse their instance, special ones their object. */
  setVisible(item: DressItem, visible: boolean): void;
}

/**
 * Builds scene objects for `items`: plain items are batched into one InstancedMesh set per piece
 * (zone tints go in the per-instance colour, so zones share one draw), items with a `special`
 * look are cloned one by one. Everything the result owns (cloned materials, canvas textures,
 * instance buffers) is freed by `dispose`.
 */
export function instantiateItems(
  assets: EnvAssets,
  items: readonly DressItem[],
  into: Group,
  /** Called when a canvas texture is repainted later (web font arrived): redraw. */
  onChange?: () => void,
): Instantiated {
  const disposers: (() => void)[] = [];
  const handles = new Map<
    DressItem,
    { ims: InstancedMesh[]; index: number; base: Float32Array[] }
  >();
  const objects = new Map<DressItem, Object3D>();

  const batches = new Map<string, { piece: string; shadow: boolean; items: DressItem[] }>();
  for (const it of items) {
    if (it.special) continue;
    const key = `${it.piece}|${it.shadow ? 1 : 0}`;
    let b = batches.get(key);
    if (!b) batches.set(key, (b = { piece: it.piece, shadow: !!it.shadow, items: [] }));
    b.items.push(it);
  }
  const white = new Color(1, 1, 1);
  for (const b of batches.values()) {
    const g = assets.instances(
      b.piece,
      b.items.map((i) => i.at),
      { shadows: b.shadow },
    );
    const ims: InstancedMesh[] = [];
    g.traverse((o) => {
      if ((o as InstancedMesh).isInstancedMesh) ims.push(o as InstancedMesh);
    });
    const tinted = b.items.some((i) => i.tint !== undefined);
    for (const im of ims) {
      // Only the cloth takes the zone colour; gold borders and metal rods keep theirs.
      if (tinted && TINTABLE.has((im.material as { name: string }).name)) {
        b.items.forEach((it, i) =>
          im.setColorAt(i, it.tint === undefined ? white : new Color(it.tint)),
        );
      }
    }
    b.items.forEach((it, index) => {
      handles.set(it, {
        ims,
        index,
        base: ims.map(
          (im) => im.instanceMatrix.array.slice(index * 16, index * 16 + 16) as Float32Array,
        ),
      });
    });
    into.add(g);
    disposers.push(() => disposeInstances(g));
  }

  for (const it of items) {
    if (!it.special) continue;
    const obj = assets.piece(it.piece);
    const s = it.at.scale ?? 1;
    const [sx, sy, sz] = typeof s === "number" ? [s, s, s] : s;
    obj.position.set(it.at.x, it.at.y ?? 0, it.at.z);
    obj.rotation.y = it.at.yaw ?? 0;
    obj.scale.set(sx, sy, sz);
    const sp = it.special;
    let tex: { texture: Texture; dispose(): void } | undefined;
    if (sp.kind === "sign") tex = createSignTexture(sp.title, sp.color, onChange);
    else if (sp.kind === "screen") {
      tex =
        sp.texture === "board"
          ? createBoardTexture(sp.title, onChange)
          : (() => {
              const t = checkerTexture(0x9cc4ec, 0x25456b);
              return { texture: t as Texture, dispose: () => t.dispose() };
            })();
    }
    const backs: Mesh[] = [];
    obj.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh || Array.isArray(m.material)) return;
      if (sp.kind === "veil" && m.material.name === "M_Veil") {
        const c = m.material.clone() as MeshStandardMaterial;
        c.color.set(sp.color);
        if (c.emissive) {
          c.emissive.set(sp.color);
          c.emissiveIntensity = (c.emissiveIntensity || 1) * sp.strength;
        }
        m.material = c;
        disposers.push(() => c.dispose());
      } else if (tex && m.material.name === "M_Screen") {
        const c = new MeshBasicMaterial({
          map: tex.texture,
          toneMapped: false,
          color: sp.kind === "screen" && sp.texture === "checker" ? 0x8a97a6 : 0xffffff,
        });
        m.material = c;
        disposers.push(() => c.dispose());
        // Signs and screens stand free in the hall: the back reads too (same texture, turned away).
        if (sp.kind === "sign" || sp.kind === "screen") backs.push(m);
      }
      m.castShadow = !!it.shadow;
    });
    for (const m of backs) {
      const b = m.clone();
      b.rotation.y += Math.PI;
      b.position.z = (sp.kind === "sign" ? SIGN_MID_Z : SCREEN_MID_Z) * 2 - m.position.z;
      m.parent?.add(b);
    }
    if (tex) disposers.push(tex.dispose);
    into.add(obj);
    objects.set(it, obj);
    disposers.push(() => obj.removeFromParent());
  }
  return {
    dispose: () => disposers.splice(0).forEach((d) => d()),
    setVisible(item, visible) {
      const o = objects.get(item);
      if (o) o.visible = visible;
      const h = handles.get(item);
      if (!h) return;
      h.ims.forEach((im, k) => {
        const arr = im.instanceMatrix.array as Float32Array;
        const at = h.index * 16;
        if (visible) arr.set(h.base[k] as Float32Array, at);
        else {
          arr.fill(0, at, at + 16);
          arr[at + 15] = 1;
        }
        im.instanceMatrix.needsUpdate = true;
      });
    },
  };
}
