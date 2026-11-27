import {
  AdditiveBlending,
  AmbientLight,
  BoxGeometry,
  BufferAttribute,
  Box3,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  PointLight,
  SRGBColorSpace,
  Vector3,
  type BufferGeometry,
  type Material,
  type Texture,
} from "three";
import type { ZoneProp } from "../zones";
import {
  disposeInstances,
  loadEnvAssets,
  placementMatrix,
  type EnvAssets,
  type Placement,
  type Quality,
} from "./env-assets";

/**
 * Visuals of a zone's interior room built from the environment kit (spec §7): walls from `Kit_Wall4`
 * modules and pilasters, a floor chosen by the zone, the electronic board in `Kit_ScreenFrame`
 * with its panel exactly over the board rectangle, zone-coloured banners and glow, and decor per
 * `zone.prop`. Pure scene construction: `scenes/interior.ts` keeps the logic, cameras and layout.
 */

export interface BoardSpec {
  w: number;
  h: number;
  y: number;
  z: number;
}

export const ROOM = { halfWidth: 11, zBack: -4.6, zFront: 11.4 } as const;
const WALL_H = 6;
const BAND_TOP = 15;
/** The panel's face sits this far in front of the board plane `BOARD.z`. */
export const PANEL_OFFSET = 0.05;

// ---- shared assets (kept alive from the hall until the interiors are gone) -----------------

interface Shared {
  quality: Quality;
  promise: Promise<EnvAssets>;
  assets: EnvAssets | null;
  refs: number;
}
let shared: Shared | null = null;

export interface EnvAssetsRef {
  /** The assets when already loaded (build synchronously), else null. */
  ready(): EnvAssets | null;
  whenReady(): Promise<EnvAssets>;
  release(): void;
}

/**
 * Reference-counted handle on one shared `EnvAssets`. The first holder starts the load, later
 * ones reuse it; the assets are disposed when the last holder releases.
 */
export function retainEnvAssets(quality: Quality): EnvAssetsRef {
  let s = shared;
  if (!s || s.quality !== quality) {
    const n: Shared = { quality, refs: 0, assets: null, promise: Promise.resolve(null as never) };
    n.promise = loadEnvAssets(quality).then(
      (a) => {
        n.assets = a;
        return a;
      },
      (e: unknown) => {
        if (shared === n) shared = null;
        throw e;
      },
    );
    n.promise.catch(() => undefined);
    shared = n;
    s = n;
  }
  const mine = s;
  mine.refs++;
  let released = false;
  return {
    ready: () => mine.assets,
    whenReady: () => mine.promise,
    release() {
      if (released) return;
      released = true;
      if (--mine.refs > 0) return;
      if (shared === mine) shared = null;
      void mine.promise.then(
        (a) => a.dispose(),
        () => undefined,
      );
    },
  };
}

// ---- plans (pure data, per zone) ----------------------------------------------------------

export type FloorKind = "checker" | "parquet" | "marble";
export interface FloorPlan {
  kind: FloorKind;
  /** A velvet rug (tinted with the zone colour) on top. */
  carpet: boolean;
}

export function floorPlan(prop: ZoneProp): FloorPlan {
  switch (prop) {
    case "portals":
      return { kind: "checker", carpet: false };
    case "tables":
    case "wardrobe":
      return { kind: "parquet", carpet: false };
    case "screens":
    case "kiosk":
      return { kind: "marble", carpet: true };
    default:
      return { kind: "marble", carpet: false };
  }
}

export interface DecorItem {
  /** `Kit_*` or `Prop_*` node name. */
  piece: string;
  at: readonly Placement[];
  /** Kept on `low` quality too (the room's key props). */
  key?: boolean;
  /** `zone`: every material takes the zone colour; `veil`: only `M_Veil`. */
  tint?: "zone" | "veil";
}

