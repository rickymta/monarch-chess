/**
 * Tiny procedural geometry kit for the environment pieces: bevelled boxes, lathes, prisms
 * (extruded 2-D profiles), smooth grid surfaces, tubes, and a baked ambient-occlusion pass.
 * Everything is plain arrays so a piece can be assembled, transformed and baked before it is
 * written to glTF. Units are metres; Y up; front +Z.
 */
import { Matrix3, Matrix4, Quaternion, ShapeUtils, Vector2, Vector3 } from "three";

export type P3 = readonly [number, number, number];
export type P2 = readonly [number, number];

const EPS = 1e-9;

/** Indexed triangle soup with per-vertex normal and uv. `NaN` uv means "box-map at finalize". */
export class Geo {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];
  idx: number[] = [];
  /** Per-vertex AO factor in 0..1 (filled by `bakeAO`). */
  ao: number[] = [];

  get vcount(): number {
    return this.pos.length / 3;
  }
  get tcount(): number {
    return this.idx.length / 3;
  }

  vert(p: P3, n: P3, uv?: P2): number {
    this.pos.push(p[0], p[1], p[2]);
    this.nrm.push(n[0], n[1], n[2]);
    this.uv.push(uv ? uv[0] : NaN, uv ? uv[1] : NaN);
    return this.vcount - 1;
  }

  tri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  /**
   * Planar polygon with one outward normal (hard edges: its own vertices). Triangulated as a
   * fan for ≤4 points, else with earcut; winding is fixed against `n`.
   */
  poly(points: readonly P3[], n?: P3, uvs?: readonly P2[]): void {
    const normal = n ?? newell(points);
    const base = this.vcount;
    points.forEach((p, i) => this.vert(p, normal, uvs?.[i]));
    let tris: number[][];
    if (points.length <= 4) {
      tris = [];
      for (let i = 1; i < points.length - 1; i++) tris.push([0, i, i + 1]);
    } else {
      // Project on the dominant plane of the normal.
      const ax =
        Math.abs(normal[0]) >= Math.abs(normal[1]) && Math.abs(normal[0]) >= Math.abs(normal[2])
          ? 0
          : Math.abs(normal[1]) >= Math.abs(normal[2])
            ? 1
            : 2;
      const [u, v] = ax === 0 ? [1, 2] : ax === 1 ? [0, 2] : [0, 1];
      const contour = points.map((p) => new Vector2(p[u]!, p[v]!));
      tris = ShapeUtils.triangulateShape(contour, []);
    }
    for (const t of tris) {
      const [a, b, c] = t as [number, number, number];
      const pa = points[a]!;
      const pb = points[b]!;
      const pc = points[c]!;
      const cr = cross(sub(pb, pa), sub(pc, pa));
      if (len(cr) < EPS) continue;
      if (dot(cr, normal) < 0) this.tri(base + a, base + c, base + b);
      else this.tri(base + a, base + b, base + c);
    }
  }

  /** Appends `g` transformed by `m` (rotation/translation/uniform scale; mirrors flip winding). */
  append(g: Geo, m?: Matrix4): this {
    const base = this.vcount;
    const v = new Vector3();
    if (!m) {
      this.pos.push(...g.pos);
      this.nrm.push(...g.nrm);
    } else {
      const nm = new Matrix3().getNormalMatrix(m);
      for (let i = 0; i < g.pos.length; i += 3) {
        v.set(g.pos[i]!, g.pos[i + 1]!, g.pos[i + 2]!).applyMatrix4(m);
        this.pos.push(v.x, v.y, v.z);
        v.set(g.nrm[i]!, g.nrm[i + 1]!, g.nrm[i + 2]!)
          .applyMatrix3(nm)
          .normalize();
        this.nrm.push(v.x, v.y, v.z);
      }
    }
    this.uv.push(...g.uv);
    const flip = m ? m.determinant() < 0 : false;
    for (let i = 0; i < g.idx.length; i += 3) {
      const a = g.idx[i]! + base;
      const b = g.idx[i + 1]! + base;
      const c = g.idx[i + 2]! + base;
      if (flip) this.tri(a, c, b);
      else this.tri(a, b, c);
    }
    return this;
  }

  /** Box-maps vertices without explicit uv (u,v in metres, by the dominant normal axis). */
  finalizeUV(): void {
    for (let i = 0; i < this.vcount; i++) {
      if (!Number.isNaN(this.uv[i * 2]!)) continue;
      const x = this.pos[i * 3]!;
      const y = this.pos[i * 3 + 1]!;
      const z = this.pos[i * 3 + 2]!;
      const ax = Math.abs(this.nrm[i * 3]!);
      const ay = Math.abs(this.nrm[i * 3 + 1]!);
      const az = Math.abs(this.nrm[i * 3 + 2]!);
      if (ax >= ay && ax >= az) {
        this.uv[i * 2] = z;
        this.uv[i * 2 + 1] = y;
      } else if (ay >= az) {
        this.uv[i * 2] = x;
        this.uv[i * 2 + 1] = z;
      } else {
        this.uv[i * 2] = x;
        this.uv[i * 2 + 1] = y;
      }
    }
  }

  /** Triangles whose geometric normal disagrees with the average vertex normal (sanity check). */
  windingErrors(): number {
    let bad = 0;
    for (let t = 0; t < this.idx.length; t += 3) {
      const [a, b, c] = [this.idx[t]!, this.idx[t + 1]!, this.idx[t + 2]!];
      const pa = this.p(a);
      const cr = cross(sub(this.p(b), pa), sub(this.p(c), pa));
      if (len(cr) < EPS) continue;
      const na = this.n(a);
      const nb = this.n(b);
      const nc = this.n(c);
      const avg: P3 = [na[0] + nb[0] + nc[0], na[1] + nb[1] + nc[1], na[2] + nb[2] + nc[2]];
      if (dot(cr, avg) < 0) bad++;
    }
    return bad;
  }

  p(i: number): P3 {
    return [this.pos[i * 3]!, this.pos[i * 3 + 1]!, this.pos[i * 3 + 2]!];
  }
  n(i: number): P3 {
    return [this.nrm[i * 3]!, this.nrm[i * 3 + 1]!, this.nrm[i * 3 + 2]!];
  }
}

