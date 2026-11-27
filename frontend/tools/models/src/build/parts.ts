import type { Body, Group } from "./body-model.ts";
import { computeNormals, type MeshData, setWeights } from "./mesh-data.ts";

/**
 * Parametric garment pieces that don't follow the skin: skirts and coat tails, capes, collars,
 * belts, crowns. Shapes are fitted to the body's cross-section envelope; skin weights are
 * blended from nearby bones.
 */

const BINS = 72;

/** Max radius of body vertices (of the given groups) per angular bin in a horizontal slice. */
export function envelope(
  body: Body,
  groups: readonly Group[],
  y: number,
  centre: [number, number],
  halfHeight = 0.025,
  extra?: MeshData,
): Float32Array {
  const r = new Float32Array(BINS);
  const visit = (x: number, yy: number, z: number) => {
    if (Math.abs(yy - y) > halfHeight) return;
    const dx = x - centre[0],
      dz = z - centre[1];
    const a = Math.atan2(dx, dz);
    const b = ((Math.round((a / (Math.PI * 2)) * BINS) % BINS) + BINS) % BINS;
    r[b] = Math.max(r[b]!, Math.hypot(dx, dz));
  };
  const m = body.mesh;
  for (let i = 0; i < m.pos.length / 3; i++) {
    if (!groups.includes(body.features[i]!.group)) continue;
    visit(m.pos[i * 3]!, m.pos[i * 3 + 1]!, m.pos[i * 3 + 2]!);
  }
  if (extra)
    for (let i = 0; i < extra.pos.length / 3; i++)
      visit(extra.pos[i * 3]!, extra.pos[i * 3 + 1]!, extra.pos[i * 3 + 2]!);
  // Fill empty bins from neighbours, then smooth.
  for (let pass = 0; pass < BINS; pass++) {
    let filled = true;
    for (let b = 0; b < BINS; b++) {
      if (r[b]! > 0) continue;
      filled = false;
      const p = r[(b + BINS - 1) % BINS]!,
        q = r[(b + 1) % BINS]!;
      if (p > 0 || q > 0) r[b] = Math.max(p, q);
    }
    if (filled) break;
  }
  for (let it = 0; it < 2; it++) {
    const c = Float32Array.from(r);
    for (let b = 0; b < BINS; b++)
      r[b] = Math.max(c[b]!, (c[(b + BINS - 1) % BINS]! + 2 * c[b]! + c[(b + 1) % BINS]!) / 4);
  }
  return r;
}

export function sampleEnv(env: Float32Array, a: number): number {
  const f = ((a / (Math.PI * 2)) * BINS + BINS * 4) % BINS;
  const i = Math.floor(f);
  const t = f - i;
  return env[i % BINS]! * (1 - t) + env[(i + 1) % BINS]! * t;
}

/** Builds a quad grid (rows × cols) into MeshData; `vert(r, c)` returns position, uv, weights. */
export function grid(
  rows: number,
  cols: number,
  closed: boolean,
  vert: (
    r: number,
    c: number,
  ) => { p: [number, number, number]; uv: [number, number]; w: Map<number, number> },
  flip = false,
): MeshData {
  const cc = closed ? cols : cols + 1;
  const nv = (rows + 1) * cc;
  const m: MeshData = {
    pos: new Float32Array(nv * 3),
    nrm: new Float32Array(nv * 3),
    uv: new Float32Array(nv * 2),
    joints: new Uint16Array(nv * 4),
    weights: new Float32Array(nv * 4),
    index: new Uint32Array(rows * cols * 6),
  };
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c < cc; c++) {
      const i = r * cc + c;
      const v = vert(r, c);
      m.pos.set(v.p, i * 3);
      m.uv.set(v.uv, i * 2);
      setWeights(m, i, v.w);
    }
  }
  let k = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = r * cc + c;
      const b = r * cc + ((c + 1) % cc);
      const d = (r + 1) * cc + c;
      const e = (r + 1) * cc + ((c + 1) % cc);
      if (flip) m.index.set([a, b, d, b, e, d], k);
      else m.index.set([a, d, b, b, d, e], k);
      k += 6;
    }
  }
  computeNormals(m);
  return m;
}

