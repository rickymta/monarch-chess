import {
  Color,
  Group,
  InstancedMesh,
  type Material,
  Matrix4,
  type Mesh,
  type MeshStandardMaterial,
  type Object3D,
  PMREMGenerator,
  type Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { acquireGltf, release } from "../models/model-loader";

/**
 * Lobby environment assets (spec: docs/superpowers/specs/2026-11-27-lobby-environment-standard.md):
 * the architecture kit (`Kit_*` pieces + material library), decorative props (`Prop_*`) and the
 * image-based lighting. Files are cached and reference-counted by the shared glTF loader; every
 * `EnvAssets` must be disposed once.
 */

export const ENV_BASE = "/models/env/";
export type Quality = "low" | "high";

export const KIT_MATERIALS = [
  "M_Marble",
  "M_Granite",
  "M_Parquet",
  "M_Wood",
  "M_Velvet",
  "M_Plaster",
  "M_Gold",
  "M_Glass",
  "M_Screen",
  "M_Veil",
] as const;
export type KitMaterial = (typeof KIT_MATERIALS)[number];

export function envUrl(file: "kit" | "props", quality: Quality): string {
  return `${ENV_BASE}${file}${quality === "low" ? ".lod1" : ""}.glb`;
}

/** One placed copy: position, yaw (radians about +Y) and uniform or per-axis scale. */
export interface Placement {
  x: number;
  y?: number;
  z: number;
  yaw?: number;
  scale?: number | [number, number, number];
}

export interface EnvAssets {
  /** A deep clone of a `Kit_*` / `Prop_*` node (materials shared; do not dispose them). */
  piece(name: string): Object3D;
  /**
   * All placements of one piece as InstancedMeshes (one per primitive / material). The group's
   * meshes share the cached geometry; dispose the group with `disposeInstances`.
   */
  instances(name: string, at: readonly Placement[], opts?: { shadows?: boolean }): Group;
  /** A shared library material (kit); `tinted` returns a per-caller clone with a colour. */
  material(name: KitMaterial): MeshStandardMaterial;
  tinted(name: KitMaterial, color: number | string): MeshStandardMaterial;
  /** Names available. */
  readonly kitNames: readonly string[];
  readonly propNames: readonly string[];
  dispose(): void;
}

function findNode(gltf: GLTF, name: string): Object3D | undefined {
  return gltf.scene.getObjectByName(name);
}

function meshesOf(root: Object3D): Mesh[] {
  const out: Mesh[] = [];
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    if ((o as Mesh).isMesh) out.push(o as Mesh);
  });
  return out;
}

const tmp = new Matrix4();
export function placementMatrix(p: Placement, out = new Matrix4()): Matrix4 {
  const s = p.scale ?? 1;
  const [sx, sy, sz] = typeof s === "number" ? [s, s, s] : s;
  const c = Math.cos(p.yaw ?? 0);
  const n = Math.sin(p.yaw ?? 0);
  // Rotation about Y then translation, with scale.
  return out.set(c * sx, 0, n * sz, p.x, 0, sy, 0, p.y ?? 0, -n * sx, 0, c * sz, p.z, 0, 0, 0, 1);
}

/** Frees InstancedMeshes made by `instances` (their geometry/material belong to the cache). */
export function disposeInstances(group: Group): void {
  group.traverse((o) => {
    if ((o as InstancedMesh).isInstancedMesh) (o as InstancedMesh).dispose();
  });
  group.removeFromParent();
}