const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: P3) => Math.hypot(a[0], a[1], a[2]);
const cross = (a: P3, b: P3): P3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: P3): P3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

function newell(pts: readonly P3[]): P3 {
  let x = 0,
    y = 0,
    z = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    x += (a[1] - b[1]) * (a[2] + b[2]);
    y += (a[2] - b[2]) * (a[0] + b[0]);
    z += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return norm([x, y, z]);
}

/** Translation + rotation about Y (+ uniform scale) as a matrix. */
export function T(x: number, y: number, z: number, ry = 0, s = 1): Matrix4 {
  return new Matrix4().compose(
    new Vector3(x, y, z),
    new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), ry),
    new Vector3(s, s, s),
  );
}

/** Matrix from rotations about X then Y (radians) and a translation. */
export function R(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): Matrix4 {
  const m = new Matrix4().makeTranslation(x, y, z);
  if (ry) m.multiply(new Matrix4().makeRotationY(ry));
  if (rx) m.multiply(new Matrix4().makeRotationX(rx));
  if (rz) m.multiply(new Matrix4().makeRotationZ(rz));
  return m;
}

// ───────────────────────────── bevelled box ─────────────────────────────

const AX = ["x", "y", "z"] as const;

/**
 * Axis-aligned box from ranges with chamfered (bevel `b`) edges and hard shading. `skip` lists
 * faces to leave out, e.g. "-y" (the underside) or "-z+y"; edges next to a skipped face stay sharp.
 */