export interface TubeOptions {
  /** Top and bottom heights. */
  yTop: number;
  yBottom: number;
  rows: number;
  cols: number;
  /** Radius at row r (0..rows) and angle a (radians, 0 = +Z front, +π/2 = +X left side). */
  radius: (t: number, a: number) => number;
  centre: (t: number) => [number, number];
  /** Opening around the front: angular half-width (radians). 0 = closed tube. */
  open?: number;
  weights: (t: number, a: number) => Map<number, number>;
  uvPerMetre: number;
  /** Wall thickness: emits an inner surface + rim when > 0. */
  thickness: number;
}

/** Skirt-like tube, optionally open at the front, with an inner wall so it reads solid. */
export function tube(o: TubeOptions): MeshData[] {
  const open = o.open ?? 0;
  const closed = open === 0;
  const a0 = open,
    a1 = Math.PI * 2 - open;
  const ang = (c: number) => (closed ? (c / o.cols) * Math.PI * 2 : a0 + ((a1 - a0) * c) / o.cols);
  const height = o.yTop - o.yBottom;
  const make = (inset: number, flip: boolean) =>
    grid(
      o.rows,
      o.cols,
      closed,
      (r, c) => {
        const t = r / o.rows;
        const a = ang(c);
        const rad = o.radius(t, a) - inset;
        const [cx, cz] = o.centre(t);
        const y = o.yTop - height * t;
        // Arc length along the circumference, approximated with the radius at this row.
        return {
          p: [cx + Math.sin(a) * rad, y, cz + Math.cos(a) * rad],
          uv: [a * rad * o.uvPerMetre, height * t * o.uvPerMetre],
          w: o.weights(t, a),
        };
      },
      flip,
    );
  const outer = make(0, false);
  if (o.thickness <= 0) return [outer];
  const inner = make(o.thickness, true);
  // Rim joining outer and inner walls along the bottom (and the front opening edges).
  const rims: MeshData[] = [];
  rims.push(
    grid(1, o.cols, closed, (r, c) => {
      const a = ang(c);
      const rad = o.radius(1, a) - (r === 0 ? 0 : o.thickness);
      const [cx, cz] = o.centre(1);
      return {
        p: [cx + Math.sin(a) * rad, o.yBottom, cz + Math.cos(a) * rad],
        uv: [a * rad * o.uvPerMetre, r * 0.01],
        w: o.weights(1, a),
      };
    }),
  );
  if (!closed) {
    for (const [a, flip] of [
      [a0, true],
      [a1, false],
    ] as const) {
      rims.push(
        grid(
          o.rows,
          1,
          false,
          (r, c) => {
            const t = r / o.rows;
            const rad = o.radius(t, a) - (c === 0 ? 0 : o.thickness);
            const [cx, cz] = o.centre(t);
            return {
              p: [cx + Math.sin(a) * rad, o.yTop - height * t, cz + Math.cos(a) * rad],
              uv: [c * 0.01, height * t * o.uvPerMetre],
              w: o.weights(t, a),
            };
          },
          flip,
        ),
      );
    }
  }
  return [outer, inner, ...rims];
}