/** Loads the kit and props for this quality. Rejects if either file fails. */
export async function loadEnvAssets(quality: Quality): Promise<EnvAssets> {
  const kitUrl = envUrl("kit", quality);
  const propsUrl = envUrl("props", quality);
  // acquireGltf releases its own reference on failure; release only the ones that succeeded.
  const [k, p] = await Promise.allSettled([acquireGltf(kitUrl), acquireGltf(propsUrl)]);
  if (k.status === "rejected" || p.status === "rejected") {
    if (k.status === "fulfilled") release(kitUrl);
    if (p.status === "fulfilled") release(propsUrl);
    throw k.status === "rejected" ? k.reason : (p as PromiseRejectedResult).reason;
  }
  const kit = k.value;
  const props = p.value;
  const library = new Map<string, MeshStandardMaterial>();
  kit.scene.traverse((o) => {
    const m = (o as Mesh).material as MeshStandardMaterial | undefined;
    if (m && !Array.isArray(m) && m.name) library.set(m.name, m);
  });
  const clones: Material[] = [];
  const names = (gltf: GLTF, prefix: string) =>
    gltf.scene.children
      .map((c) => c.name)
      .filter((n) => n.startsWith(prefix) && n !== "Kit__MaterialLibrary");
  let disposed = false;

  const material = (name: KitMaterial): MeshStandardMaterial => {
    const m = library.get(name);
    if (!m) throw new Error(`kit material ${name} not found`);
    return m;
  };

  const source = (name: string) => {
    const node = findNode(kit, name) ?? findNode(props, name);
    if (!node) throw new Error(`env piece ${name} not found`);
    return node;
  };

  return {
    kitNames: names(kit, "Kit_"),
    propNames: names(props, "Prop_"),
    piece(name) {
      const node = source(name).clone(true);
      node.position.set(0, 0, 0);
      node.rotation.set(0, 0, 0);
      node.scale.set(1, 1, 1);
      return node;
    },
    instances(name, at, opts = {}) {
      const node = source(name);
      const group = new Group();
      group.name = `${name}×${at.length}`;
      node.updateWorldMatrix(true, true);
      const rootInv = new Matrix4().copy(node.matrixWorld).invert();
      for (const mesh of meshesOf(node)) {
        const local = new Matrix4().multiplyMatrices(rootInv, mesh.matrixWorld);
        const im = new InstancedMesh(mesh.geometry, mesh.material, at.length);
        im.name = mesh.name;
        at.forEach((p, i) => im.setMatrixAt(i, placementMatrix(p, tmp).multiply(local)));
        im.instanceMatrix.needsUpdate = true;
        im.computeBoundingSphere();
        im.castShadow = opts.shadows ?? false;
        im.receiveShadow = opts.shadows ?? false;
        group.add(im);
      }
      return group;
    },
    material,
    tinted(name, color) {
      const m = material(name).clone();
      m.color = new Color(color);
      clones.push(m);
      return m;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clones.forEach((m) => m.dispose());
      release(kitUrl);
      release(propsUrl);
    },
  };
}

/**
 * Image-based lighting for the scene: the hall HDRI on `high` (PMREM), three's procedural
 * RoomEnvironment on `low` (no download). The caller owns the returned texture.
 */
export async function loadEnvironmentMap(
  renderer: WebGLRenderer,
  quality: Quality,
  alive: () => boolean = () => true,
): Promise<WebGLRenderTarget | undefined> {
  let source: Texture | undefined;
  let room: Object3D | undefined;
  if (quality === "high") {
    const { HDRLoader } = await import("three/addons/loaders/HDRLoader.js");
    source = await new HDRLoader().loadAsync(`${ENV_BASE}hall.hdr`);
  } else {
    const { RoomEnvironment } = await import("three/addons/environments/RoomEnvironment.js");
    room = new RoomEnvironment();
  }
  try {
    // The last user may have gone while the file loaded: skip the PMREM work then.
    if (!alive()) return undefined;
    const pmrem = new PMREMGenerator(renderer);
    try {
      return source ? pmrem.fromEquirectangular(source) : pmrem.fromScene(room as never, 0.04);
    } finally {
      pmrem.dispose();
    }
  } finally {
    source?.dispose();
    room?.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        (m.material as Material).dispose();
      }
    });
  }
}

interface EnvMapEntry {
  quality: Quality;
  target: Promise<WebGLRenderTarget | undefined>;
  refs: number;
}
const envMaps = new WeakMap<WebGLRenderer, EnvMapEntry>();

/**
 * Shared IBL per renderer (the hall and the zone interiors draw with the same renderer): the first
 * caller loads it, later callers reuse it; `releaseEnvironmentMap` frees it (render target
 * included) with the last user. Rejects if the map could not be made.
 */
export function acquireEnvironmentMap(renderer: WebGLRenderer, quality: Quality): Promise<Texture> {
  let e = envMaps.get(renderer);
  if (!e || e.quality !== quality) {
    const entry: EnvMapEntry = { quality, target: Promise.resolve(undefined), refs: 0 };
    entry.target = loadEnvironmentMap(renderer, quality, () => entry.refs > 0);
    e = entry;
    envMaps.set(renderer, e);
  }
  e.refs++;
  return e.target.then((rt) => {
    if (!rt) throw new Error("environment map released before it was ready");
    return rt.texture;
  });
}

export function releaseEnvironmentMap(renderer: WebGLRenderer): void {
  const e = envMaps.get(renderer);
  if (!e) return;
  e.refs--;
  if (e.refs > 0) return;
  envMaps.delete(renderer);
  void e.target.then(
    (rt) => rt?.dispose(),
    () => undefined,
  );
}
