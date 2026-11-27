import type { Square } from "chess.js";
import {
  Box3,
  type BufferGeometry,
  Group,
  type Material,
  type Mesh,
  type Object3D,
  PropertyBinding,
  type Raycaster,
  type Texture,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { PieceCode } from "@/catalog/types";
import { PIECE_CODES } from "@/catalog/types";
import { baseOffset, diffPieces, setScale, squareToWorld } from "./geometry";

/** Loaded GLB scenes, one per URL, shared by every board on the page. Pieces are clones. */
const sceneCache = new Map<string, Promise<Group>>();

export function loadModel(url: string): Promise<Group> {
  let hit = sceneCache.get(url);
  if (!hit) {
    hit = new GLTFLoader().loadAsync(url).then((gltf) => {
      gltf.scene.updateMatrixWorld(true);
      return gltf.scene;
    });
    // Do not cache failures, so a later mount can retry.
    hit.catch(() => sceneCache.delete(url));
    sceneCache.set(url, hit);
  }
  return hit;
}

export type Templates = Partial<Record<PieceCode, Object3D>>;

/** GPU-backed objects a set of templates uses, so the renderer that drew them can release them. */
export interface PieceResources {
  /** Clones owned by these templates; dispose them with the templates. */
  materials: Material[];
  /** Shared with the cached GLB scene. Calling dispose() only frees GPU copies; the CPU data stays. */
  geometries: BufferGeometry[];
  /** Shared with the cached GLB scene, same as geometries. */
  textures: Texture[];
}

export interface PieceSet {
  templates: Templates;
  /** Requested codes whose node is not in the scene. */
  missing: PieceCode[];
  resources: PieceResources;
}

function findNode(scene: Object3D, name: string | undefined): Object3D | undefined {
  if (!name) return undefined;
  return (
    scene.getObjectByName(name) ?? scene.getObjectByName(PropertyBinding.sanitizeNodeName(name))
  );
}

/**
 * One normalised template per requested piece code: the named root node (with its own transform)
 * inside a wrapper that scales it and puts its base on y = 0. Nothing per-set is hardcoded:
 *
 * - The scale is one value per GLB, from the widest of all 12 manifest nodes (so white and black
 *   from the same file match, and pieces keep their designed proportions).
 * - The lift is per node, from that node's world-space bounding box.
 * - Mesh materials are cloned per build. three's renderer registers a dispose listener on every
 *   material it compiles; cloning keeps those listeners off the long-lived cached materials, so a
 *   disposed renderer is not kept alive by them. Geometry and textures stay shared.
 */
export function buildTemplates(
  scene: Object3D,
  nodes: Record<PieceCode, string>,
  codes: readonly PieceCode[],
): PieceSet {
  scene.updateMatrixWorld(true);
  const measured = new Map<PieceCode, { wrapper: Group; box: Box3 }>();
  for (const code of PIECE_CODES) {
    const src = findNode(scene, nodes[code]);
    if (!src) continue;
    const wrapper = new Group();
    wrapper.add(src.clone(true));
    wrapper.updateMatrixWorld(true);
    measured.set(code, { wrapper, box: new Box3().setFromObject(wrapper) });
  }
  const scale = setScale([...measured.values()].map((m) => m.box));

  const materials = new Map<Material, Material>();
  const geometries = new Set<BufferGeometry>();
  const textures = new Set<Texture>();
  const own = (m: Material): Material => {
    let clone = materials.get(m);
    if (!clone) {
      clone = m.clone();
      materials.set(m, clone);
      for (const v of Object.values(clone)) if ((v as Texture | null)?.isTexture) textures.add(v);
    }
    return clone;
  };

  const out: PieceSet = {
    templates: {},
    missing: [],
    resources: { materials: [], geometries: [], textures: [] },
  };
  for (const code of codes) {
    const hit = measured.get(code);
    if (!hit) {
      out.missing.push(code);
      continue;
    }
    const { wrapper, box } = hit;
    wrapper.scale.setScalar(scale);
    wrapper.position.y = baseOffset(box, scale);
    wrapper.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(own) : own(mesh.material);
      geometries.add(mesh.geometry);
    });
    out.templates[code] = wrapper;
  }
  out.resources = {
    materials: [...materials.values()],
    geometries: [...geometries],
    textures: [...textures],
  };
  return out;
}