const pair = (x: number, rest: Omit<Placement, "x">, mirrorYaw = false): Placement[] => [
  { x: -x, ...rest, yaw: mirrorYaw ? -(rest.yaw ?? 0) : rest.yaw },
  { x, ...rest },
];

/** Sides of the room: the board frame covers |x| < 5.3, the NPC and player stand in |x| < 3.5. */
const DECOR: Record<ZoneProp, readonly DecorItem[]> = {
  portals: [
    {
      piece: "Kit_PortalGate",
      key: true,
      tint: "veil",
      at: pair(8.5, { z: -4.15, scale: 1.4 }),
    },
    {
      piece: "Prop_CandleStick_Stand",
      key: true,
      at: [...pair(6.2, { z: -3.9, scale: 1.3 }), ...pair(10.3, { z: -3.5, scale: 1.3 })],
    },
  ],
  tables: [
    {
      piece: "Kit_ChessTable",
      key: true,
      at: pair(5.4, { z: 0.4, scale: 1.5 }),
    },
    {
      piece: "Prop_Chair_1",
      at: [
        { x: -5.4, z: 1.75, yaw: Math.PI, scale: 1.3 },
        { x: 5.4, z: 1.75, yaw: Math.PI, scale: 1.3 },
        { x: -5.4, z: -0.95, scale: 1.3 },
        { x: 5.4, z: -0.95, scale: 1.3 },
      ],
    },
    { piece: "Prop_Bookcase_2", key: true, at: pair(9.2, { z: -4.3, scale: 1.4 }) },
    { piece: "Prop_CandleStick_Stand", at: pair(7.2, { z: -3.4, scale: 1.2 }) },
  ],
  screens: [
    {
      piece: "Prop_Bench",
      key: true,
      at: [
        { x: -5.2, z: 0.2, yaw: Math.PI, scale: 1.25 },
        { x: 5.2, z: 0.2, yaw: Math.PI, scale: 1.25 },
        { x: -5.2, z: 1.9, yaw: Math.PI, scale: 1.25 },
        { x: 5.2, z: 1.9, yaw: Math.PI, scale: 1.25 },
      ],
    },
    { piece: "Prop_CandleStick_Stand", at: pair(6.4, { z: -3.9, scale: 1.3 }) },
    { piece: "Prop_Bookcase_2", at: pair(9.3, { z: -4.3, scale: 1.4 }) },
  ],
  kiosk: [
    { piece: "Prop_Stall_Empty", key: true, at: [{ x: 6.4, z: -3.1, yaw: -0.25, scale: 1.4 }] },
    { piece: "Prop_Chest_Wood", key: true, at: [{ x: -6.2, z: -3.2, yaw: 0.35, scale: 1.3 }] },
    { piece: "Prop_Coin_Pile", at: [{ x: -6.2, y: 0.78, z: -3.2, scale: 3 }] },
    { piece: "Prop_Vase_2", at: [{ x: -4.4, z: -3.9, scale: 1.6 }] },
    { piece: "Prop_Vase_4", at: [{ x: 4.3, z: -3.9, scale: 2 }] },
    { piece: "Prop_Bookcase_2", at: [{ x: -9.3, z: -4.3, scale: 1.4 }] },
  ],
  wardrobe: [
    { piece: "Kit_Wardrobe", key: true, at: pair(8.8, { z: -4.1, scale: 1.4 }) },
    {
      piece: "Kit_Mirror",
      key: true,
      at: [
        { x: -6.2, z: -3.7, yaw: 0.2, scale: 1.3 },
        { x: 6.2, z: -3.7, yaw: -0.2, scale: 1.3 },
      ],
    },
    {
      piece: "Prop_Dummy",
      at: [
        { x: -5.0, z: -0.8, yaw: 0.4 },
        { x: 5.0, z: -0.8, yaw: -0.4 },
      ],
    },
  ],
  podium: [],
};

