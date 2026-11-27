import type { OutfitId } from "../../../../apps/web/src/lobby/avatar-data.ts";
import { type MaterialSlot, REGION } from "../../../../apps/web/src/lobby/models/model-spec.ts";
import { type Body, NECK } from "./body-model.ts";
import { computeNormals, concat, type MeshData } from "./mesh-data.ts";
import { band, envelope, sampleEnv, sphere, spike, tube } from "./parts.ts";
import { buildShell } from "./shell.ts";

/** One mesh node of an outfit: `Outfit_<id>_<part>` with one material slot. */
export interface Piece {
  part: string;
  slot: MaterialSlot;
  mesh: MeshData;
}

export interface OutfitBuild {
  id: OutfitId;
  pieces: Piece[];
  hideRegions: number[];
  /** Outward arm rotation (radians) the runtime adds so hands clear skirts and coat tails. */
  armSpread: number;
}

type W = Record<string, number>;

export function buildOutfits(body: Body, female: boolean, hair: MeshData): OutfitBuild[] {
  const j = (name: string) => body.jointIndex(name);
  const wm = (w: W) => new Map(Object.entries(w).map(([k, v]) => [j(k), v]));
  /** Piecewise-linear blend of weight sets over t ∈ [0, 1]. */
  const lerpW = (keys: [number, W][], t: number): W => {
    let i = 0;
    while (i < keys.length - 2 && t > keys[i + 1]![0]) i++;
    const [t0, a] = keys[i]!;
    const [t1, b] = keys[i + 1]!;
    const k = Math.min(1, Math.max(0, (t - t0) / (t1 - t0 || 1)));
    const out: W = {};
    for (const [n, v] of Object.entries(a)) out[n] = (out[n] ?? 0) + v * (1 - k);
    for (const [n, v] of Object.entries(b)) out[n] = (out[n] ?? 0) + v * k;
    return out;
  };
  const f = body.features;
  const R = body.region;
  const pos = body.mesh.pos;
  const n = pos.length / 3;
  const yOf = (v: number) => pos[v * 3 + 1]!;
  const uvm = body.uvPerMetre;
  const pelvis = body.jointPos("pelvis");
  const neck = body.jointPos("neck_01");
  const groupIn =
    (...gs: string[]) =>
    (v: number) =>
      gs.includes(f[v]!.group);

  // Region extents: cuts must lie beyond every vertex of a hidden region (no see-through gaps).
  const extent = (region: number, fn: (v: number) => number) => {
    let lo = Infinity,
      hi = -Infinity;
    for (let v = 0; v < n; v++)
      if (R[v] === region) {
        lo = Math.min(lo, fn(v));
        hi = Math.max(hi, fn(v));
      }
    return { lo, hi };
  };
  const hipsTop = extent(REGION.hips, yOf).hi;
  const dxzNeck = (v: number) => Math.hypot(pos[v * 3]! - neck[0], pos[v * 3 + 2]! - neck[2]);
  /** Signed metres: positive outside a round neckline at the collar line (see body regions). */
  const neckCut = (v: number) =>
    Math.max(dxzNeck(v) - NECK.radius, neck[1] - NECK.collarBelowJoint - 0.004 - yOf(v));
  const ARM = 0.27; // metres per unit of sArm
  const LEG = 0.42; // metres per unit of sLeg

  // ---- Reusable pieces ---------------------------------------------------------------------
  const upperBody = groupIn("chest", "belly", "pelvis", "neck", "arm", "hand");
  const shirtCut = (o: { sleeves: "long" | "short"; hemY: number }) => (v: number) =>
    Math.min(
      yOf(v) - o.hemY,
      neckCut(v),
      ((o.sleeves === "long" ? 2.03 : 0.62) - f[v]!.sArm) * ARM,
    );
  const shirt = (o: {
    sleeves: "long" | "short";
    thickness: number;
    smooth: number;
    hemY?: number;
    lift?: number;
  }) =>
    buildShell(body, {
      select: upperBody,
      cut: shirtCut({ sleeves: o.sleeves, hemY: o.hemY ?? hipsTop - 0.035 }),
      thickness: o.thickness,
      smooth: o.smooth,
      cuff: { width: 0.022, height: o.thickness * 0.5 },
      hem: 0.004,
    });

  const lowerBody = groupIn("belly", "pelvis", "leg", "foot");
  const trousers = (o: { length: "long" | "shorts"; thickness: number }) =>
    buildShell(body, {
      select: lowerBody,
      cut: (v) =>
        Math.min(
          hipsTop + 0.015 - yOf(v),
          ((o.length === "long" ? 1.99 : 0.62) - f[v]!.sLeg) * LEG,
        ),
      thickness: o.thickness,
      smooth: 10,
      cuff: { width: 0.02, height: o.thickness * 0.45 },
      hem: 0.004,
    });

  /** Shoes (or boots: `shaft` = how far up the calf, in sLeg units). */
  const shoes = (o: { shaft: number; thickness: number }) => {
    const from = 2 - Math.max(0.05, o.shaft);
    const shell = buildShell(body, {
      select: groupIn("leg", "foot"),
      cut: (v) => (f[v]!.sLeg - from) * LEG,
      thickness: o.thickness,
      smooth: 22,
      cuff: o.shaft > 0.2 ? { width: 0.03, height: 0.006 } : { width: 0.012, height: 0.003 },
      hem: 0.004,
      post: (p, i) => {
        if (p[i * 3 + 1]! < 0.004) p[i * 3 + 1] = -0.012;
      },
    });
    const [sole, upper] = splitFaces(shell.mesh, (ys) => Math.max(...ys) < 0.02);
    return { upper: upper!, sole: sole! };
  };

  /** Detached skirt / coat tail fitted around the hips and legs. */
  const skirt = (o: {
    yTop: number;
    yBottom: number;
    flare: number;
    open?: number;
    over?: MeshData;
    folds: number;
    thickness: number;
    clearance?: number;
    legFollow?: number;
  }) => {
    const groups = ["pelvis", "belly", "leg"] as const;
    const levels = 10;
    const envs: Float32Array[] = [];
    for (let i = 0; i <= levels; i++) {
      const y = o.yTop - ((o.yTop - o.yBottom) * i) / levels;
      envs.push(envelope(body, groups, y, [pelvis[0], pelvis[2]], 0.03, o.over));
    }
    // Monotonic: a skirt never narrows below its widest point.
    for (let i = 1; i <= levels; i++)
      for (let b = 0; b < envs[i]!.length; b++)
        envs[i]![b] = Math.max(envs[i]![b]!, envs[i - 1]![b]! * 0.985);
    return tube({
      yTop: o.yTop,
      yBottom: o.yBottom,
      rows: 12,
      cols: 64,
      centre: () => [pelvis[0], pelvis[2] - 0.005],
      open: o.open,
      thickness: o.thickness,
      uvPerMetre: uvm,
      radius: (t, a) => {
        const li = Math.min(levels, Math.floor(t * levels));
        const k = t * levels - li;
        const e0 = sampleEnv(envs[li]!, a),
          e1 = sampleEnv(envs[Math.min(levels, li + 1)]!, a);
        const base = e0 * (1 - k) + e1 * k;
        const fold = o.folds * t * t * (0.5 + 0.5 * Math.sin(a * 9));
        return base + (o.clearance ?? 0.012) + o.flare * t * t + fold;
      },
      weights: (t, a) => {
        // Hem follows the legs (front/back centre shared, sides committed to one thigh).
        const legs = (o.legFollow ?? 0.9) * Math.pow(t, 0.7);
        const l = Math.min(1, Math.max(0, 0.5 + 0.9 * Math.sin(a)));
        return wm({ pelvis: 1 - legs, thigh_l: legs * l, thigh_r: legs * (1 - l) });
      },
    });
  };

  /** Top boundary height of a shell (average y of its open edge above `above`). */
  const topEdgeY = (m: MeshData, above: number) => {
    let s = 0,
      c = 0;
    const edges = openEdgeVertices(m);
    for (const v of edges) {
      const y = m.pos[v * 3 + 1]!;
      if (y > above) {
        s += y;
        c++;
      }
    }
    return c ? s / c : above;
  };
  const bottomEdgeY = (m: MeshData, below: number, above: number) => {
    let s = 0,
      c = 0;
    for (const v of openEdgeVertices(m)) {
      const y = m.pos[v * 3 + 1]!;
      if (y < below && y > above) {
        s += y;
        c++;
      }
    }
    return c ? s / c : below;
  };

  const belt = (
    around: MeshData,
    y: number,
    height: number,
    slot: MaterialSlot,
    buckle: boolean,
  ): Piece[] => {
    const env = envelope(body, [], y - height / 2, [pelvis[0], pelvis[2]], height, around);
    const pieces: Piece[] = [
      {
        part: "belt",
        slot,
        mesh: concat(
          band({
            y0: y - height,
            y1: y,
            cols: 64,
            radius: (_t, a) => sampleEnv(env, a) + 0.005,
            centre: [pelvis[0], pelvis[2]],
            weights: () => wm({ pelvis: 0.6, spine_01: 0.4 }),
            uvPerMetre: uvm,
            thickness: 0.006,
          }),
        ),
      },
    ];
    if (buckle) {
      const r = sampleEnv(env, 0) + 0.011;
      pieces.push({
        part: "buckle",
        slot: "M_Gold",
        mesh: box(
          [pelvis[0], y - height / 2, pelvis[2] + r],
          [0.028, height * 0.62, 0.006],
          wm({ pelvis: 0.6, spine_01: 0.4 }),
        ),
      });
    }
    return pieces;
  };

  const collar = (around: MeshData): Piece => {
    const y0 = neck[1] - 0.045;
    void around;
    const env = envelope(body, ["neck"], y0 + 0.02, [neck[0], neck[2]], 0.025);
    return {
      part: "collar",
      slot: "M_Trim",
      mesh: concat(
        band({
          y0,
          y1: y0 + 0.055,
          cols: 48,
          radius: (t, a) => sampleEnv(env, a) * (1 + 0.08 * t) + 0.012,
          centre: [neck[0], neck[2]],
          weights: () => wm({ neck_01: 0.55, spine_03: 0.45 }),
          uvPerMetre: uvm,
          thickness: 0.006,
        }),
      ),
    };
  };

  const cape = (): Piece => {
    const s3 = body.jointPos("spine_03");
    const yTop = s3[1] + 0.13;
    const yBottom = body.y.knee + 0.02;
    const envTop = envelope(body, ["chest", "neck"], yTop - 0.02, [s3[0], s3[2]], 0.04);
    const rows = 14;
    const parts = tube({
      yTop,
      yBottom,
      rows,
      cols: 28,
      centre: (t) => [s3[0], s3[2] - 0.02 - 0.05 * t],
      // Arc around the back: open towards the front by a wide angle.
      open: Math.PI * 0.32,
      thickness: 0.006,
      uvPerMetre: uvm,
      radius: (t, a) => {
        const back = Math.abs(Math.cos(a)) * (Math.cos(a) < 0 ? 1 : 0.6);
        const top = sampleEnv(envTop, a) + 0.02;
        return (
          top * (1 - t) + (0.24 + 0.05 * back) * t + 0.06 * t * t + 0.008 * Math.sin(a * 7) * t
        );
      },
      weights: (t, a) => {
        const side = Math.sin(a);
        const w = lerpW(
          [
            [0, { spine_03: 0.7, clavicle_l: 0.15 * (1 + side), clavicle_r: 0.15 * (1 - side) }],
            [0.3, { spine_03: 0.6, spine_02: 0.4 }],
            [0.65, { spine_01: 0.5, pelvis: 0.5 }],
            [1, { pelvis: 1 }],
          ],
          t,
        );
        return wm(w);
      },
    });
    return { part: "cape", slot: "M_Cape", mesh: concat(parts) };
  };

  const crown = (): Piece[] => {
    let top = -Infinity;
    for (let i = 0; i < hair.pos.length / 3; i++) top = Math.max(top, hair.pos[i * 3 + 1]!);
    const head = body.jointPos("Head");
    const y0 = top - 0.085;
    const c: [number, number] = [head[0], head[2] - 0.012];
    const env = envelope(body, ["head"], y0 + 0.02, c, 0.03, hair);
    const w = wm({ Head: 1 });
    const pieces: MeshData[] = band({
      y0,
      y1: y0 + 0.042,
      cols: 48,
      radius: (_t, a) => sampleEnv(env, a) + 0.004,
      centre: c,
      weights: () => w,
      uvPerMetre: uvm,
      thickness: 0.005,
    });
    const n = 7;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const r = sampleEnv(env, a) + 0.006;
      const base: [number, number, number] = [
        c[0] + Math.sin(a) * r,
        y0 + 0.04,
        c[1] + Math.cos(a) * r,
      ];
      pieces.push(spike(base, [Math.sin(a), Math.cos(a)], 0.022, i === 0 ? 0.07 : 0.05, w));
      pieces.push(
        sphere(
          [
            base[0] + Math.sin(a) * 0.002,
            base[1] + (i === 0 ? 0.072 : 0.052),
            base[2] + Math.cos(a) * 0.002,
          ],
          0.008,
          w,
          4,
        ),
      );
    }
    return [{ part: "crown", slot: "M_Gold", mesh: concat(pieces) }];
  };

  // ---- Outfits -----------------------------------------------------------------------------
  const out: OutfitBuild[] = [];

  {
    // Thường phục: shirt + trousers (nữ: blouse + knee skirt) + canvas shoes.
    const top = shirt({ sleeves: "long", thickness: 0.006, smooth: 28 });
    const pieces: Piece[] = [{ part: "top", slot: "M_Top", mesh: top.mesh }];
    const sh = shoes({ shaft: 0, thickness: 0.009 });
    pieces.push(
      { part: "shoes", slot: "M_Shoe", mesh: sh.upper },
      { part: "soles", slot: "M_Sole", mesh: sh.sole },
    );
    const hide: number[] = [
      REGION.chest,
      REGION.belly,
      REGION.upperArmTop,
      REGION.upperArmLow,
      REGION.forearm,
      REGION.foot,
    ];
    if (female) {
      const hemY = bottomEdgeY(top.mesh, body.y.waist, body.y.pelvis - 0.2);
      pieces.push({
        part: "skirt",
        slot: "M_Bottom",
        mesh: concat(
          skirt({
            yTop: hemY + 0.035,
            yBottom: body.y.knee + 0.03,
            flare: 0.04,
            over: top.mesh,
            folds: 0.004,
            thickness: 0.006,
            clearance: 0.012,
            legFollow: 0.92,
          }),
        ),
      });
      hide.push(REGION.hips, REGION.thighTop);
    } else {
      const tr = trousers({ length: "long", thickness: 0.009 });
      pieces.push({ part: "trousers", slot: "M_Bottom", mesh: tr.mesh });
      const yb = topEdgeY(tr.mesh, body.y.pelvis);
      pieces.push(...belt(tr.mesh, yb + 0.012, 0.034, "M_Shoe", true));
      hide.push(REGION.hips, REGION.thighTop, REGION.thighLow, REGION.calf);
    }
    out.push({ id: "thuong-phuc", pieces, hideRegions: hide, armSpread: female ? 0.2 : 0 });
  }

  {
    // Thể thao: short-sleeve jersey with a cream chest stripe, shorts, socks, sneakers.
    const top = shirt({ sleeves: "short", thickness: 0.011, smooth: 24 });
    const chestY = body.y.chest + 0.03;
    const stripe = buildShell(body, {
      select: upperBody,
      cut: (v) =>
        Math.min(
          shirtCut({ sleeves: "short", hemY: hipsTop - 0.035 })(v),
          0.032 - Math.abs(yOf(v) - chestY),
        ),
      thickness: 0.0135,
      smooth: 24,
      hem: 0.002,
    }).mesh;
    const shorts = trousers({ length: "shorts", thickness: 0.008 });
    const socks = buildShell(body, {
      select: groupIn("leg", "foot"),
      cut: (v) => (f[v]!.sLeg - 1.55) * LEG,
      thickness: 0.003,
      smooth: 6,
      cuff: { width: 0.018, height: 0.003 },
      hem: 0.002,
    });
    const sh = shoes({ shaft: 0, thickness: 0.012 });
    out.push({
      id: "the-thao",
      armSpread: 0,
      pieces: [
        { part: "top", slot: "M_Top", mesh: top.mesh },
        { part: "stripe", slot: "M_Trim", mesh: stripe },
        { part: "shorts", slot: "M_Bottom", mesh: shorts.mesh },
        { part: "socks", slot: "M_Trim", mesh: socks.mesh },
        { part: "shoes", slot: "M_Trim", mesh: sh.upper },
        { part: "soles", slot: "M_Sole", mesh: sh.sole },
      ],
      hideRegions: [
        REGION.chest,
        REGION.belly,
        REGION.upperArmTop,
        REGION.hips,
        REGION.thighTop,
        REGION.foot,
      ],
    });
  }

  {
    // Lễ phục: knee-length coat with gold placket and cream stand collar, trousers, dress shoes.
    const coat = shirt({ sleeves: "long", thickness: 0.014, smooth: 32 });
    const placket = buildShell(body, {
      select: groupIn("chest", "belly", "pelvis", "neck"),
      cut: (v) =>
        Math.min(
          shirtCut({ sleeves: "long", hemY: hipsTop - 0.035 })(v),
          0.012 - Math.abs(pos[v * 3]! - neck[0]),
          pos[v * 3 + 2]! - neck[2],
        ),
      thickness: 0.0165,
      smooth: 32,
      hem: 0.002,
    }).mesh;
    const tr = trousers({ length: "long", thickness: 0.009 });
    const hemY = bottomEdgeY(coat.mesh, body.y.waist, body.y.pelvis - 0.2);
    const tail = skirt({
      yTop: hemY + 0.05,
      yBottom: body.y.knee - 0.04,
      flare: 0.07,
      open: 0.2,
      over: coat.mesh,
      folds: 0.004,
      thickness: 0.008,
      clearance: 0.022,
    });
    const sh = shoes({ shaft: 0, thickness: 0.008 });
    out.push({
      id: "le-phuc",
      armSpread: 0.16,
      pieces: [
        { part: "coat", slot: "M_Top", mesh: coat.mesh },
        { part: "tail", slot: "M_Top", mesh: concat(tail) },
        { part: "placket", slot: "M_Gold", mesh: placket },
        collar(coat.mesh),
        { part: "trousers", slot: "M_Bottom", mesh: tr.mesh },
        { part: "shoes", slot: "M_Shoe", mesh: sh.upper },
        { part: "soles", slot: "M_Sole", mesh: sh.sole },
      ],
      hideRegions: [
        REGION.chest,
        REGION.belly,
        REGION.upperArmTop,
        REGION.upperArmLow,
        REGION.forearm,
        REGION.hips,
        REGION.thighTop,
        REGION.thighLow,
        REGION.calf,
        REGION.foot,
      ],
    });
  }

  {
    // Hoàng gia: tunic with a short skirt, gold belt, trousers, boots, cape and crown.
    const tunic = shirt({ sleeves: "long", thickness: 0.011, smooth: 30 });
    const tr = trousers({ length: "long", thickness: 0.009 });
    const hemY = bottomEdgeY(tunic.mesh, body.y.waist, body.y.pelvis - 0.2);
    const thighMid = (body.y.pelvis + body.y.knee) / 2;
    const tskirt = skirt({
      yTop: hemY + 0.04,
      yBottom: thighMid,
      flare: 0.03,
      over: tunic.mesh,
      folds: 0.003,
      thickness: 0.007,
      clearance: 0.02,
      legFollow: 0.92,
    });
    const boots = shoes({ shaft: 0.55, thickness: 0.016 });
    out.push({
      id: "hoang-gia",
      armSpread: 0.18,
      pieces: [
        { part: "tunic", slot: "M_Top", mesh: tunic.mesh },
        { part: "skirt", slot: "M_Top", mesh: concat(tskirt) },
        ...belt(concat(tskirt), hemY + 0.045, 0.04, "M_Gold", false),
        { part: "trousers", slot: "M_Bottom", mesh: tr.mesh },
        { part: "boots", slot: "M_Shoe", mesh: boots.upper },
        { part: "soles", slot: "M_Sole", mesh: boots.sole },
        cape(),
        ...crown(),
      ],
      hideRegions: [
        REGION.chest,
        REGION.belly,
        REGION.upperArmTop,
        REGION.upperArmLow,
        REGION.forearm,
        REGION.hips,
        REGION.thighTop,
        REGION.thighLow,
        REGION.calf,
        REGION.foot,
      ],
    });
  }

  return out;
}

