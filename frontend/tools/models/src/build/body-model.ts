import { REGION } from "../../../../apps/web/src/lobby/models/model-spec.ts";
import { type MeshData, vertexCount } from "./mesh-data.ts";

/**
 * Analysis of a bind-pose body mesh: welded topology (UV seams joined), smooth normals,
 * per-vertex anatomical features derived from skin weights, and body regions.
 */

/** Neck column used for regions and necklines (metres). */
export const NECK = { radius: 0.085, collarBelowJoint: 0.03 } as const;

export type Group =
  "head" | "neck" | "chest" | "belly" | "pelvis" | "arm" | "hand" | "leg" | "foot";

export interface Features {
  group: Group;
  /** -1 = character's right (−X), 1 = left (+X). */
  side: -1 | 1;
  /** Arm chain parameter: 0 shoulder, 1 elbow, 2 wrist, >2 hand (0 for non-arm vertices). */
  sArm: number;
  /** Leg chain parameter: 0 hip, 1 knee, 2 ankle, 2..3 foot (0 for non-leg vertices). */
  sLeg: number;
}

export interface Joints {
  names: string[];
  /** Bind-pose world position of each joint (from the inverse bind matrices). */
  pos: Float32Array;
  /** Bind-pose world matrices (column-major, 16 per joint). */
  world: Float32Array;
}

export interface Body {
  mesh: MeshData;
  joints: Joints;
  /** Index of the canonical (welded) vertex for each vertex. */
  canon: Uint32Array;
  /** Canonical vertex neighbours (only filled for canonical vertices). */
  nbr: Uint32Array[];
  /** Smooth normal per vertex (shared across seams). */
  normal: Float32Array;
  features: Features[];
  region: Uint8Array;
  /** Handy bind-pose heights. */
  y: {
    neck: number;
    chest: number;
    waist: number;
    pelvis: number;
    knee: number;
    ankle: number;
    head: number;
  };
  /** UV units per metre on the body atlas (texel density reference for generated parts). */
  uvPerMetre: number;
  jointIndex(name: string): number;
  jointPos(name: string): [number, number, number];
}

const GROUP_OF: [RegExp, Group][] = [
  [/^Head$/, "head"],
  [/^neck_01$/, "neck"],
  [/^(spine_02|spine_03|clavicle_[lr])$/, "chest"],
  [/^spine_01$/, "belly"],
  [/^(pelvis|root)$/, "pelvis"],
  [/^(upperarm|lowerarm)_[lr]$/, "arm"],
  [/^(hand|thumb|index|middle|ring|pinky)/, "hand"],
  [/^(thigh|calf)_[lr]$/, "leg"],
  [/^(foot|ball)/, "foot"],
];

function groupOf(name: string): Group {
  for (const [re, g] of GROUP_OF) if (re.test(name)) return g;
  return "pelvis";
}