export function boxR(x: P2, y: P2, z: P2, b = 0, skip = ""): Geo {
  const g = new Geo();
  const lo = [x[0], y[0], z[0]];
  const hi = [x[1], y[1], z[1]];
  const bb = Math.min(b, ...lo.map((_, i) => (hi[i]! - lo[i]!) * 0.49));
  const has = (a: number, s: number) => !skip.includes(`${s > 0 ? "+" : "-"}${AX[a]}`);
  const vec = (vals: [number, number][]): P3 => {
    const o = [0, 0, 0];
    for (const [a, v] of vals) o[a] = v;
    return o as unknown as P3;
  };
  // Faces.
  for (let a = 0; a < 3; a++) {
    for (const s of [1, -1]) {
      if (!has(a, s)) continue;
      const u = (a + 1) % 3;
      const v = (a + 2) % 3;
      const inset = (axis: number, side: number) => (has(axis, side) && bb > 0 ? bb : 0);
      const u0 = lo[u]! + inset(u, -1);
      const u1 = hi[u]! - inset(u, 1);
      const v0 = lo[v]! + inset(v, -1);
      const v1 = hi[v]! - inset(v, 1);
      const c = s > 0 ? hi[a]! : lo[a]!;
      const n = vec([[a, s]]);
      g.poly(
        [
          vec([
            [a, c],
            [u, u0],
            [v, v0],
          ]),
          vec([
            [a, c],
            [u, u1],
            [v, v0],
          ]),
          vec([
            [a, c],
            [u, u1],
            [v, v1],
          ]),
          vec([
            [a, c],
            [u, u0],
            [v, v1],
          ]),
        ],
        n,
      );
    }
  }
  if (bb <= 0) return g;
  // Edge chamfers.
  for (let a = 0; a < 3; a++) {
    for (let c = a + 1; c < 3; c++) {
      const ed = 3 - a - c;
      for (const sa of [1, -1]) {
        for (const sc of [1, -1]) {
          if (!has(a, sa) || !has(c, sc)) continue;
          const aE = sa > 0 ? hi[a]! : lo[a]!;
          const cE = sc > 0 ? hi[c]! : lo[c]!;
          const e0 = lo[ed]! + (has(ed, -1) ? bb : 0);
          const e1 = hi[ed]! - (has(ed, 1) ? bb : 0);
          const p0 = (ev: number): P3 =>
            vec([
              [a, aE],
              [c, cE - sc * bb],
              [ed, ev],
            ]);
          const p1 = (ev: number): P3 =>
            vec([
              [a, aE - sa * bb],
              [c, cE],
              [ed, ev],
            ]);
          g.poly(
            [p0(e0), p0(e1), p1(e1), p1(e0)],
            norm(
              vec([
                [a, sa],
                [c, sc],
              ]),
            ),
          );
        }
      }
    }
  }
  // Corner triangles.
  for (const sx of [1, -1])
    for (const sy of [1, -1])
      for (const sz of [1, -1]) {
        if (!has(0, sx) || !has(1, sy) || !has(2, sz)) continue;
        const X = sx > 0 ? hi[0]! : lo[0]!;
        const Y = sy > 0 ? hi[1]! : lo[1]!;
        const Z = sz > 0 ? hi[2]! : lo[2]!;
        g.poly(
          [
            [X, Y - sy * bb, Z - sz * bb],
            [X - sx * bb, Y, Z - sz * bb],
            [X - sx * bb, Y - sy * bb, Z],
          ],
          norm([sx, sy, sz]),
        );
      }
  return g;
}

/** Box centred on (cx, cy, cz). */
export function boxC(
  cx: number,
  cy: number,
  cz: number,
  w: number,
  h: number,
  d: number,
  b = 0,
  skip = "",
): Geo {
  return boxR(
    [cx - w / 2, cx + w / 2],
    [cy - h / 2, cy + h / 2],
    [cz - d / 2, cz + d / 2],
    b,
    skip,
  );
}

// ───────────────────────────── profiles (lathe / prism) ─────────────────────────────

interface Vtx {
  /** Position in the profile plane. */
  a: number;
  b: number;
  /** Profile normal for this vertex instance. */
  na: number;
  nb: number;
  /** Arc length along the profile. */
  s: number;
}

/**
 * Splits a profile polyline into vertex instances: a smooth point yields one instance with the
 * averaged normal, a hard point two (one per adjacent segment). Returns instances per segment.
 * `outward(dx, dy)` gives the segment's outward normal.
 */
