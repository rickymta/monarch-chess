import { BufferAttribute, BufferGeometry } from "three";
import { expect, it } from "vitest";
import { BodyRegionFilter, filterIndex, shallowGeometryClone } from "./body-regions";

function geo(indexed: boolean) {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(18), 3));
  g.setAttribute("_region", new BufferAttribute(new Uint8Array([2, 2, 2, 0, 0, 2]), 1));
  if (indexed) g.setIndex([0, 1, 2, 3, 4, 5]);
  return g;
}

it("filterIndex keeps a triangle unless all vertices are hidden", () => {
  const region = [2, 2, 2, 0, 0, 2];
  const out = filterIndex([0, 1, 2, 3, 4, 5], (v) => region[v]!, new Set([2]), 6);
  // First triangle fully hidden; second has a vertex in region 0.
  expect(Array.from(out)).toEqual([3, 4, 5]);
  expect(Array.from(filterIndex([0, 1, 2], (v) => region[v]!, new Set(), 6))).toEqual([0, 1, 2]);
});

it("filters and restores an indexed geometry", () => {
  const g = geo(true);
  const f = new BodyRegionFilter(g);
  f.apply(new Set([2]));
  expect(g.index!.count).toBe(3);
  f.apply(new Set([0, 2]));
  expect(g.index!.count).toBe(0);
  f.apply(new Set());
  expect(g.index!.count).toBe(6);
});

it("generates an index for a non-indexed geometry and restores to none", () => {
  const g = geo(false);
  const f = new BodyRegionFilter(g);
  f.apply(new Set([2]));
  expect(Array.from(g.index!.array)).toEqual([3, 4, 5]);
  f.apply(new Set());
  expect(g.index).toBeNull();
});

it("ignores geometries without region data", () => {
  const g = geo(true);
  g.deleteAttribute("_region");
  const f = new BodyRegionFilter(g);
  expect(f.usable).toBe(false);
  f.apply(new Set([2]));
  expect(g.index!.count).toBe(6);
});

it("shallowGeometryClone shares attributes but not the index", () => {
  const src = geo(true);
  const c = shallowGeometryClone(src);
  expect(c.getAttribute("position")).toBe(src.getAttribute("position"));
  c.setIndex([0, 1, 2]);
  expect(src.index!.count).toBe(6);
});

it("disposing a filtered clone detaches the shared attributes and keeps the source intact", () => {
  const src = geo(true);
  const clone = shallowGeometryClone(src);
  const f = new BodyRegionFilter(clone, src);
  f.apply(new Set([2]));
  const pos = src.getAttribute("position");
  expect(clone.index).not.toBe(src.index);
  const disposed: BufferAttribute[] = [];
  clone.addEventListener("dispose", () => disposed.push(clone.index!));
  f.dispose();
  expect(Object.keys(clone.attributes)).toHaveLength(0);
  expect(src.getAttribute("position")).toBe(pos);
  expect(src.index!.count).toBe(6);
  expect(disposed.length).toBeGreaterThan(0);
  expect(disposed.every((a) => a !== src.index)).toBe(true);
});