/** Planters with a plant in each room corner, and the zone-coloured banners (high only). */
const PLANTERS: readonly Placement[] = [
  { x: -10.2, z: -3.9 },
  { x: 10.2, z: -3.9 },
  { x: -10.2, z: 2.6 },
  { x: 10.2, z: 2.6 },
];
const BANNERS: readonly Placement[] = [-9.2, -6.3, 6.3, 9.2].map((x) => ({
  x,
  y: 2.4,
  z: -4.52,
  scale: [1.45, 1.55, 1],
}));

export function decorPlan(prop: ZoneProp, quality: Quality): DecorItem[] {
  const items = DECOR[prop];
  if (quality === "high") {
    return [
      ...items,
      { piece: "Kit_Planter", at: PLANTERS },
      {
        piece: "Prop_Plant_1_Big",
        at: PLANTERS.map((p) => ({ ...p, y: 0.7, scale: 0.42 })),
      },
      { piece: "Prop_Banner_1_Cloth", tint: "zone", at: BANNERS },
    ];
  }
  return items.filter((i) => i.key);
}

// ---- the builder ---------------------------------------------------------------------------

export interface PanelRect {
  cx: number;
  cy: number;
  /** Plane of the panel's face. */
  z: number;
  w: number;
  h: number;
}

export interface InteriorEnvBuild {
  /** Room visuals (walls, floor, board, decor). */
  group: Group;
  /** Hemisphere, ambient, key and zone-colour lights. */
  lights: Group;
  panel: Mesh;
  panelRect: PanelRect;
  dispose(): void;
}

export interface InteriorEnvOptions {
  assets: EnvAssets;
  zone: { readonly color: number; readonly prop: ZoneProp };
  quality: Quality;
  board: BoardSpec;
  /** Canvas texture of the board face. */
  boardTexture: Texture;
}

function glowTexture(): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 160;
  const g = c.getContext("2d");
  if (g) {
    g.shadowColor = "#fff";
    g.shadowBlur = 46;
    g.fillStyle = "#fff";
    g.fillRect(52, 36, 152, 88);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** Scales a plane's UVs so a texture tile covers `tile` metres. */
function metricUv(geo: PlaneGeometry, w: number, h: number, tile: number): void {
  // The kit's materials multiply by vertex colours (baked AO): give runtime planes plain white.
  const white = new Float32Array(geo.attributes.position!.count * 3).fill(1);
  geo.setAttribute("color", new BufferAttribute(white, 3));
  const uv = geo.attributes.uv!;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / tile, (uv.getY(i) * h) / tile);
}

/** Positions the frame so that its panel face is exactly the board rectangle. */
export function fitFrameToBoard(frame: Object3D, panel: Mesh, board: BoardSpec): PanelRect {
  frame.position.set(0, 0, 0);
  frame.scale.set(1, 1, 1);
  frame.updateMatrixWorld(true);
  const raw = new Box3().setFromObject(panel);
  const size = raw.getSize(new Vector3());
  frame.scale.set(board.w / size.x, board.h / size.y, 1);
  frame.updateMatrixWorld(true);
  const fit = new Box3().setFromObject(panel);
  const centre = fit.getCenter(new Vector3());
  frame.position.set(-centre.x, board.y - centre.y, board.z + PANEL_OFFSET - fit.max.z);
  frame.updateMatrixWorld(true);
  const done = new Box3().setFromObject(panel);
  const s = done.getSize(new Vector3());
  const c = done.getCenter(new Vector3());
  return { cx: c.x, cy: c.y, z: done.max.z, w: s.x, h: s.y };
}