function profileInstances(
  pts: readonly (readonly [number, number, boolean?])[],
  closed: boolean,
  defaultSmooth: boolean,
  outward: (da: number, db: number) => P2,
): { start: Vtx; end: Vtx }[] {
  const n = pts.length;
  const segs = closed ? n : n - 1;
  const cum: number[] = [0];
  const segN: P2[] = [];
  for (let i = 0; i < segs; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % n]!;
    const da = q[0] - p[0];
    const db = q[1] - p[1];
    const l = Math.hypot(da, db) || 1;
    segN.push(outward(da / l, db / l));
    cum.push(cum[i]! + l);
  }
  const normAt = (i: number): P2 => {
    // Normal for the vertex at point i shared by segments i-1 and i.
    const prev = segN[(i - 1 + segs) % segs]!;
    const next = segN[i % segs]!;
    const x = prev[0] + next[0];
    const y = prev[1] + next[1];
    const l = Math.hypot(x, y) || 1;
    return [x / l, y / l];
  };
  const out: { start: Vtx; end: Vtx }[] = [];
  for (let i = 0; i < segs; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % n]!;
    const sm = (k: number) => {
      const flag = pts[k % n]![2];
      return flag ?? defaultSmooth;
    };
    const startSmooth = sm(i) && (closed || i > 0);
    const endSmooth = sm(i + 1) && (closed || i + 1 < n - 1);
    const sn = segN[i]!;
    const ns: P2 = startSmooth ? normAt(i) : sn;
    const ne: P2 = endSmooth ? normAt((i + 1) % n) : sn;
    out.push({
      start: { a: p[0], b: p[1], na: ns[0], nb: ns[1], s: cum[i]! },
      end: { a: q[0], b: q[1], na: ne[0], nb: ne[1], s: cum[i + 1]! },
    });
  }
  return out;
}

/**
 * Surface of revolution about +Y. `profile` is (radius, y) bottom→top with the outside on the
 * +radius side; the third element marks a smooth (true, default) or hard (false) vertex.
 * u = arc × radius (metres), v = profile length (metres). Angle runs +X → +Z.
 */
export function lathe(
  profile: readonly (readonly [number, number, boolean?])[],
  segments: number,
  o: { a0?: number; a1?: number } = {},
): Geo {
  const g = new Geo();
  const a0 = o.a0 ?? 0;
  const a1 = o.a1 ?? Math.PI * 2;
  const inst = profileInstances(profile, false, true, (dr, dy) => [dy, -dr]);
  for (const { start, end } of inst) {
    const ringS: number[] = [];
    const ringE: number[] = [];
    for (let j = 0; j <= segments; j++) {
      const th = a0 + ((a1 - a0) * j) / segments;
      const c = Math.cos(th);
      const s = Math.sin(th);
      ringS.push(
        g.vert(
          [start.a * c, start.b, start.a * s],
          [start.na * c, start.nb, start.na * s],
          [th * start.a, start.s],
        ),
      );
      ringE.push(
        g.vert(
          [end.a * c, end.b, end.a * s],
          [end.na * c, end.nb, end.na * s],
          [th * end.a, end.s],
        ),
      );
    }
    for (let j = 0; j < segments; j++) {
      addQuad(g, ringS[j]!, ringS[j + 1]!, ringE[j + 1]!, ringE[j]!, start.a < 1e-6, end.a < 1e-6);
    }
  }
  return g;
}

/** Quad S_j,S_j+1,E_j+1,E_j with winding so that the surface faces away from the lathe axis. */
function addQuad(
  g: Geo,
  s0: number,
  s1: number,
  e1: number,
  e0: number,
  sPole: boolean,
  ePole: boolean,
): void {
  if (!sPole) g.tri(s0, e0, s1);
  if (!ePole) g.tri(s1, e0, e1);
}

