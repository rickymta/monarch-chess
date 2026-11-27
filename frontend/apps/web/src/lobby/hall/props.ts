import {
  BoxGeometry,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  DataTexture,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NearestFilter,
  OctahedronGeometry,
  PlaneGeometry,
  RGBAFormat,
  SphereGeometry,
  SRGBColorSpace,
  type BufferGeometry,
  type Material,
  type Texture,
} from "three";
import type { LobbyZone, ZoneProp } from "../zones";
import type { Obstacle } from "./controls";

/** Height of a zone pad's top surface; props stand on it. */
export const PAD_HEIGHT = 0.1;

/**
 * Turn of a pad's local frame: its "back" (local -z) faces away from the hall centre, the same
 * rule as the door (`scenes/door.ts`): a pad whose nearer edge is on x opens east/west, else it
 * opens north/south (back towards the nearer end wall). Props stand on the back half.
 */
export function padYaw(zone: LobbyZone): number {
  const [cx, cz] = zone.center;
  const dx = Math.abs(cx) - zone.size[0] / 2;
  const dz = Math.abs(cz) - zone.size[1] / 2;
  if (dx > 0 && (dz <= 0 || dx < dz)) return cx > 0 ? -Math.PI / 2 : Math.PI / 2;
  return (Math.sign(cz) || 1) > 0 ? Math.PI : 0;
}

/** Pad size in its local frame (x across the front, z front to back): swapped for east/west pads. */
export function padLocalSize(zone: LobbyZone): readonly [number, number] {
  const turned = Math.abs(Math.sin(padYaw(zone))) > 0.5;
  return turned ? [zone.size[1], zone.size[0]] : zone.size;
}

/** Maps a point in a pad's local frame (as `Kit` places props) to world x, z. */
export function padToWorld(zone: LobbyZone, lx: number, lz: number): { x: number; z: number } {
  const yaw = padYaw(zone);
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return { x: zone.center[0] + lx * cos + lz * sin, z: zone.center[1] - lx * sin + lz * cos };
}

/**
 * Podium steps in the pad's local frame, shared by the prop and the figures standing on it.
 * Rank 2 at local −x is the viewer's left when looking at the podium from the hall.
 */
export const PODIUM_Z = -2.3;
export const PODIUM_STEPS = [
  { rank: 1, x: 0, h: 1.1 },
  { rank: 2, x: -1.4, h: 0.75 },
  { rank: 3, x: 1.4, h: 0.5 },
] as const;
const PODIUM_COLORS: Record<number, number> = { 1: 0xe0b44c, 2: 0xb9bec6, 3: 0xb87a4b };

export interface Prop {
  group: Group;
  /** World-space circles the player cannot walk into. */
  obstacles: Obstacle[];
  dispose(): void;
}

/** 8x8 light/dark checker, nearest-filtered, for chessboard tops and screens. Caller disposes. */
export function checkerTexture(light: number, dark: number): DataTexture {
  const data = new Uint8Array(8 * 8 * 4);
  const l = new Color(light);
  const d = new Color(dark);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const c = (x + y) % 2 === 0 ? l : d;
      const i = (y * 8 + x) * 4;
      const rgb = c.clone().convertLinearToSRGB();
      data[i] = Math.round(rgb.r * 255);
      data[i + 1] = Math.round(rgb.g * 255);
      data[i + 2] = Math.round(rgb.b * 255);
      data[i + 3] = 255;
    }
  }
  const t = new DataTexture(data, 8, 8, RGBAFormat);
  t.colorSpace = SRGBColorSpace;
  t.magFilter = NearestFilter;
  t.minFilter = NearestFilter;
  t.needsUpdate = true;
  return t;
}

/** Tracks everything a prop creates so it can be freed together. */
class Kit {
  readonly group = new Group();
  readonly obstacles: Obstacle[] = [];
  private geos: BufferGeometry[] = [];
  private mats = new Map<string, Material>();
  private texs: Texture[] = [];
  private readonly yaw: number;
  constructor(private zone: LobbyZone) {
    this.group.position.set(zone.center[0], PAD_HEIGHT, zone.center[1]);
    this.yaw = padYaw(zone);
    this.group.rotation.y = this.yaw;
  }

  /** Lit material, cached by colour so one prop shares a few materials. */
  std(color: number, extra: { rough?: number; metal?: number; emissive?: number } = {}) {
    const key = `s${color}-${extra.rough}-${extra.metal}-${extra.emissive}`;
    let m = this.mats.get(key);
    if (!m) {
      m = new MeshStandardMaterial({
        color,
        flatShading: true,
        roughness: extra.rough ?? 0.7,
        metalness: extra.metal ?? 0.05,
        emissive: extra.emissive ?? 0x000000,
        emissiveIntensity: extra.emissive ? 0.9 : 0,
      });
      this.mats.set(key, m);
    }
    return m;
  }

