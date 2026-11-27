import type { Body } from "./body-model.ts";
import { computeNormals, type MeshData } from "./mesh-data.ts";

/**
 * "Shell" garments: a copy of the body surface over a vertex selection, pushed out along the
 * normal, Taubin-smoothed so anatomy (abs, toes) disappears under cloth, clipped along a smooth
 * signed field (clean hems instead of jagged triangle edges), with a thick hem on every open
 * edge. Skin weights are copied (and interpolated on clipped edges), so the cloth deforms
 * exactly like the skin under it.
 */

export interface ShellOptions {
  /** Candidate vertices (canonical); a triangle is a candidate when all 3 pass. */
  select: (v: number) => boolean;
  /**
   * Signed field in metres over the body (canonical vertices): the garment keeps f ≥ 0 and is
   * clipped exactly along f = 0. Omit to keep every candidate triangle.
   */
  cut?: (v: number) => number;
  /** Offset from the skin in metres (may vary per vertex). */
  thickness: number | ((v: number) => number);
  /** Taubin iterations (0 = keep the body's shape). */
  smooth: number;
  /** Extra puff near the hem (rolled hem / cuff): width (m) and height (m). */
  cuff?: { width: number; height: number };
  /** Depth of the inward hem strip on open edges (m); 0 = none. */
  hem: number;
  /** Optional post-process on final positions (e.g. flatten soles). */
  post?: (p: Float32Array, v: number) => void;
}

export interface Shell {
  mesh: MeshData;
}

type V3 = [number, number, number];

