import type { Document, Material, Node, Primitive, Skin } from "@gltf-transform/core";

/** Plain arrays of a skinned triangle mesh in bind space (4 influences per vertex). */
export interface MeshData {
  pos: Float32Array<ArrayBuffer>;
  nrm: Float32Array<ArrayBuffer>;
  uv: Float32Array<ArrayBuffer>;
  joints: Uint16Array<ArrayBuffer>;
  weights: Float32Array<ArrayBuffer>;
  index: Uint32Array<ArrayBuffer>;
  /** Optional per-vertex body region (written as `_REGION`). */
  region?: Uint8Array<ArrayBuffer>;
}

export function vertexCount(m: MeshData): number {
  return m.pos.length / 3;
}

export function triCount(m: MeshData): number {
  return m.index.length / 3;
}

function floats(
  prim: Primitive,
  semantic: string,
  size: number,
  n: number,
): Float32Array<ArrayBuffer> {
  const acc = prim.getAttribute(semantic);
  const out = new Float32Array(n * size);
  if (!acc) return out;
  const el: number[] = [];
  for (let i = 0; i < n; i++) {
    acc.getElement(i, el);
    for (let k = 0; k < size; k++) out[i * size + k] = el[k] ?? 0;
  }
  return out;
}

export function readPrimitive(prim: Primitive): MeshData {
  const n = prim.getAttribute("POSITION")!.getCount();
  const idxAcc = prim.getIndices();
  const index = new Uint32Array(idxAcc ? idxAcc.getCount() : n);
  if (idxAcc) for (let i = 0; i < index.length; i++) index[i] = idxAcc.getScalar(i);
  else for (let i = 0; i < n; i++) index[i] = i;
  const jf = floats(prim, "JOINTS_0", 4, n);
  const joints = new Uint16Array(jf.length);
  for (let i = 0; i < jf.length; i++) joints[i] = Math.round(jf[i]!);
  const weights = floats(prim, "WEIGHTS_0", 4, n);
  normaliseWeights(weights);
  return {
    pos: floats(prim, "POSITION", 3, n),
    nrm: floats(prim, "NORMAL", 3, n),
    uv: floats(prim, "TEXCOORD_0", 2, n),
    joints,
    weights,
    index,
  };
}

export function normaliseWeights(w: Float32Array): void {
  for (let i = 0; i < w.length; i += 4) {
    const s = w[i]! + w[i + 1]! + w[i + 2]! + w[i + 3]!;
    if (s > 0) for (let k = 0; k < 4; k++) w[i + k]! /= s;
    else w[i] = 1;
  }
}

/** Writes `m` as a new skinned mesh node under `parent`, bound to `skin`. */
export function addSkinnedMesh(
  doc: Document,
  opts: {
    name: string;
    data: MeshData;
    material: Material;
    skin: Skin;
    parent: Node;
    extras?: Record<string, unknown>;
  },
): Node {
  const { data } = opts;
  const buffer = doc.getRoot().listBuffers()[0]!;
  const acc = (
    arr:
      | Float32Array<ArrayBuffer>
      | Uint16Array<ArrayBuffer>
      | Uint32Array<ArrayBuffer>
      | Uint8Array<ArrayBuffer>,
    type: "VEC2" | "VEC3" | "VEC4" | "SCALAR",
  ) => doc.createAccessor().setArray(arr).setType(type).setBuffer(buffer);
  const prim = doc
    .createPrimitive()
    .setAttribute("POSITION", acc(data.pos, "VEC3"))
    .setAttribute("NORMAL", acc(data.nrm, "VEC3"))
    .setAttribute("TEXCOORD_0", acc(data.uv, "VEC2"))
    .setAttribute("JOINTS_0", acc(data.joints, "VEC4"))
    .setAttribute("WEIGHTS_0", acc(data.weights, "VEC4"))
    .setIndices(acc(data.index, "SCALAR"))
    .setMaterial(opts.material);
  if (data.region) prim.setAttribute("_REGION", acc(data.region, "SCALAR"));
  const mesh = doc.createMesh(opts.name).addPrimitive(prim);
  const node = doc.createNode(opts.name).setMesh(mesh).setSkin(opts.skin);
  if (opts.extras) node.setExtras(opts.extras);
  opts.parent.addChild(node);
  return node;
}

