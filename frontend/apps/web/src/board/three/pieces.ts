import type { Square } from "chess.js";
import { Box3, Group, type Mesh, type Object3D, PropertyBinding, type Raycaster } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { PieceCode } from "@/catalog/types";
import { PIECE_CODES } from "@/catalog/types";
import { diffPieces, fitScale, squareToWorld } from "./geometry";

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

/**
 * One normalised template per piece code: the named root node (with its own transform) inside a
 * wrapper that scales its footprint into a square and puts its base on y = 0. Nothing per-set is
 * hardcoded: the sizes come from each node's world-space bounding box.
 */
export function buildTemplates(
  scene: Object3D,
  nodes: Record<PieceCode, string>,
  codes: readonly PieceCode[],
): Templates {
  const out: Templates = {};
  for (const code of codes) {
    const name = nodes[code];
    if (!name) continue;
    const src =
      scene.getObjectByName(name) ?? scene.getObjectByName(PropertyBinding.sanitizeNodeName(name));
    if (!src) continue;
    const node = src.clone(true);
    const wrapper = new Group();
    wrapper.add(node);
    wrapper.updateMatrixWorld(true);
    const { scale, yOffset } = fitScale(new Box3().setFromObject(node));
    wrapper.scale.setScalar(scale);
    wrapper.position.y = yOffset;
    wrapper.traverse((o) => {
      if ((o as Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    out[code] = wrapper;
  }
  return out;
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
      const t = Math.min(1, (now - s.start) / SLIDE_MS);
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