/**
 * Extrudes a 2-D polygon (a, b[, smooth]) along the third axis c ∈ [c0, c1]. The polygon is
 * given in any winding; sides use hard edges unless the vertex is flagged smooth. `plane` maps
 * (a,b,c) to world: "xy" (a=x,b=y,c=z), "zy" (a=z,b=y,c=x), "xz" (a=x,b=z,c=y).
 * Caps are earcut-triangulated (`caps`: "both" | "none" | "+" | "-").
 */
export function prism(
  poly: readonly (readonly [number, number, boolean?])[],
  c0: number,
  c1: number,
  plane: "xy" | "zy" | "xz" = "xy",
  caps: "both" | "none" | "+" | "-" = "both",
): Geo {
  let pts = poly.map((p) => [p[0], p[1], p[2]] as [number, number, boolean?]);
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    area += p[0] * q[1] - q[0] * p[1];
  }
  if (area < 0) pts = pts.reverse();
  const g = new Geo();
  const inst = profileInstances(pts, true, false, (da, db) => [db, -da]);
  for (const { start, end } of inst) {
    const v = (k: Vtx, c: number) => g.vert([k.a, k.b, c], [k.na, k.nb, 0], [k.s, c]);
    const a0 = v(start, c0);
    const b0 = v(end, c0);
    const b1 = v(end, c1);
    const a1 = v(start, c1);
    g.tri(a0, b0, a1);
    g.tri(b0, b1, a1);
  }
  if (caps !== "none") {
    const loop = pts.map((p) => [p[0], p[1]] as const);
    if (caps === "both" || caps === "+")
      g.poly(
        loop.map((p) => [p[0], p[1], c1] as const),
        [0, 0, 1],
      );
    if (caps === "both" || caps === "-")
      g.poly(
        loop.map((p) => [p[0], p[1], c0] as const),
        [0, 0, -1],
      );
  }
  if (plane === "xy") return g;
  const m = new Matrix4();
  if (plane === "zy") m.makeBasis(new Vector3(0, 0, 1), new Vector3(0, 1, 0), new Vector3(1, 0, 0));
  else m.makeBasis(new Vector3(1, 0, 0), new Vector3(0, 0, 1), new Vector3(0, 1, 0));
  return new Geo().append(g, m);
}

/** Rectangle (a0..a1, b0..b1) polygon for prism(). */
export function rectPoly(a0: number, a1: number, b0: number, b1: number): [number, number][] {
  return [
    [a0, b0],
    [a1, b0],
    [a1, b1],
    [a0, b1],
  ];
}

/** Points on a circular arc from angle t0 to t1 (radians, inclusive), `n` segments. */
export function arc(
  cx: number,
  cy: number,
  r: number,
  t0: number,
  t1: number,
  n: number,
): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n;
    out.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
  }
  return out;
}

// ───────────────────────────── grid surface, tube ─────────────────────────────

/**
 * Smooth surface over a (nu+1)×(nv+1) grid. `fn(i, j)` gives position and uv. `closedU` wraps
 * the u direction (seam duplicated for uv, shared for normals). Normals are accumulated from
 * the faces and the winding is flipped as a whole if the surface faces inward.
 */
