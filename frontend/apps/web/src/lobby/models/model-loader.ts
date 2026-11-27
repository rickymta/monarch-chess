import type { Group, Material, Mesh, Texture } from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";

/**
 * Cached glTF loading for the lobby characters. One promise per URL (a failed load is dropped so
 * it can be retried) and a reference count so the shared geometry / textures are freed only when
 * the last character using a file is disposed.
 */

type LoadFn = (url: string) => Promise<GLTF>;

const cache = new Map<string, Promise<GLTF>>();
const refs = new Map<string, number>();
let loader: GLTFLoader | undefined;
let override: LoadFn | undefined;

async function defaultLoad(url: string): Promise<GLTF> {
  if (!loader) {
    const { MeshoptDecoder } = await import("three/addons/libs/meshopt_decoder.module.js");
    loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
  }
  return loader.loadAsync(url);
}

/** Replaces the network loader (tests). Pass `undefined` to restore it. Clears the cache. */
export function setGltfLoaderForTests(fn: LoadFn | undefined): void {
  override = fn;
  clearGltfCache();
}

export function clearGltfCache(): void {
  cache.clear();
  refs.clear();
}

export function loadGltf(url: string): Promise<GLTF> {
  let hit = cache.get(url);
  if (!hit) {
    hit = (override ?? defaultLoad)(url);
    // Do not cache failures, so a later call can retry.
    const p = hit;
    p.catch(() => {
      if (cache.get(url) === p) cache.delete(url);
    });
    cache.set(url, hit);
  }
  return hit;
}

export function refCount(url: string): number {
  return refs.get(url) ?? 0;
}

export function retain(url: string): void {
  refs.set(url, refCount(url) + 1);
}

/** Drops one reference; at zero the cached glTF and its GPU resources are disposed. */
export function release(url: string): void {
  const n = refCount(url) - 1;
  if (n > 0) {
    refs.set(url, n);
    return;
  }
  refs.delete(url);
  const p = cache.get(url);
  cache.delete(url);
  void p?.then(disposeGltf, () => undefined);
}

/** `loadGltf` plus `retain`, taken up front so a concurrent `release` cannot free it. */
export async function acquireGltf(url: string): Promise<GLTF> {
  retain(url);
  try {
    return await loadGltf(url);
  } catch (e) {
    release(url);
    throw e;
  }
}

export function cloneCharacterScene(gltf: GLTF): Group {
  return cloneSkinned(gltf.scene) as Group;
}

function disposeMaterial(m: Material): void {
  for (const v of Object.values(m)) {
    if (v && (v as Texture).isTexture) (v as Texture).dispose();
  }
  m.dispose();
}

export function disposeGltf(gltf: GLTF): void {
  gltf.scene.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    mats.forEach(disposeMaterial);
  });
}