/** Vertices on open edges of a mesh (welded by position). */
function openEdgeVertices(m: MeshData): number[] {
  const key = (v: number) =>
    `${Math.round(m.pos[v * 3]! * 1e4)},${Math.round(m.pos[v * 3 + 1]! * 1e4)},${Math.round(m.pos[v * 3 + 2]! * 1e4)}`;
  const canon = new Map<string, number>();
  const c = (v: number) => {
    const k = key(v);
    let x = canon.get(k);
    if (x === undefined) canon.set(k, (x = v));
    return x;
  };
  const count = new Map<string, number>();
  for (let t = 0; t < m.index.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = c(m.index[t + e]!),
        b = c(m.index[t + ((e + 1) % 3)]!);
      const k = a < b ? `${a}_${b}` : `${b}_${a}`;
      count.set(k, (count.get(k) ?? 0) + 1);
    }
  }
  const out = new Set<number>();
  for (const [k, n] of count) {
    if (n !== 1) continue;
    const [a, b] = k.split("_").map(Number) as [number, number];
    out.add(a).add(b);
  }
  return [...out];
}

/** Splits triangles by a predicate on their vertices' y values. Returns [matching, rest]. */
function splitFaces(m: MeshData, pred: (ys: number[]) => boolean): MeshData[] {
  const a: number[] = [],
    b: number[] = [];
  for (let t = 0; t < m.index.length; t += 3) {
    const tri = [m.index[t]!, m.index[t + 1]!, m.index[t + 2]!];
    (pred(tri.map((v) => m.pos[v * 3 + 1]!)) ? a : b).push(...tri);
  }
  return [a, b].map((idx) => compact(m, idx));
}