export function gridSurface(
  nu: number,
  nv: number,
  fn: (i: number, j: number) => { p: P3; uv: P2 },
  closedU: boolean,
): Geo {
  const g = new Geo();
  const id = (i: number, j: number) => j * (nu + 1) + i;
  for (let j = 0; j <= nv; j++)
    for (let i = 0; i <= nu; i++) {
      const { p, uv } = fn(i, j);
      g.vert(p, [0, 1, 0], uv);
    }
  const canon = (i: number, j: number) => (closedU && i === nu ? id(0, j) : id(i, j));
  const faces: [number, number, number][] = [];
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      faces.push(
        [id(i, j), id(i, j + 1), id(i + 1, j)],
        [id(i + 1, j), id(i, j + 1), id(i + 1, j + 1)],
      );
    }
  const acc = new Float64Array(g.vcount * 3);
  const canonOf = new Int32Array(g.vcount);
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) canonOf[id(i, j)] = canon(i, j);
  const addFace = (f: [number, number, number], sign: number) => {
    const pa = g.p(f[0]);
    const cr = cross(sub(g.p(f[1]), pa), sub(g.p(f[2]), pa));
    for (const v of f) {
      const c = canonOf[v]!;
      acc[c * 3]! += sign * cr[0];
      acc[c * 3 + 1]! += sign * cr[1];
      acc[c * 3 + 2]! += sign * cr[2];
    }
  };
  for (const f of faces) addFace(f, 1);
  // Is the surface facing outward (relative to the centroid of each v-ring)?
  let score = 0;
  for (let j = 0; j <= nv; j++) {
    let cx = 0,
      cy = 0,
      cz = 0;
    for (let i = 0; i < nu; i++) {
      const p = g.p(id(i, j));
      cx += p[0];
      cy += p[1];
      cz += p[2];
    }
    cx /= nu;
    cy /= nu;
    cz /= nu;
    for (let i = 0; i < nu; i++) {
      const c = canonOf[id(i, j)]!;
      const p = g.p(id(i, j));
      score +=
        (p[0] - cx) * acc[c * 3]! + (p[1] - cy) * acc[c * 3 + 1]! + (p[2] - cz) * acc[c * 3 + 2]!;
    }
  }
  const flip = closedU && score < 0;
  for (let v = 0; v < g.vcount; v++) {
    const c = canonOf[v]!;
    const nn = norm([acc[c * 3]!, acc[c * 3 + 1]!, acc[c * 3 + 2]!]);
    const s = flip ? -1 : 1;
    g.nrm[v * 3] = nn[0] * s;
    g.nrm[v * 3 + 1] = nn[1] * s;
    g.nrm[v * 3 + 2] = nn[2] * s;
  }
  for (const f of faces) {
    if (flip) g.tri(f[0], f[2], f[1]);
    else g.tri(f[0], f[1], f[2]);
  }
  return g;
}