export function buildShell(body: Body, o: ShellOptions): Shell {
  const bm = body.mesh;
  const n = bm.pos.length / 3;
  const canon = body.canon;
  const passC = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (canon[i] === i && o.select(i)) passC[i] = 1;
  const pass = (v: number) => passC[canon[v]!] === 1;

  const tris: number[] = [];
  for (let t = 0; t < bm.index.length; t += 3) {
    const a = bm.index[t]!,
      b = bm.index[t + 1]!,
      c = bm.index[t + 2]!;
    if (pass(a) && pass(b) && pass(c)) tris.push(a, b, c);
  }
  const used = new Set<number>();
  for (const v of tris) used.add(canon[v]!);

  // Candidate boundary (pinned during smoothing).
  const edgeCount = new Map<string, number>();
  const ek = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  for (let t = 0; t < tris.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const k = ek(canon[tris[t + e]!]!, canon[tris[t + ((e + 1) % 3)]!]!);
      edgeCount.set(k, (edgeCount.get(k) ?? 0) + 1);
    }
  const pinned = new Set<number>();
  for (const [k, c] of edgeCount) if (c === 1) k.split("_").forEach((x) => pinned.add(Number(x)));

  const F = new Map<number, number>();
  for (const v of used) F.set(v, o.cut ? o.cut(v) : 1);

  // Distance to the hem: Dijkstra from the candidate boundary, combined with the cut field.
  const dist = new Map<number, number>();
  {
    const q: [number, number][] = [...pinned].map((v) => [v, 0]);
    for (const v of pinned) dist.set(v, 0);
    while (q.length) {
      q.sort((x, y) => y[1] - x[1]);
      const [v, d] = q.pop()!;
      if (d > (dist.get(v) ?? Infinity) || d > 0.1) continue;
      for (const w of body.nbr[v]!) {
        if (!used.has(w)) continue;
        const l = Math.hypot(
          bm.pos[v * 3]! - bm.pos[w * 3]!,
          bm.pos[v * 3 + 1]! - bm.pos[w * 3 + 1]!,
          bm.pos[v * 3 + 2]! - bm.pos[w * 3 + 2]!,
        );
        if (d + l < (dist.get(w) ?? Infinity)) {
          dist.set(w, d + l);
          q.push([w, d + l]);
        }
      }
    }
  }
  const hemDist = (v: number) => Math.min(dist.get(v) ?? Infinity, Math.max(0, F.get(v)!));
  const thick = (v: number) => (typeof o.thickness === "number" ? o.thickness : o.thickness(v));

  const P = new Map<number, V3>();
  for (const v of used) {
    let off = thick(v);
    if (o.cuff) {
      const d = hemDist(v);
      if (d < o.cuff.width) off += o.cuff.height * Math.sqrt(1 - d / o.cuff.width);
    }
    P.set(v, [
      bm.pos[v * 3]! + body.normal[v * 3]! * off,
      bm.pos[v * 3 + 1]! + body.normal[v * 3 + 1]! * off,
      bm.pos[v * 3 + 2]! + body.normal[v * 3 + 2]! * off,
    ]);
  }

  const step = (k: number) => {
    const next = new Map<number, V3>();
    for (const v of used) {
      const p = P.get(v)!;
      if (pinned.has(v)) {
        next.set(v, p);
        continue;
      }
      let sx = 0,
        sy = 0,
        sz = 0,
        c = 0;
      for (const w of body.nbr[v]!) {
        const q = P.get(w);
        if (!q) continue;
        sx += q[0];
        sy += q[1];
        sz += q[2];
        c++;
      }
      if (!c) {
        next.set(v, p);
        continue;
      }
      // Move only along the skin normal: bumps (muscles, toes) flatten without the surface
      // sliding sideways, so cuts defined on the body stay clean on the cloth.
      const kk = k * Math.min(1, (dist.get(v) ?? 1) / 0.02);
      const nx = body.normal[v * 3]!,
        ny = body.normal[v * 3 + 1]!,
        nz = body.normal[v * 3 + 2]!;
      const d = ((sx / c - p[0]) * nx + (sy / c - p[1]) * ny + (sz / c - p[2]) * nz) * kk;
      next.set(v, [p[0] + d * nx, p[1] + d * ny, p[2] + d * nz]);
    }
    for (const [v, p] of next) P.set(v, p);
  };
  for (let i = 0; i < o.smooth; i++) {
    step(0.6);
    step(-0.63);
  }
  for (const v of used) {
    const p = P.get(v)!;
    const nx = body.normal[v * 3]!,
      ny = body.normal[v * 3 + 1]!,
      nz = body.normal[v * 3 + 2]!;
    const d =
      (p[0] - bm.pos[v * 3]!) * nx +
      (p[1] - bm.pos[v * 3 + 1]!) * ny +
      (p[2] - bm.pos[v * 3 + 2]!) * nz;
    const min = thick(v) * 0.6;
    if (d < min) P.set(v, [p[0] + nx * (min - d), p[1] + ny * (min - d), p[2] + nz * (min - d)]);
  }

  // ---- Clip along f = 0 --------------------------------------------------------------------
  interface OutV {
    p: V3;
    nrm: V3;
    uv: [number, number];
    w: Map<number, number>;
  }
  const verts: OutV[] = [];
  const vKey = new Map<string, number>();
  const fromBody = (v: number): number => {
    const k = `v${v}`;
    let i = vKey.get(k);
    if (i === undefined) {
      const c = canon[v]!;
      const w = new Map<number, number>();
      for (let q = 0; q < 4; q++) {
        const ww = bm.weights[v * 4 + q]!;
        if (ww > 0) w.set(bm.joints[v * 4 + q]!, (w.get(bm.joints[v * 4 + q]!) ?? 0) + ww);
      }
      i = verts.length;
      verts.push({
        p: P.get(c)!,
        nrm: [body.normal[c * 3]!, body.normal[c * 3 + 1]!, body.normal[c * 3 + 2]!],
        uv: [bm.uv[v * 2]!, bm.uv[v * 2 + 1]!],
        w,
      });
      vKey.set(k, i);
    }
    return i;
  };
  const onEdge = (a: number, b: number): number => {
    const k = a < b ? `e${a}_${b}` : `e${b}_${a}`;
    let i = vKey.get(k);
    if (i === undefined) {
      const fa = F.get(canon[a]!)!,
        fb = F.get(canon[b]!)!;
      const t = fa / (fa - fb);
      const A = verts[fromBody(a)]!,
        B = verts[fromBody(b)]!;
      const lerp = (x: number, y: number) => x + (y - x) * t;
      const w = new Map<number, number>();
      for (const [j, x] of A.w) w.set(j, (w.get(j) ?? 0) + x * (1 - t));
      for (const [j, x] of B.w) w.set(j, (w.get(j) ?? 0) + x * t);
      i = verts.length;
      verts.push({
        p: [lerp(A.p[0], B.p[0]), lerp(A.p[1], B.p[1]), lerp(A.p[2], B.p[2])],
        nrm: [lerp(A.nrm[0], B.nrm[0]), lerp(A.nrm[1], B.nrm[1]), lerp(A.nrm[2], B.nrm[2])],
        uv: [lerp(A.uv[0], B.uv[0]), lerp(A.uv[1], B.uv[1])],
        w,
      });
      vKey.set(k, i);
    }
    return i;
  };
  const out: number[] = [];
  for (let t = 0; t < tris.length; t += 3) {
    const tri = [tris[t]!, tris[t + 1]!, tris[t + 2]!];
    const f = tri.map((v) => F.get(canon[v]!)!);
    if (f.every((x) => x >= 0)) {
      out.push(...tri.map(fromBody));
      continue;
    }
    if (f.every((x) => x < 0)) continue;
    const poly: number[] = [];
    for (let e = 0; e < 3; e++) {
      const a = tri[e]!,
        b = tri[(e + 1) % 3]!;
      const fa = f[e]!,
        fb = f[(e + 1) % 3]!;
      if (fa >= 0) poly.push(fromBody(a));
      if (fa >= 0 !== fb >= 0) poly.push(onEdge(a, b));
    }
    for (let k = 1; k + 1 < poly.length; k++) out.push(poly[0]!, poly[k]!, poly[k + 1]!);
  }

  // ---- Hem on open edges of the clipped surface ---------------------------------------------
  const pkey = (i: number) => {
    const p = verts[i]!.p;
    return `${Math.round(p[0] * 1e5)},${Math.round(p[1] * 1e5)},${Math.round(p[2] * 1e5)}`;
  };
  const pc = new Map<string, number>();
  const pcan = (i: number) => {
    const k = pkey(i);
    let c = pc.get(k);
    if (c === undefined) pc.set(k, (c = i));
    return c;
  };
  const ec = new Map<string, number>();
  for (let t = 0; t < out.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const k = ek(pcan(out[t + e]!), pcan(out[t + ((e + 1) % 3)]!));
      ec.set(k, (ec.get(k) ?? 0) + 1);
    }
  const base = verts.length;
  const hemOf = new Map<number, number>();
  const hemSrc: number[] = [];
  if (o.hem > 0) {
    const hv = (i: number) => {
      let h = hemOf.get(i);
      if (h === undefined) {
        h = base + hemSrc.length;
        hemOf.set(i, h);
        hemSrc.push(i);
      }
      return h;
    };
    const n0 = out.length;
    for (let t = 0; t < n0; t += 3)
      for (let e = 0; e < 3; e++) {
        const a = out[t + e]!,
          b = out[t + ((e + 1) % 3)]!;
        if (ec.get(ek(pcan(a), pcan(b))) !== 1) continue;
        const ai = hv(a),
          bi = hv(b);
        out.push(b, a, ai, b, ai, bi);
      }
  }

  const nv = base + hemSrc.length;
  const mesh: MeshData = {
    pos: new Float32Array(nv * 3),
    nrm: new Float32Array(nv * 3),
    uv: new Float32Array(nv * 2),
    joints: new Uint16Array(nv * 4),
    weights: new Float32Array(nv * 4),
    index: Uint32Array.from(out),
  };
  const all = [...verts.map((_, i) => i), ...hemSrc];
  for (let i = 0; i < nv; i++) {
    const src = verts[all[i]!]!;
    const nl = Math.hypot(...src.nrm) || 1;
    const inward = i >= base ? -(o.hem + 0.004) : 0;
    for (let k = 0; k < 3; k++) mesh.pos[i * 3 + k] = src.p[k]! + (src.nrm[k]! / nl) * inward;
    mesh.uv[i * 2] = src.uv[0];
    mesh.uv[i * 2 + 1] = src.uv[1] + (i >= base ? 0.004 : 0);
    const top = [...src.w.entries()].sort((x, y) => y[1] - x[1]).slice(0, 4);
    const s = top.reduce((acc, [, x]) => acc + x, 0) || 1;
    top.forEach(([j, x], k) => {
      mesh.joints[i * 4 + k] = j;
      mesh.weights[i * 4 + k] = x / s;
    });
  }
  if (o.post) for (let i = 0; i < nv; i++) o.post(mesh.pos, i);
  computeNormals(mesh);
  return { mesh };
}