function compact(m: MeshData, idx: number[]): MeshData {
  const map = new Map<number, number>();
  const src: number[] = [];
  const index = Uint32Array.from(
    idx.map((v) => {
      let i = map.get(v);
      if (i === undefined) {
        i = src.length;
        map.set(v, i);
        src.push(v);
      }
      return i;
    }),
  );
  const n = src.length;
  const out: MeshData = {
    pos: new Float32Array(n * 3),
    nrm: new Float32Array(n * 3),
    uv: new Float32Array(n * 2),
    joints: new Uint16Array(n * 4),
    weights: new Float32Array(n * 4),
    index,
  };
  src.forEach((v, i) => {
    out.pos.set(m.pos.subarray(v * 3, v * 3 + 3), i * 3);
    out.nrm.set(m.nrm.subarray(v * 3, v * 3 + 3), i * 3);
    out.uv.set(m.uv.subarray(v * 2, v * 2 + 2), i * 2);
    out.joints.set(m.joints.subarray(v * 4, v * 4 + 4), i * 4);
    out.weights.set(m.weights.subarray(v * 4, v * 4 + 4), i * 4);
  });
  return out;
}

/** Axis-aligned box (buckle, clasp). */
function box(
  c: [number, number, number],
  size: [number, number, number],
  w: Map<number, number>,
): MeshData {
  const [sx, sy, sz] = size.map((s) => s / 2) as [number, number, number];
  const faces: [number[], number[], number[]][] = [
    [
      [0, 0, 1],
      [1, 0, 0],
      [0, 1, 0],
    ],
    [
      [0, 0, -1],
      [-1, 0, 0],
      [0, 1, 0],
    ],
    [
      [1, 0, 0],
      [0, 0, -1],
      [0, 1, 0],
    ],
    [
      [-1, 0, 0],
      [0, 0, 1],
      [0, 1, 0],
    ],
    [
      [0, 1, 0],
      [1, 0, 0],
      [0, 0, -1],
    ],
    [
      [0, -1, 0],
      [1, 0, 0],
      [0, 0, 1],
    ],
  ];
  const m: MeshData = {
    pos: new Float32Array(24 * 3),
    nrm: new Float32Array(24 * 3),
    uv: new Float32Array(24 * 2),
    joints: new Uint16Array(24 * 4),
    weights: new Float32Array(24 * 4),
    index: new Uint32Array(36),
  };
  const top = [...w.entries()].slice(0, 4);
  faces.forEach(([n, u, v], fi) => {
    const corners = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    corners.forEach(([a, b], k) => {
      const i = fi * 4 + k;
      for (let d = 0; d < 3; d++) {
        const s = [sx, sy, sz][d]!;
        m.pos[i * 3 + d] = c[d]! + (n[d]! + u[d]! * a! + v[d]! * b!) * s;
        m.nrm[i * 3 + d] = n[d]!;
      }
      m.uv.set([(a! + 1) / 2, (b! + 1) / 2], i * 2);
      top.forEach(([jj, ww], q) => {
        m.joints[i * 4 + q] = jj;
        m.weights[i * 4 + q] = ww;
      });
    });
    m.index.set([fi * 4, fi * 4 + 1, fi * 4 + 2, fi * 4, fi * 4 + 2, fi * 4 + 3], fi * 6);
  });
  return m;
}

export { computeNormals };