  /** Lit material with a colour map. */
  textured(map: Texture) {
    const key = `t${map.uuid}`;
    let m = this.mats.get(key);
    if (!m) {
      m = new MeshStandardMaterial({ map, roughness: 0.6 });
      this.mats.set(key, m);
    }
    return m;
  }

  /** Unlit glowing material. */
  glow(color: number, opacity = 1, map?: Texture) {
    const key = `g${color}-${opacity}-${map?.uuid}`;
    let m = this.mats.get(key);
    if (!m) {
      m = new MeshBasicMaterial({
        color,
        opacity,
        transparent: opacity < 1,
        side: DoubleSide,
        depthWrite: opacity >= 1,
        map: map ?? null,
      });
      this.mats.set(key, m);
    }
    return m;
  }

  /** 8x8 light/dark checker, nearest-filtered, for chessboard tops and screens. */
  checker(light: number, dark: number): DataTexture {
    const t = checkerTexture(light, dark);
    this.texs.push(t);
    return t;
  }

  mesh(geo: BufferGeometry, mat: Material, x: number, y: number, z: number, parent?: Group) {
    this.geos.push(geo);
    const m = new Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = !(mat as MeshBasicMaterial).transparent;
    (parent ?? this.group).add(m);
    return m;
  }

  box(w: number, h: number, d: number, mat: Material, x: number, y: number, z: number) {
    return this.mesh(new BoxGeometry(w, h, d), mat, x, y + h / 2, z);
  }

  cyl(rt: number, rb: number, h: number, mat: Material, x: number, y: number, z: number, seg = 10) {
    return this.mesh(new CylinderGeometry(rt, rb, h, seg), mat, x, y + h / 2, z);
  }

  /** Registers a blocking circle in local pad coordinates. */
  block(x: number, z: number, r: number) {
    this.obstacles.push({ ...padToWorld(this.zone, x, z), r });
  }

  dispose() {
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
    this.texs.forEach((t) => t.dispose());
    this.group.clear();
  }
}

const WOOD = 0x6a4a30;
const DARK = 0x23262d;
const GOLD = 0xe0b44c;

function tables(k: Kit) {
  const wood = k.std(WOOD);
  const topMat = k.textured(k.checker(0xe9dcc0, 0x3b4a45));
  const spots: [number, number][] = [
    [-3, -1.6],
    [3, -1.6],
    [0, -2.8],
  ];
  for (const [x, z] of spots) {
    k.cyl(0.12, 0.3, 0.72, wood, x, 0, z, 8);
    k.box(1.5, 0.08, 1.5, topMat, x, 0.72, z);
    k.box(1.6, 0.05, 1.6, wood, x, 0.68, z);
    k.block(x, z, 0.95);
    for (const s of [-1, 1]) {
      k.cyl(0.24, 0.24, 0.46, k.std(0x2f3a44), x + s * 1.2, 0, z, 8);
      k.block(x + s * 1.2, z, 0.3);
    }
  }
}

function portals(k: Kit) {
  const stone = k.std(0x2b3037, { rough: 0.9 });
  const arches: { x: number; color: number; active: boolean }[] = [
    { x: -3.2, color: 0x4cc9a0, active: true },
    { x: 0, color: 0x6b7078, active: false },
    { x: 3.2, color: GOLD, active: true },
  ];
  for (const a of arches) {
    const z = -2.2;
    const trim = a.active ? k.std(a.color, { emissive: a.color }) : k.std(0x4a4e55);
    for (const s of [-1, 1]) {
      k.box(0.4, 3.0, 0.5, stone, a.x + s * 1.05, 0, z);
      k.box(0.46, 0.12, 0.56, trim, a.x + s * 1.05, 2.9, z);
      k.block(a.x + s * 1.05, z, 0.35);
    }
    k.box(2.7, 0.5, 0.6, stone, a.x, 3.0, z);
    k.box(2.5, 0.1, 0.66, trim, a.x, 3.48, z);
    if (a.active) {
      k.mesh(new PlaneGeometry(1.7, 2.9), k.glow(a.color, 0.45), a.x, 1.5, z);
    } else {
      // "Coming soon": a dim, dark veil instead of a glow.
      k.mesh(new PlaneGeometry(1.7, 2.9), k.glow(0x1a1c20, 0.7), a.x, 1.5, z);
    }
    k.box(2.4, 0.12, 0.8, stone, a.x, 0, z);
  }
}

function podium(k: Kit) {
  for (const s of PODIUM_STEPS) {
    const color = PODIUM_COLORS[s.rank] ?? GOLD;
    k.box(1.25, s.h, 1.25, k.std(color, { metal: 0.45, rough: 0.4 }), s.x, 0, PODIUM_Z);
    k.block(s.x, PODIUM_Z, 0.8);
  }
  // Tall board behind: dark panel with a few glowing rows.
  const post = k.std(DARK);
  k.box(5.4, 3.2, 0.14, post, 0, 0.6, -3.25);
  for (let i = 0; i < 5; i++) {
    const w = 4.2 - i * 0.55;
    k.box(w, 0.2, 0.05, k.glow(i === 0 ? GOLD : 0x8fb7d9, 0.9), -2.1 + w / 2, 3.1 - i * 0.5, -3.15);
  }
  for (const s of [-1, 1]) k.block(s * 2.7, -3.25, 0.3);
}

