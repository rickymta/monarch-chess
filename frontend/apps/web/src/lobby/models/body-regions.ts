import { BufferAttribute, BufferGeometry, type InterleavedBufferAttribute } from "three";

/**
 * Outfits cover parts of the body; the runtime drops body triangles that lie entirely inside the
 * covered regions (vertex attribute `_REGION`, which GLTFLoader exposes as `_region`).
 */

type Attr = BufferAttribute | InterleavedBufferAttribute;

export function regionAttribute(geo: BufferGeometry): Attr | undefined {
  return (geo.getAttribute("_region") ?? geo.getAttribute("region")) as Attr | undefined;
}

/** Keeps a triangle unless all three vertices are in `hidden`. */
export function filterIndex(
  index: ArrayLike<number>,
  regionOf: (vertex: number) => number,
  hidden: ReadonlySet<number>,
  vertexCount: number,
): Uint16Array | Uint32Array {
  const out: number[] = [];
  for (let i = 0; i + 2 < index.length; i += 3) {
    const a = index[i]!;
    const b = index[i + 1]!;
    const c = index[i + 2]!;
    if (hidden.has(regionOf(a)) && hidden.has(regionOf(b)) && hidden.has(regionOf(c))) continue;
    out.push(a, b, c);
  }
  return vertexCount > 65535 ? Uint32Array.from(out) : Uint16Array.from(out);
}

/** A geometry that shares vertex attributes with `src` but owns its index (and groups). */
export function shallowGeometryClone(src: BufferGeometry): BufferGeometry {
  const g = new BufferGeometry();
  g.name = src.name;
  for (const [name, attr] of Object.entries(src.attributes)) g.setAttribute(name, attr);
  g.morphAttributes = src.morphAttributes;
  g.morphTargetsRelative = src.morphTargetsRelative;
  // Own index attribute (same typed array) so disposing the clone cannot free the source's buffer.
  if (src.index) g.setIndex(new BufferAttribute(src.index.array, 1));
  src.groups.forEach((x) => g.addGroup(x.start, x.count, x.materialIndex));
  return g;
}

/** Applies hidden regions to one geometry, remembering the original index to restore it. */
/** Filtered indices per (source geometry, hidden-region key), shared by every character. */
const filterCache = new WeakMap<object, Map<string, Uint16Array | Uint32Array>>();

export class BodyRegionFilter {
  private readonly original: BufferAttribute | null;
  private readonly region: Attr | undefined;
  private current = "";
  private readonly owned = new Map<string, BufferAttribute>();

  /** `source` is the shared geometry `geo` was cloned from; it keys the filtered-index cache. */
  constructor(
    private readonly geo: BufferGeometry,
    private readonly source: object = geo,
  ) {
    this.original = geo.index;
    this.region = regionAttribute(geo);
  }

  /** True when the geometry has region data (otherwise `apply` does nothing). */
  get usable(): boolean {
    return !!this.region && this.geo.groups.length <= 1;
  }

  apply(hidden: ReadonlySet<number>): void {
    if (!this.usable) return;
    const key = [...hidden].sort((a, b) => a - b).join(",");
    if (key === this.current) return;
    this.current = key;
    const geo = this.geo;
    if (hidden.size === 0) {
      geo.setIndex(this.original);
      return;
    }
    let perKey = filterCache.get(this.source);
    if (!perKey) filterCache.set(this.source, (perKey = new Map()));
    let next = perKey.get(key);
    if (!next) {
      const region = this.region!;
      const count = region.count;
      const idx = this.original ? this.original.array : Array.from({ length: count }, (_, i) => i);
      next = filterIndex(idx, (v) => Math.round(region.getX(v)), hidden, count);
      perKey.set(key, next);
    }
    let attr = this.owned.get(key);
    if (!attr) this.owned.set(key, (attr = new BufferAttribute(next, 1)));
    geo.setIndex(attr);
    geo.clearGroups();
  }

  /** Frees this clone's own index buffers and detaches the shared vertex attributes. */
  dispose(): void {
    disposeShallowClone(this.geo, [this.original, ...this.owned.values()]);
    this.owned.clear();
  }
}

/**
 * Disposes a `shallowGeometryClone`: the vertex attributes belong to the source geometry (other
 * characters draw them), so they are detached first and only the clone's own indices are freed
 * (each is attached in turn, because `dispose` releases whatever index is current).
 */
export function disposeShallowClone(
  g: BufferGeometry,
  indices: ReadonlyArray<BufferAttribute | null> = [g.index],
): void {
  for (const name of Object.keys(g.attributes)) g.deleteAttribute(name);
  g.morphAttributes = {};
  for (const idx of indices) {
    if (!idx) continue;
    g.setIndex(idx);
    g.dispose();
  }
  g.dispose();
}