/**
 * A decal piece cut from a shell: the shell triangles whose centroid passes `keep`, pushed
 * out a little more (stripes, plackets). Shares the shell's weights.
 */
export function cutDecal(shell: Shell, keep: (c: V3) => boolean, lift: number): MeshData {
  const m = shell.mesh;
  const tris: number[] = [];
  for (let t = 0; t < m.index.length; t += 3) {
    const a = m.index[t]!,
      b = m.index[t + 1]!,
      c = m.index[t + 2]!;
    const cx = (m.pos[a * 3]! + m.pos[b * 3]! + m.pos[c * 3]!) / 3;
    const cy = (m.pos[a * 3 + 1]! + m.pos[b * 3 + 1]! + m.pos[c * 3 + 1]!) / 3;
    const cz = (m.pos[a * 3 + 2]! + m.pos[b * 3 + 2]! + m.pos[c * 3 + 2]!) / 3;
    if (keep([cx, cy, cz])) tris.push(a, b, c);
  }
  const map = new Map<number, number>();
  const src: number[] = [];
  const idx = tris.map((v) => {
    let i = map.get(v);
    if (i === undefined) {
      i = src.length;
      map.set(v, i);
      src.push(v);
    }
    return i;
  });
  const nv = src.length;
  const out: MeshData = {
    pos: new Float32Array(nv * 3),
    nrm: new Float32Array(nv * 3),
    uv: new Float32Array(nv * 2),
    joints: new Uint16Array(nv * 4),
    weights: new Float32Array(nv * 4),
    index: Uint32Array.from(idx),
  };
  for (let i = 0; i < nv; i++) {
    const v = src[i]!;
    for (let k = 0; k < 3; k++) out.pos[i * 3 + k] = m.pos[v * 3 + k]! + m.nrm[v * 3 + k]! * lift;
    out.uv[i * 2] = m.uv[v * 2]!;
    out.uv[i * 2 + 1] = m.uv[v * 2 + 1]!;
    for (let k = 0; k < 4; k++) {
      out.joints[i * 4 + k] = m.joints[v * 4 + k]!;
      out.weights[i * 4 + k] = m.weights[v * 4 + k]!;
    }
  }
  computeNormals(out);
  return out;
}