/** Circular tube of radius `r` swept along a polyline (smooth normals, open ends capped flat). */
export function tube(path: readonly P3[], r: number, segments: number): Geo {
  const n = path.length;
  const tang = path.map((_, i): P3 =>
    norm(sub(path[Math.min(n - 1, i + 1)]!, path[Math.max(0, i - 1)]!)),
  );
  // Parallel transport frames.
  let ref: P3 = Math.abs(tang[0]![1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const frames: { nn: P3; bb: P3 }[] = [];
  for (let i = 0; i < n; i++) {
    const t = tang[i]!;
    const nn = norm(sub(ref, [t[0] * dot(ref, t), t[1] * dot(ref, t), t[2] * dot(ref, t)]));
    const bb = cross(t, nn);
    frames.push({ nn, bb });
    ref = nn;
  }
  let total = 0;
  const cum = path.map((p, i) => (total += i ? len(sub(p, path[i - 1]!)) : 0));
  const g = gridSurface(
    segments,
    n - 1,
    (i, j) => {
      const th = (i / segments) * Math.PI * 2;
      const { nn, bb } = frames[j]!;
      const c = Math.cos(th) * r;
      const s = Math.sin(th) * r;
      const p = path[j]!;
      return {
        p: [
          p[0] + nn[0] * c + bb[0] * s,
          p[1] + nn[1] * c + bb[1] * s,
          p[2] + nn[2] * c + bb[2] * s,
        ],
        uv: [th * r, cum[j]!],
      };
    },
    true,
  );
  for (const end of [0, n - 1]) {
    const t = tang[end]!;
    const nrm: P3 = end === 0 ? [-t[0], -t[1], -t[2]] : t;
    const pts: P3[] = [];
    const { nn, bb } = frames[end]!;
    const p = path[end]!;
    for (let i = 0; i < segments; i++) {
      const th = (i / segments) * Math.PI * 2;
      pts.push([
        p[0] + (nn[0] * Math.cos(th) + bb[0] * Math.sin(th)) * r,
        p[1] + (nn[1] * Math.cos(th) + bb[1] * Math.sin(th)) * r,
        p[2] + (nn[2] * Math.cos(th) + bb[2] * Math.sin(th)) * r,
      ]);
    }
    g.poly(pts, nrm);
  }
  return g;
}

// ───────────────────────────── ambient occlusion ─────────────────────────────

interface Bvh {
  tri: Float32Array; // 9 floats per triangle
  nodes: Float32Array; // 6 bounds floats per node
  meta: Int32Array; // [left|first, right|count, isLeaf]
}

function buildBvh(tris: Float32Array): Bvh {
  const count = tris.length / 9;
  const order = Array.from({ length: count }, (_, i) => i);
  const cen = (t: number, ax: number) =>
    (tris[t * 9 + ax]! + tris[t * 9 + 3 + ax]! + tris[t * 9 + 6 + ax]!) / 3;
  const nodes: number[] = [];
  const meta: number[] = [];
  const sorted: number[] = [];
  const build = (lo: number, hi: number): number => {
    const id = meta.length / 3;
    nodes.push(0, 0, 0, 0, 0, 0);
    meta.push(0, 0, 0);
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let k = lo; k < hi; k++) {
      const t = order[k]!;
      for (let v = 0; v < 3; v++)
        for (let a = 0; a < 3; a++) {
          const val = tris[t * 9 + v * 3 + a]!;
          b[a] = Math.min(b[a]!, val);
          b[3 + a] = Math.max(b[3 + a]!, val);
        }
    }
    for (let i = 0; i < 6; i++) nodes[id * 6 + i] = b[i]!;
    if (hi - lo <= 4) {
      meta[id * 3] = sorted.length;
      meta[id * 3 + 1] = hi - lo;
      meta[id * 3 + 2] = 1;
      for (let k = lo; k < hi; k++) sorted.push(order[k]!);
      return id;
    }
    const ext = [b[3]! - b[0]!, b[4]! - b[1]!, b[5]! - b[2]!];
    const ax = ext[0]! >= ext[1]! && ext[0]! >= ext[2]! ? 0 : ext[1]! >= ext[2]! ? 1 : 2;
    const part = order.slice(lo, hi).sort((p, q) => cen(p, ax) - cen(q, ax));
    for (let k = 0; k < part.length; k++) order[lo + k] = part[k]!;
    const mid = (lo + hi) >> 1;
    const l = build(lo, mid);
    const r = build(mid, hi);
    meta[id * 3] = l;
    meta[id * 3 + 1] = r;
    return id;
  };
  if (count) build(0, count);
  const tri = new Float32Array(sorted.length * 9);
  sorted.forEach((t, i) => tri.set(tris.subarray(t * 9, t * 9 + 9), i * 9));
  return { tri, nodes: new Float32Array(nodes), meta: new Int32Array(meta) };
}

function anyHit(bvh: Bvh, o: P3, d: P3, tmax: number): boolean {
  if (!bvh.meta.length) return false;
  const stack = [0];
  const inv = [1 / (d[0] || 1e-12), 1 / (d[1] || 1e-12), 1 / (d[2] || 1e-12)];
  const { nodes, meta, tri } = bvh;
  while (stack.length) {
    const id = stack.pop()!;
    let t0 = 0;
    let t1 = tmax;
    for (let a = 0; a < 3; a++) {
      const ta = (nodes[id * 6 + a]! - o[a]!) * inv[a]!;
      const tb = (nodes[id * 6 + 3 + a]! - o[a]!) * inv[a]!;
      t0 = Math.max(t0, Math.min(ta, tb));
      t1 = Math.min(t1, Math.max(ta, tb));
    }
    if (t0 > t1) continue;
    if (meta[id * 3 + 2]) {
      const first = meta[id * 3]!;
      for (let k = 0; k < meta[id * 3 + 1]!; k++) {
        const q = (first + k) * 9;
        // Möller–Trumbore, two-sided.
        const e1x = tri[q + 3]! - tri[q]!,
          e1y = tri[q + 4]! - tri[q + 1]!,
          e1z = tri[q + 5]! - tri[q + 2]!;
        const e2x = tri[q + 6]! - tri[q]!,
          e2y = tri[q + 7]! - tri[q + 1]!,
          e2z = tri[q + 8]! - tri[q + 2]!;
        const px = d[1] * e2z - d[2] * e2y,
          py = d[2] * e2x - d[0] * e2z,
          pz = d[0] * e2y - d[1] * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-12) continue;
        const id2 = 1 / det;
        const tx = o[0] - tri[q]!,
          ty = o[1] - tri[q + 1]!,
          tz = o[2] - tri[q + 2]!;
        const u = (tx * px + ty * py + tz * pz) * id2;
        if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y,
          qy = tz * e1x - tx * e1z,
          qz = tx * e1y - ty * e1x;
        const v = (d[0] * qx + d[1] * qy + d[2] * qz) * id2;
        if (v < 0 || u + v > 1) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * id2;
        if (t > 1e-5 && t < tmax) return true;
      }
    } else {
      stack.push(meta[id * 3]!, meta[id * 3 + 1]!);
    }
  }
  return false;
}