/** Concatenates meshes (attributes and indices). */
export function concat(parts: MeshData[]): MeshData {
  const nv = parts.reduce((s, p) => s + vertexCount(p), 0);
  const ni = parts.reduce((s, p) => s + p.index.length, 0);
  const out: MeshData = {
    pos: new Float32Array(nv * 3),
    nrm: new Float32Array(nv * 3),
    uv: new Float32Array(nv * 2),
    joints: new Uint16Array(nv * 4),
    weights: new Float32Array(nv * 4),
    index: new Uint32Array(ni),
  };
  let v = 0;
  let i = 0;
  for (const p of parts) {
    out.pos.set(p.pos, v * 3);
    out.nrm.set(p.nrm, v * 3);
    out.uv.set(p.uv, v * 2);
    out.joints.set(p.joints, v * 4);
    out.weights.set(p.weights, v * 4);
    for (let k = 0; k < p.index.length; k++) out.index[i + k] = p.index[k]! + v;
    v += vertexCount(p);
    i += p.index.length;
  }
  return out;
}

/** Recomputes smooth vertex normals; vertices sharing a position (UV seams) share the normal. */
export function computeNormals(m: MeshData): void {
  const n = vertexCount(m);
  const key = new Map<string, number>();
  const canon = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(m.pos[i * 3]! * 1e5)},${Math.round(m.pos[i * 3 + 1]! * 1e5)},${Math.round(m.pos[i * 3 + 2]! * 1e5)}`;
    let c = key.get(k);
    if (c === undefined) key.set(k, (c = i));
    canon[i] = c;
  }
  const acc = new Float32Array(n * 3);
  for (let t = 0; t < m.index.length; t += 3) {
    const a = m.index[t]!;
    const b = m.index[t + 1]!;
    const c = m.index[t + 2]!;
    const ax = m.pos[a * 3]!,
      ay = m.pos[a * 3 + 1]!,
      az = m.pos[a * 3 + 2]!;
    const e1x = m.pos[b * 3]! - ax,
      e1y = m.pos[b * 3 + 1]! - ay,
      e1z = m.pos[b * 3 + 2]! - az;
    const e2x = m.pos[c * 3]! - ax,
      e2y = m.pos[c * 3 + 1]! - ay,
      e2z = m.pos[c * 3 + 2]! - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    for (const v of [a, b, c]) {
      const k = canon[v]!;
      acc[k * 3]! += nx;
      acc[k * 3 + 1]! += ny;
      acc[k * 3 + 2]! += nz;
    }
  }
  for (let i = 0; i < n; i++) {
    const k = canon[i]!;
    const x = acc[k * 3]!,
      y = acc[k * 3 + 1]!,
      z = acc[k * 3 + 2]!;
    const l = Math.hypot(x, y, z) || 1;
    m.nrm[i * 3] = x / l;
    m.nrm[i * 3 + 1] = y / l;
    m.nrm[i * 3 + 2] = z / l;
  }
}

/** Sets 4-influence skin data for vertex `v` from a sparse joint→weight map. */
export function setWeights(m: MeshData, v: number, w: Map<number, number>): void {
  const top = [...w.entries()]
    .filter(([, x]) => x > 1e-4)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
  const s = top.reduce((acc, [, x]) => acc + x, 0) || 1;
  for (let k = 0; k < 4; k++) {
    const e = top[k];
    m.joints[v * 4 + k] = e ? e[0] : 0;
    m.weights[v * 4 + k] = e ? e[1] / s : 0;
  }
}