export function analyseBody(mesh: MeshData, joints: Joints): Body {
  const n = vertexCount(mesh);
  const jIndex = new Map(joints.names.map((nm, i) => [nm, i]));
  const jointIndex = (name: string) => {
    const i = jIndex.get(name);
    if (i === undefined) throw new Error(`joint ${name} missing`);
    return i;
  };
  const jointPos = (name: string): [number, number, number] => {
    const i = jointIndex(name);
    return [joints.pos[i * 3]!, joints.pos[i * 3 + 1]!, joints.pos[i * 3 + 2]!];
  };

  // ---- Weld by position --------------------------------------------------------------------
  const key = new Map<string, number>();
  const canon = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(mesh.pos[i * 3]! * 1e5)},${Math.round(mesh.pos[i * 3 + 1]! * 1e5)},${Math.round(mesh.pos[i * 3 + 2]! * 1e5)}`;
    let c = key.get(k);
    if (c === undefined) key.set(k, (c = i));
    canon[i] = c;
  }
  const nbrSets: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
  const acc = new Float32Array(n * 3);
  let uvArea = 0;
  let worldArea = 0;
  for (let t = 0; t < mesh.index.length; t += 3) {
    const a = mesh.index[t]!,
      b = mesh.index[t + 1]!,
      c = mesh.index[t + 2]!;
    const ca = canon[a]!,
      cb = canon[b]!,
      cc = canon[c]!;
    nbrSets[ca]!.add(cb).add(cc);
    nbrSets[cb]!.add(ca).add(cc);
    nbrSets[cc]!.add(ca).add(cb);
    const p = mesh.pos;
    const e1 = [
      p[b * 3]! - p[a * 3]!,
      p[b * 3 + 1]! - p[a * 3 + 1]!,
      p[b * 3 + 2]! - p[a * 3 + 2]!,
    ];
    const e2 = [
      p[c * 3]! - p[a * 3]!,
      p[c * 3 + 1]! - p[a * 3 + 1]!,
      p[c * 3 + 2]! - p[a * 3 + 2]!,
    ];
    const nx = e1[1]! * e2[2]! - e1[2]! * e2[1]!;
    const ny = e1[2]! * e2[0]! - e1[0]! * e2[2]!;
    const nz = e1[0]! * e2[1]! - e1[1]! * e2[0]!;
    for (const v of [ca, cb, cc]) {
      acc[v * 3]! += nx;
      acc[v * 3 + 1]! += ny;
      acc[v * 3 + 2]! += nz;
    }
    worldArea += Math.hypot(nx, ny, nz) / 2;
    const u = mesh.uv;
    uvArea +=
      Math.abs(
        (u[b * 2]! - u[a * 2]!) * (u[c * 2 + 1]! - u[a * 2 + 1]!) -
          (u[c * 2]! - u[a * 2]!) * (u[b * 2 + 1]! - u[a * 2 + 1]!),
      ) / 2;
  }
  const normal = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const c = canon[i]!;
    const l = Math.hypot(acc[c * 3]!, acc[c * 3 + 1]!, acc[c * 3 + 2]!) || 1;
    normal[i * 3] = acc[c * 3]! / l;
    normal[i * 3 + 1] = acc[c * 3 + 1]! / l;
    normal[i * 3 + 2] = acc[c * 3 + 2]! / l;
  }
  const nbr = nbrSets.map((s) => Uint32Array.from(s));

  // ---- Features ----------------------------------------------------------------------------
  const S = { l: jointPos("upperarm_l"), r: jointPos("upperarm_r") };
  const E = { l: jointPos("lowerarm_l"), r: jointPos("lowerarm_r") };
  const W = { l: jointPos("hand_l"), r: jointPos("hand_r") };
  const H = { l: jointPos("thigh_l"), r: jointPos("thigh_r") };
  const K = { l: jointPos("calf_l"), r: jointPos("calf_r") };
  const A = { l: jointPos("foot_l"), r: jointPos("foot_r") };
  const proj = (v: number[], a: number[], b: number[]) => {
    const d = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
    const l2 = d[0]! ** 2 + d[1]! ** 2 + d[2]! ** 2;
    const t = ((v[0]! - a[0]!) * d[0]! + (v[1]! - a[1]!) * d[1]! + (v[2]! - a[2]!) * d[2]!) / l2;
    return Math.min(1, Math.max(0, t));
  };

  const features: Features[] = new Array(n);
  const groupNames = joints.names.map(groupOf);
  for (let i = 0; i < n; i++) {
    const g = new Map<Group, number>();
    let upper = 0,
      lower = 0,
      thigh = 0,
      calf = 0,
      left = 0,
      right = 0;
    for (let k = 0; k < 4; k++) {
      const w = mesh.weights[i * 4 + k]!;
      if (w <= 0) continue;
      const j = mesh.joints[i * 4 + k]!;
      const nm = joints.names[j]!;
      const grp = groupNames[j]!;
      g.set(grp, (g.get(grp) ?? 0) + w);
      if (/^upperarm/.test(nm)) upper += w;
      if (/^lowerarm/.test(nm)) lower += w;
      if (/^thigh/.test(nm)) thigh += w;
      if (/^calf/.test(nm)) calf += w;
      if (/_l$|_l_|_leaf_l$/.test(nm)) left += w;
      if (/_r$|_r_|_leaf_r$/.test(nm)) right += w;
    }
    let group: Group = "pelvis";
    let best = -1;
    for (const [grp, w] of g)
      if (w > best) {
        best = w;
        group = grp;
      }
    const v = [mesh.pos[i * 3]!, mesh.pos[i * 3 + 1]!, mesh.pos[i * 3 + 2]!];
    const side: -1 | 1 = left > right ? 1 : right > left ? -1 : v[0]! >= 0 ? 1 : -1;
    const s = side === 1 ? "l" : "r";
    let sArm = 0;
    let sLeg = 0;
    if (group === "arm" || group === "hand") {
      sArm =
        group === "hand"
          ? 2 + proj(v, W[s], [W[s][0] + (W[s][0] - E[s][0]), W[s][1], W[s][2]])
          : upper >= lower
            ? proj(v, S[s], E[s])
            : 1 + proj(v, E[s], W[s]);
    }
    if (group === "leg" || group === "foot") {
      sLeg =
        group === "foot"
          ? 2 + Math.min(1, Math.max(0, (A[s][1] - v[1]!) / 0.1))
          : thigh >= calf
            ? proj(v, H[s], K[s])
            : 1 + proj(v, K[s], A[s]);
    }
    features[i] = { group, side, sArm, sLeg };
  }

  const y = {
    head: jointPos("Head")[1],
    neck: jointPos("neck_01")[1],
    chest: (jointPos("spine_02")[1] + jointPos("spine_03")[1]) / 2,
    waist: jointPos("spine_01")[1],
    pelvis: jointPos("pelvis")[1],
    knee: (K.l[1] + K.r[1]) / 2,
    ankle: (A.l[1] + A.r[1]) / 2,
  };

  // ---- Regions -----------------------------------------------------------------------------
  const region = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const f = features[i]!;
    let r: number;
    switch (f.group) {
      case "head":
        r = REGION.headNeck;
        break;
      case "neck":
        r = mesh.pos[i * 3 + 1]! > y.neck + 0.035 ? REGION.headNeck : REGION.neckLow;
        break;
      case "chest":
        r = REGION.chest;
        break;
      case "belly":
        r = REGION.belly;
        break;
      case "pelvis":
        r = REGION.hips;
        break;
      case "arm":
        r = f.sArm < 0.5 ? REGION.upperArmTop : f.sArm < 1 ? REGION.upperArmLow : REGION.forearm;
        break;
      case "hand":
        r = REGION.hand;
        break;
      case "leg":
        r = f.sLeg < 0.45 ? REGION.thighTop : f.sLeg < 1 ? REGION.thighLow : REGION.calf;
        break;
      case "foot":
        r = REGION.foot;
        break;
    }
    region[i] = r;
  }
  // The neck column (inside a cylinder around the neck, above the collar line) is "neckLow"
  // whatever bone drives it, so round necklines can sit at the collar line.
  const neckJ = jointPos("neck_01");
  const collarY = neckJ[1] - NECK.collarBelowJoint;
  for (let i = 0; i < n; i++) {
    const dx = mesh.pos[i * 3]! - neckJ[0],
      dz = mesh.pos[i * 3 + 2]! - neckJ[2];
    if (
      region[i] === REGION.chest &&
      Math.hypot(dx, dz) < NECK.radius &&
      mesh.pos[i * 3 + 1]! > collarY
    )
      region[i] = REGION.neckLow;
  }
  // Seam copies must agree.
  for (let i = 0; i < n; i++) region[i] = region[canon[i]!]!;

  return {
    mesh,
    joints,
    canon,
    nbr,
    normal,
    features,
    region,
    y,
    uvPerMetre: Math.sqrt(uvArea / worldArea),
    jointIndex,
    jointPos,
  };
}