export function buildInteriorEnv(o: InteriorEnvOptions): InteriorEnvBuild {
  const { assets, zone, quality, board } = o;
  const high = quality === "high";
  const group = new Group();
  group.name = "interior-env";
  const instanced: Group[] = [];
  const ownedMats: Material[] = [];
  const ownedGeos: { dispose(): void }[] = [];
  const ownedMeshes: InstancedMesh[] = [];
  const zoneColor = new Color(zone.color);

  const add = (name: string, at: readonly Placement[], shadows = false): Group => {
    const g = assets.instances(name, at, { shadows });
    instanced.push(g);
    group.add(g);
    return g;
  };
  const eachMesh = (g: Group, f: (m: InstancedMesh) => void) =>
    g.traverse((c) => {
      if ((c as InstancedMesh).isInstancedMesh) f(c as InstancedMesh);
    });
  const tint = (m: Material, apply: (c: MeshStandardMaterial) => void): Material => {
    const c = (m as MeshStandardMaterial).clone();
    apply(c);
    ownedMats.push(c);
    return c;
  };
  const instancedPlane = (
    geo: BufferGeometry,
    mat: Material,
    at: readonly Placement[],
    shadows: boolean,
  ) => {
    const im = new InstancedMesh(geo, mat, at.length);
    const m4 = new Matrix4();
    at.forEach((p, i) => im.setMatrixAt(i, placementMatrix(p, m4)));
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    im.receiveShadow = shadows;
    ownedMeshes.push(im);
    group.add(im);
    return im;
  };

  // Walls: modules of Kit_Wall4 (4 m, front +Z) with pilasters at the joints.
  const { halfWidth, zBack, zFront } = ROOM;
  const backModules = 6;
  const backW = (halfWidth * 2) / backModules;
  const wallZ = zBack - 0.16 - 0.14;
  const walls: Placement[] = [];
  const pilasters: Placement[] = [];
  for (let i = 0; i < backModules; i++) {
    walls.push({ x: -halfWidth + (i + 0.5) * backW, z: wallZ, scale: [backW / 4, 1, 1] });
  }
  for (let i = 0; i <= backModules; i++) {
    pilasters.push({ x: -halfWidth + i * backW, z: wallZ + 0.16 + 0.1 });
  }
  const sideModules = Math.round((zFront - zBack) / 4);
  const sideW = (zFront - zBack) / sideModules;
  for (const s of [-1, 1]) {
    for (let i = 0; i < sideModules; i++) {
      walls.push({
        x: s * (halfWidth + 0.16),
        z: zBack + (i + 0.5) * sideW,
        yaw: -s * (Math.PI / 2),
        scale: [sideW / 4, 1, 1],
      });
    }
    for (let i = 1; i <= sideModules; i++) {
      pilasters.push({
        x: s * (halfWidth - 0.1),
        z: zBack + i * sideW,
        yaw: -s * (Math.PI / 2),
      });
    }
  }
  add("Kit_Wall4", walls);
  add("Kit_Pilaster", pilasters);

  // Plaster band above the wall modules (the board stands taller than they do).
  const bandGeo = new PlaneGeometry(halfWidth * 2, BAND_TOP - WALL_H);
  metricUv(bandGeo, halfWidth * 2, BAND_TOP - WALL_H, 3);
  ownedGeos.push(bandGeo);
  const bandMat = tint(assets.material("M_Plaster"), (c) => {
    c.color = new Color(0xb4a994);
  });
  const band = new Mesh(bandGeo, bandMat);
  band.position.set(0, (BAND_TOP + WALL_H) / 2, zBack - 0.3);
  group.add(band);
  // The same band over the side walls, and a ceiling, so no dark void shows above the room.
  const sideBandGeo = new PlaneGeometry(zFront - zBack + 0.6, BAND_TOP - WALL_H);
  metricUv(sideBandGeo, zFront - zBack + 0.6, BAND_TOP - WALL_H, 3);
  ownedGeos.push(sideBandGeo);
  for (const s of [-1, 1]) {
    const side = new Mesh(sideBandGeo, bandMat);
    side.position.set(s * (halfWidth + 0.02), (BAND_TOP + WALL_H) / 2, (zBack + zFront) / 2 - 0.3);
    side.rotation.y = -s * (Math.PI / 2);
    group.add(side);
  }
  const ceilGeo = new PlaneGeometry(halfWidth * 2 + 8, zFront - zBack + 8);
  metricUv(ceilGeo, halfWidth * 2 + 8, zFront - zBack + 8, 3);
  ownedGeos.push(ceilGeo);
  const ceiling = new Mesh(ceilGeo, assets.material("M_Wood"));
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(0, BAND_TOP, (zBack + zFront) / 2);
  group.add(ceiling);
  // Coffered look: dark wood beams in a grid over the band (one instanced mesh).
  const beamGeo = new BoxGeometry(1, 1, 1);
  beamGeo.setAttribute(
    "color",
    new BufferAttribute(new Float32Array(beamGeo.attributes.position!.count * 3).fill(1), 3),
  );
  ownedGeos.push(beamGeo);
  const bandMid = (BAND_TOP + WALL_H) / 2;
  const beams: Placement[] = [];
  for (const y of [WALL_H + 0.35, bandMid + 0.5, BAND_TOP - 0.9]) {
    beams.push({ x: 0, y, z: zBack - 0.22, scale: [halfWidth * 2, 0.32, 0.22] });
    for (const s of [-1, 1])
      beams.push({
        x: s * (halfWidth - 0.05),
        y,
        z: (zBack + zFront) / 2 - 0.3,
        yaw: Math.PI / 2,
        scale: [zFront - zBack + 0.6, 0.32, 0.22],
      });
  }
  for (let i = 0; i <= backModules; i++)
    beams.push({
      x: -halfWidth + i * backW,
      y: bandMid,
      z: zBack - 0.22,
      scale: [0.3, BAND_TOP - WALL_H, 0.22],
    });
  for (const s of [-1, 1])
    for (let i = 0; i <= sideModules; i++)
      beams.push({
        x: s * (halfWidth - 0.05),
        y: bandMid,
        z: zBack + i * sideW - 0.3,
        yaw: Math.PI / 2,
        scale: [0.3, BAND_TOP - WALL_H, 0.22],
      });
  instancedPlane(beamGeo, assets.material("M_Wood"), beams, false);
  // Gilded cornice along the top of the band.
  const corniceGeo = new BoxGeometry(halfWidth * 2, 0.35, 0.35);
  corniceGeo.setAttribute(
    "color",
    new BufferAttribute(new Float32Array(corniceGeo.attributes.position!.count * 3).fill(1), 3),
  );
  ownedGeos.push(corniceGeo);
  const cornice = new Mesh(corniceGeo, assets.material("M_Gold"));
  cornice.position.set(0, BAND_TOP - 0.3, zBack - 0.1);
  group.add(cornice);

  // Floor.
  const plan = floorPlan(zone.prop);
  const floorW = halfWidth * 2;
  const floorD = zFront - zBack;
  const floorZ = (zFront + zBack) / 2;
  if (plan.kind === "checker") {
    const tile = 2;
    const geo = new PlaneGeometry(tile, tile);
    geo.rotateX(-Math.PI / 2);
    metricUv(geo, tile, tile, 4);
    ownedGeos.push(geo);
    const a: Placement[] = [];
    const b: Placement[] = [];
    const nx = floorW / tile;
    const nz = floorD / tile;
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < nz; j++)
        (((i + j) & 1) === 0 ? a : b).push({
          x: -halfWidth + (i + 0.5) * tile,
          z: zBack + (j + 0.5) * tile,
        });
    instancedPlane(geo, assets.material("M_Marble"), a, high);
    instancedPlane(geo, assets.material("M_Granite"), b, high);
  } else {
    const geo = new PlaneGeometry(floorW, floorD);
    geo.rotateX(-Math.PI / 2);
    metricUv(geo, floorW, floorD, plan.kind === "parquet" ? 3 : 4);
    ownedGeos.push(geo);
    const floor = new Mesh(
      geo,
      assets.material(plan.kind === "parquet" ? "M_Parquet" : "M_Marble"),
    );
    floor.position.z = floorZ;
    floor.receiveShadow = high;
    group.add(floor);
  }
  if (plan.carpet) {
    const rug = add("Kit_Carpet", [{ x: 0, z: 0.9, scale: [9, 1, 7.4] }]);
    const velvet = tint(assets.material("M_Velvet"), (c) => {
      c.color = zoneColor.clone().multiplyScalar(0.7);
    });
    eachMesh(rug, (m) => {
      if ((m.material as Material).name === "M_Velvet") m.material = velvet;
    });
  }

  // Electronic board: the kit frame, panel carrying the canvas texture (emissive, untouched by
  // tone mapping so the text stays crisp), and a soft glow in the zone's colour behind it.
  const frame = assets.piece("Kit_ScreenFrame");
  let panel: Mesh | undefined;
  frame.traverse((c) => {
    const m = c as Mesh;
    if (m.isMesh && (m.material as Material).name === "M_Screen") panel = m;
  });
  if (!panel) throw new Error("Kit_ScreenFrame has no M_Screen panel");
  const panelMat = new MeshBasicMaterial({ map: o.boardTexture, toneMapped: false });
  ownedMats.push(panelMat);
  panel.material = panelMat;
  const panelRect = fitFrameToBoard(frame, panel, board);
  group.add(frame);

  const glowTex = glowTexture();
  const glowMaterial = new MeshBasicMaterial({
    color: zoneColor,
    map: glowTex,
    transparent: true,
    opacity: 0.4,
    blending: AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const glow = new Mesh(new PlaneGeometry(board.w + 7, board.h + 5), glowMaterial);
  ownedMats.push(glowMaterial);
  ownedGeos.push(glow.geometry, glowTex);
  glow.position.set(0, board.y, zBack + 0.02);
  glow.renderOrder = -1;
  group.add(glow);

  // Decor.
  for (const item of decorPlan(zone.prop, quality)) {
    const g = add(item.piece, item.at, high);
    if (item.tint === "veil") {
      const veil = tint(assets.material("M_Veil"), (c) => {
        c.color = zoneColor.clone();
      });
      eachMesh(g, (m) => {
        if ((m.material as Material).name === "M_Veil") m.material = veil;
      });
    } else if (item.tint === "zone") {
      const cloth = new Map<Material, Material>();
      eachMesh(g, (m) => {
        const src = m.material as Material;
        let t = cloth.get(src);
        if (!t) {
          t = tint(src, (c) => {
            c.color = zoneColor.clone();
            c.side = DoubleSide;
          });
          cloth.set(src, t);
        }
        m.material = t;
      });
    }
  }

  // Lights: image-based lighting does the fill (set by the caller on `scene.environment`).
  const lights = new Group();
  lights.name = "interior-env-lights";
  const hemi = new HemisphereLight(0xfff0dc, 0x3a2c22, 0.5);
  const amb = new AmbientLight(0xffe8cc, 0.1);
  const sun = new DirectionalLight(0xffe0b4, 1.5);
  sun.position.set(4, 12, 6);
  sun.target.position.set(0, 0, -1);
  if (high) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 7, bottom: -7, near: 1, far: 30 });
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.03;
  }
  const accent = new PointLight(zone.color, 6, 14, 1.6);
  accent.position.set(0, 4, -2.5);
  lights.add(hemi, amb, sun, sun.target, accent);

  return {
    group,
    lights,
    panel,
    panelRect,
    dispose() {
      sun.shadow.dispose();
      instanced.forEach(disposeInstances);
      ownedMeshes.forEach((m) => m.dispose());
      ownedGeos.forEach((g) => g.dispose());
      ownedMats.forEach((m) => m.dispose());
      group.removeFromParent();
      lights.removeFromParent();
    },
  };
}