/** Closed band (collar, belt, crown base) around a vertical axis. */
export function band(o: {
  y0: number;
  y1: number;
  cols: number;
  radius: (t: number, a: number) => number;
  centre: [number, number];
  weights: (a: number) => Map<number, number>;
  uvPerMetre: number;
  thickness: number;
}): MeshData[] {
  return tube({
    yTop: o.y1,
    yBottom: o.y0,
    rows: 2,
    cols: o.cols,
    radius: o.radius,
    centre: () => o.centre,
    weights: (_t, a) => o.weights(a),
    uvPerMetre: o.uvPerMetre,
    thickness: o.thickness,
  }).concat(
    // Top rim.
    grid(1, o.cols, true, (r, c) => {
      const a = (c / o.cols) * Math.PI * 2;
      const rad = o.radius(0, a) - (r === 0 ? o.thickness : 0);
      return {
        p: [o.centre[0] + Math.sin(a) * rad, o.y1, o.centre[1] + Math.cos(a) * rad],
        uv: [c / o.cols, r * 0.01],
        w: o.weights(a),
      };
    }),
  );
}

/** Small UV sphere (gem, crown tip, button). */
export function sphere(
  c: [number, number, number],
  r: number,
  w: Map<number, number>,
  seg = 8,
): MeshData {
  return grid(seg, seg * 2, true, (i, j) => {
    const th = (i / seg) * Math.PI;
    const ph = (j / (seg * 2)) * Math.PI * 2;
    return {
      p: [
        c[0] + Math.sin(th) * Math.sin(ph) * r,
        c[1] + Math.cos(th) * r,
        c[2] + Math.sin(th) * Math.cos(ph) * r,
      ],
      uv: [j / (seg * 2), i / seg],
      w,
    };
  });
}

/** A pointed spike (crown point) as a 4-sided pyramid standing on the band. */
export function spike(
  base: [number, number, number],
  outward: [number, number],
  width: number,
  height: number,
  w: Map<number, number>,
): MeshData {
  const [ox, oz] = outward;
  const tx = -oz,
    tz = ox; // tangent
  const d = width * 0.35;
  const pts: [number, number, number][] = [
    [base[0] - tx * width, base[1], base[2] - tz * width],
    [base[0] + tx * width, base[1], base[2] + tz * width],
    [base[0] + ox * d, base[1], base[2] + oz * d],
    [base[0] - ox * d, base[1], base[2] - oz * d],
    [base[0] + ox * d * 0.3, base[1] + height, base[2] + oz * d * 0.3],
  ];
  // Faces: front (0, 2, 1) → apex; we emit 4 side triangles with unshared vertices (flat look).
  const faces = [
    [0, 2, 4],
    [2, 1, 4],
    [1, 3, 4],
    [3, 0, 4],
  ];
  const m: MeshData = {
    pos: new Float32Array(12 * 3),
    nrm: new Float32Array(12 * 3),
    uv: new Float32Array(12 * 2),
    joints: new Uint16Array(12 * 4),
    weights: new Float32Array(12 * 4),
    index: new Uint32Array(12),
  };
  faces.forEach((f, fi) => {
    f.forEach((p, k) => {
      const i = fi * 3 + k;
      m.pos.set(pts[p]!, i * 3);
      m.uv.set([k * 0.5, fi * 0.25], i * 2);
      setWeights(m, i, w);
      m.index[i] = i;
    });
  });
  // Flat normals per face.
  for (let fi = 0; fi < 4; fi++) {
    const a = fi * 3;
    const p = (i: number) => [m.pos[i * 3]!, m.pos[i * 3 + 1]!, m.pos[i * 3 + 2]!];
    const A = p(a),
      B = p(a + 1),
      C = p(a + 2);
    const e1 = [B[0]! - A[0]!, B[1]! - A[1]!, B[2]! - A[2]!];
    const e2 = [C[0]! - A[0]!, C[1]! - A[1]!, C[2]! - A[2]!];
    const n = [
      e1[1]! * e2[2]! - e1[2]! * e2[1]!,
      e1[2]! * e2[0]! - e1[0]! * e2[2]!,
      e1[0]! * e2[1]! - e1[1]! * e2[0]!,
    ];
    const l = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
    for (let k = 0; k < 3; k++) m.nrm.set([n[0]! / l, n[1]! / l, n[2]! / l], (a + k) * 3);
  }
  return m;
}
