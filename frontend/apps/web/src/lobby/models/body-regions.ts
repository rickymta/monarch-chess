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
  if (src.index) g.setIndex(src.index);
  src.groups.forEach((x) => g.addGroup(x.start, x.count, x.materialIndex));
  return g;
}

/** Applies hidden regions to one geometry, remembering the original index to restore it. */
export class BodyRegionFilter {
  private readonly original: BufferAttribute | null;
  private readonly region: Attr | undefined;
  private current = "";

  constructor(private readonly geo: BufferGeometry) {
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
    const region = this.region!;
    const count = region.count;
    const source = this.original ? this.original.array : Array.from({ length: count }, (_, i) => i);
    const next = filterIndex(source, (v) => Math.round(region.getX(v)), hidden, count);
    geo.setIndex(new BufferAttribute(next, 1));
    geo.clearGroups();
  }
}