/** Combines the white and black halves; shared resources are listed once. */
export function mergeSets(a: PieceSet, b: PieceSet): PieceSet {
  const uniq = <T>(x: T[], y: T[]) => [...new Set([...x, ...y])];
  return {
    templates: { ...a.templates, ...b.templates },
    missing: [...a.missing, ...b.missing],
    resources: {
      materials: uniq(a.resources.materials, b.resources.materials),
      geometries: uniq(a.resources.geometries, b.resources.geometries),
      textures: uniq(a.resources.textures, b.resources.textures),
    },
  };
}

export const WHITE_CODES = PIECE_CODES.filter((c) => c.startsWith("w"));
export const BLACK_CODES = PIECE_CODES.filter((c) => c.startsWith("b"));

const SLIDE_MS = 150;

interface Slide {
  obj: Object3D;
  from: { x: number; z: number };
  to: { x: number; z: number };
  start: number;
}

/**
 * The pieces on the board: one Object3D per occupied square. Position changes are applied as a
 * diff (moved pieces slide, captured ones are removed, new ones cloned). Clones share the cached
 * geometry and materials, so removing a piece never disposes GPU resources.
 */
export class PieceLayer {
  readonly group = new Group();
  private objects = new Map<Square, { code: PieceCode; obj: Object3D }>();
  private current = new Map<Square, PieceCode>();
  private templates: Templates = {};
  private slides: Slide[] = [];

  constructor(private animate: boolean) {}

  /** Replaces the piece models and rebuilds every piece. */
  setTemplates(templates: Templates) {
    this.templates = templates;
    this.slides = [];
    for (const { obj } of this.objects.values()) this.group.remove(obj);
    this.objects.clear();
    for (const [sq, code] of this.current) this.add(sq, code);
  }

  /** Applies a new position. Returns true when a slide animation started. */
  setPieces(next: ReadonlyMap<Square, PieceCode>, now: number): boolean {
    this.finishSlides();
    const diff = diffPieces(this.current, next);
    this.current = new Map(next);
    for (const { sq } of diff.removes) this.remove(sq);
    const moving = diff.moves.map((m) => ({ ...m, entry: this.objects.get(m.from) }));
    for (const m of moving) this.objects.delete(m.from);
    for (const m of moving) {
      if (!m.entry) {
        this.add(m.to, m.code);
        continue;
      }
      this.remove(m.to);
      this.objects.set(m.to, m.entry);
      const to = squareToWorld(m.to);
      if (this.animate) {
        this.slides.push({ obj: m.entry.obj, from: squareToWorld(m.from), to, start: now });
      } else {
        m.entry.obj.position.set(to.x, 0, to.z);
      }
    }
    for (const { sq, code } of diff.adds) {
      this.remove(sq);
      this.add(sq, code);
    }
    return this.slides.length > 0;
  }

  /** Advances slides; returns true while any is still running. */
  tick(now: number): boolean {
    this.slides = this.slides.filter((s) => {
      const t = Math.min(1, Math.max(0, (now - s.start) / SLIDE_MS));
      const e = t * (2 - t);
      s.obj.position.set(s.from.x + (s.to.x - s.from.x) * e, 0, s.from.z + (s.to.z - s.from.z) * e);
      return t < 1;
    });
    return this.slides.length > 0;
  }

  /** Square of the nearest piece the ray hits, if any. */
  squareOf(raycaster: Raycaster): Square | undefined {
    const hit = raycaster.intersectObjects(this.group.children, true)[0];
    if (!hit) return undefined;
    let o: Object3D | null = hit.object;
    while (o && o.parent !== this.group) o = o.parent;
    if (!o) return undefined;
    for (const [sq, entry] of this.objects) if (entry.obj === o) return sq;
    return undefined;
  }

  dispose() {
    this.slides = [];
    this.group.clear();
    this.objects.clear();
  }

  private finishSlides() {
    for (const s of this.slides) s.obj.position.set(s.to.x, 0, s.to.z);
    this.slides = [];
  }

  private add(sq: Square, code: PieceCode) {
    const template = this.templates[code];
    if (!template) return;
    const obj = new Group();
    obj.add(template.clone(true));
    const { x, z } = squareToWorld(sq);
    obj.position.set(x, 0, z);
    this.group.add(obj);
    this.objects.set(sq, { code, obj });
  }

  private remove(sq: Square) {
    const entry = this.objects.get(sq);
    if (!entry) return;
    this.group.remove(entry.obj);
    this.objects.delete(sq);
  }
}