function screens(k: Kit) {
  const frame = k.std(DARK);
  k.box(6.4, 3.2, 0.2, frame, 0, 0.9, -3.2);
  const tex = k.checker(0x9cc4ec, 0x25456b);
  k.mesh(new PlaneGeometry(6.0, 2.8), k.glow(0xffffff, 1, tex), 0, 2.5, -3.08);
  for (const s of [-1, 1]) {
    k.box(0.25, 1.0, 0.25, frame, s * 2.9, 0, -3.2);
    k.block(s * 2.9, -3.2, 0.35);
    k.box(2.4, 0.2, 0.6, k.std(WOOD), s * 3.0, 0.45, -1.0);
    k.box(2.2, 0.45, 0.1, k.std(WOOD), s * 3.0, 0.65, -1.35);
    k.box(0.15, 0.45, 0.5, frame, s * 3.0 - 0.9, 0, -1.0);
    k.box(0.15, 0.45, 0.5, frame, s * 3.0 + 0.9, 0, -1.0);
    k.block(s * 3.0, -1.0, 1.0);
  }
}

function kiosk(k: Kit) {
  const wood = k.std(0x4a2f38);
  const top = k.std(GOLD, { metal: 0.4, rough: 0.45 });
  k.box(4.2, 1.1, 0.9, wood, 0, 0, -2.4);
  k.box(4.4, 0.1, 1.05, top, 0, 1.1, -2.4);
  for (const x of [-1.6, 0, 1.6]) k.block(x, -2.4, 0.9);
  // Shelves with gem-like items.
  const back = k.std(0x2b1d24);
  k.box(5.2, 3.0, 0.2, back, 0, 0, -3.3);
  const gems = [0x5ad1c0, 0xe0b44c, 0xd85b7a, 0x6aa7ff, 0xb48cff, 0x7be08a];
  for (let row = 0; row < 2; row++) {
    k.box(5.0, 0.1, 0.5, wood, 0, 1.35 + row * 0.85, -3.05);
    for (let i = 0; i < 3; i++) {
      const c = gems[(row * 3 + i) % gems.length] ?? GOLD;
      const gem = k.mesh(
        new OctahedronGeometry(0.2),
        k.std(c, { emissive: c, rough: 0.3 }),
        -1.5 + i * 1.5,
        1.7 + row * 0.85,
        -3.05,
      );
      gem.castShadow = false;
    }
  }
  for (let i = 0; i < 3; i++) {
    const c = gems[(i * 2) % gems.length] ?? GOLD;
    const g = k.mesh(
      new OctahedronGeometry(0.25),
      k.std(c, { emissive: c, rough: 0.3 }),
      -1.4 + i * 1.4,
      1.45,
      -2.4,
    );
    g.castShadow = false;
  }
  for (const s of [-1, 1]) k.block(s * 2.6, -3.3, 0.3);
}

function wardrobe(k: Kit) {
  const frame = k.std(0x6b5a2e, { metal: 0.5, rough: 0.4 });
  for (const s of [-1, 1]) {
    const x = s * 2.6;
    k.box(1.7, 2.9, 0.14, frame, x, 0, -2.2);
    k.mesh(new PlaneGeometry(1.4, 2.6), k.glow(0xb7d4de, 0.95), x, 1.45, -2.12);
    k.block(x, -2.2, 0.85);
  }
  // Mannequin on a stand.
  const skin = k.std(0xcdbfa6, { rough: 0.6 });
  k.cyl(0.4, 0.45, 0.1, k.std(DARK), 0, 0, -1.7, 12);
  k.cyl(0.04, 0.04, 0.8, k.std(DARK), 0, 0.1, -1.7, 6);
  k.mesh(new CapsuleGeometry(0.24, 0.5, 3, 8), skin, 0, 1.3, -1.7);
  k.mesh(new SphereGeometry(0.17, 10, 8), skin, 0, 1.95, -1.7);
  k.block(0, -1.7, 0.5);
}

const BUILDERS: Record<ZoneProp, (k: Kit) => void> = {
  tables,
  portals,
  podium,
  screens,
  kiosk,
  wardrobe,
};

/**
 * Decoration for a zone. Everything stands on the pad's back half (local -z) so the pad centre,
 * where the player stands to open the panel, stays free.
 */
export function buildProp(kind: ZoneProp, zone: LobbyZone): Prop {
  const kit = new Kit(zone);
  BUILDERS[kind](kit);
  return { group: kit.group, obstacles: kit.obstacles, dispose: () => kit.dispose() };
}