/**
 * Bakes per-vertex ambient occlusion into `target.ao` for every geo in `targets`, casting
 * `rays` cosine-distributed rays (up to `maxDist` m) against all `occluders` (+ optional ground).
 */
export function bakeAO(
  targets: readonly Geo[],
  occluders: readonly Geo[],
  o: { rays?: number; maxDist?: number; ground?: boolean } = {},
): void {
  const rays = o.rays ?? 32;
  const maxDist = o.maxDist ?? 0.8;
  const tris: number[] = [];
  for (const g of occluders)
    for (let t = 0; t < g.idx.length; t += 3)
      for (let k = 0; k < 3; k++) tris.push(...g.p(g.idx[t + k]!));
  if (o.ground) {
    const S = 50;
    tris.push(-S, 0, -S, S, 0, -S, S, 0, S, -S, 0, -S, S, 0, S, -S, 0, S);
  }
  const bvh = buildBvh(new Float32Array(tris));
  // Hammersley hemisphere (cosine weighted).
  const dirs: P3[] = [];
  for (let i = 0; i < rays; i++) {
    let bits = i;
    bits = ((bits << 16) | (bits >>> 16)) >>> 0;
    bits = (((bits & 0x55555555) << 1) | ((bits & 0xaaaaaaaa) >>> 1)) >>> 0;
    bits = (((bits & 0x33333333) << 2) | ((bits & 0xcccccccc) >>> 2)) >>> 0;
    bits = (((bits & 0x0f0f0f0f) << 4) | ((bits & 0xf0f0f0f0) >>> 4)) >>> 0;
    bits = (((bits & 0x00ff00ff) << 8) | ((bits & 0xff00ff00) >>> 8)) >>> 0;
    const r2 = bits * 2.3283064365386963e-10;
    const phi = (i / rays) * Math.PI * 2;
    const sr = Math.sqrt(r2);
    dirs.push([Math.cos(phi) * sr, Math.sin(phi) * sr, Math.sqrt(1 - r2)]);
  }
  for (const g of targets) {
    g.ao = new Array<number>(g.vcount).fill(1);
    for (let v = 0; v < g.vcount; v++) {
      const n = g.n(v);
      const p = g.p(v);
      const up: P3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const t = norm(cross(up, n));
      const b = cross(n, t);
      const rot = v * 2.399963;
      const cr = Math.cos(rot);
      const sr = Math.sin(rot);
      const origin: P3 = [p[0] + n[0] * 0.003, p[1] + n[1] * 0.003, p[2] + n[2] * 0.003];
      let hit = 0;
      for (const d of dirs) {
        const dx = d[0] * cr - d[1] * sr;
        const dy = d[0] * sr + d[1] * cr;
        const w: P3 = [
          t[0] * dx + b[0] * dy + n[0] * d[2],
          t[1] * dx + b[1] * dy + n[1] * d[2],
          t[2] * dx + b[2] * dy + n[2] * d[2],
        ];
        if (anyHit(bvh, origin, w, maxDist)) hit++;
      }
      g.ao[v] = 1 - hit / rays;
    }
  }
}
