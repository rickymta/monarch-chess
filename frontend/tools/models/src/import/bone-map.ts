/**
 * Maps the bones of an externally rigged character (Mixamo, Meshy, Tripo, Blender exports…) onto
 * the standard UE-style names of `model-spec.ts` (spec §5).
 *
 * 1. Dictionary: the Mixamo naming (`mixamorig:LeftUpLeg`, with or without the prefix and the
 *    `mixamorig1:` variant) plus the Meshy spelling (`Spine01`, `Spine02`, `neck`). Meshy documents
 *    its skeleton as following Mixamo's bone names; the exact GLB node names are unverified.
 * 2. Heuristic, only for bones still missing: keywords in the name (hips/pelvis, spine/chest,
 *    neck, head, shoulder/clavicle, arm, forearm, hand, thigh/upleg, calf/leg, foot, toe/ball),
 *    L/R from the name or, as a last resort, the sign of the bind x (+X = left), and hierarchy:
 *    the arm chain is walked up from the hand, the leg chain from the foot, the spine is the path
 *    from the pelvis to the neck. Tripo's auto-rig names are not documented anywhere we could
 *    read, so this path is what Tripo files rely on.
 */
import { REQUIRED_BONES } from "../../../../apps/web/src/lobby/models/model-spec.ts";

export interface Joint {
  name: string;
  /** Index of the parent joint, -1 for a top-level joint. */
  parent: number;
  /** Bind-pose world position. */
  pos: readonly [number, number, number];
}

export interface BoneMapResult {
  /** Joint index → standard bone name. */
  names: Map<number, string>;
  /** REQUIRED_BONES that could not be mapped. */
  missing: string[];
  /** Standard names mapped by keyword/hierarchy rather than by the dictionary. */
  heuristic: string[];
  notes: string[];
}

/** Name without Mixamo/Armature prefix, lower case, letters and digits only. */
export function canonicalKey(name: string): string {
  return name
    .replace(/^mixamorig\d*[:_|]?/i, "")
    .replace(/^armature[|:_.]/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

type Side = "l" | "r";
const SIDES: readonly [string, Side][] = [
  ["left", "l"],
  ["right", "r"],
];

// Mixamo base name (after Left/Right) → standard base name.
const SIDED: Record<string, string> = {
  shoulder: "clavicle",
  arm: "upperarm",
  forearm: "lowerarm",
  hand: "hand",
  upleg: "thigh",
  leg: "calf",
  foot: "foot",
  toebase: "ball",
  toeend: "ball_leaf",
};
const FINGERS: Record<string, string> = {
  thumb: "thumb",
  index: "index",
  middle: "middle",
  ring: "ring",
  pinky: "pinky",
};

function buildDictionary(): Map<string, string> {
  const d = new Map<string, string>();
  const centre: Record<string, string> = {
    hips: "pelvis",
    spine: "spine_01",
    spine1: "spine_02",
    spine2: "spine_03",
    // Meshy spelling.
    spine01: "spine_02",
    spine02: "spine_03",
    neck: "neck_01",
    neck1: "neck_01",
    head: "Head",
    root: "root",
  };
  for (const [k, v] of Object.entries(centre)) d.set(k, v);
  for (const [word, s] of SIDES) {
    for (const [k, v] of Object.entries(SIDED)) d.set(`${word}${k}`, `${v}_${s}`);
    for (const [f, std] of Object.entries(FINGERS)) {
      for (let i = 1; i <= 4; i++) {
        const target = i === 4 ? `${std}_04_leaf_${s}` : `${std}_0${i}_${s}`;
        d.set(`${word}hand${f}${i}`, target);
      }
    }
  }
  return d;
}
const DICTIONARY = buildDictionary();

// ───────────────────────────────── heuristic ─────────────────────────────────

const PREFIX_TOKENS = new Set(["mixamorig", "armature", "bip", "bone", "def", "jnt", "j"]);
const END_TOKENS = new Set(["end", "top", "front", "nub", "leaf", "tip", "null", "twist", "roll"]);
const FINGER_TOKENS = new Set(["thumb", "index", "middle", "ring", "pinky", "pinkie", "finger"]);

/** Lower-case word tokens of a bone name (camelCase and separators split). */
export function tokens(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z]+/)
    .map((t) => t.toLowerCase())
    .filter((t) => t && !PREFIX_TOKENS.has(t));
}

function sideOfName(tok: string[], raw: string): Side | null {
  if (tok.includes("left") || tok[0] === "l" || tok[tok.length - 1] === "l") return "l";
  if (tok.includes("right") || tok[0] === "r" || tok[tok.length - 1] === "r") return "r";
  if (/(^|[._\-:\s])l($|[._\-:\s\d])/i.test(raw)) return "l";
  if (/(^|[._\-:\s])r($|[._\-:\s\d])/i.test(raw)) return "r";
  return null;
}

class Tree {
  readonly tok: string[][];
  readonly side: (Side | null)[];
  readonly children: number[][];
  readonly depth: number[];
  readonly joints: readonly Joint[];
  constructor(joints: readonly Joint[]) {
    this.joints = joints;
    this.tok = joints.map((j) => tokens(j.name));
    this.side = joints.map((j, i) => sideOfName(this.tok[i]!, j.name));
    this.children = joints.map(() => []);
    this.depth = joints.map(() => 0);
    joints.forEach((j, i) => {
      if (j.parent >= 0) this.children[j.parent]!.push(i);
    });
    const d = (i: number): number => {
      const p = joints[i]!.parent;
      return p < 0 ? 0 : d(p) + 1;
    };
    joints.forEach((_, i) => (this.depth[i] = d(i)));
  }
  has(i: number, ...words: string[]): boolean {
    return words.some((w) => this.tok[i]!.includes(w));
  }
  isEnd(i: number): boolean {
    return this.tok[i]!.some((t) => END_TOKENS.has(t));
  }
  isFinger(i: number): boolean {
    return this.tok[i]!.some((t) => FINGER_TOKENS.has(t));
  }
  parent(i: number): number {
    return this.joints[i]!.parent;
  }
  isAncestor(a: number, of: number): boolean {
    for (let p = this.parent(of); p >= 0; p = this.parent(p)) if (p === a) return true;
    return false;
  }
  descendants(i: number): number[] {
    const out: number[] = [];
    const walk = (k: number) => {
      for (const c of this.children[k]!) {
        out.push(c);
        walk(c);
      }
    };
    walk(i);
    return out;
  }
}

/** Fills `out` (standard name → joint index) for the bones the heuristic can recognise. */
function heuristic(
  joints: readonly Joint[],
  taken: ReadonlyMap<string, number>,
  notes: string[],
): Map<string, number> {
  const t = new Tree(joints);
  const out = new Map<string, number>(taken);
  const set = (std: string, i: number | undefined) => {
    if (i === undefined || i < 0 || out.has(std)) return;
    if ([...out.values()].includes(i)) return;
    out.set(std, i);
  };
  const all = joints.map((_, i) => i);
  const shallowest = (c: number[]) => c.sort((a, b) => t.depth[a]! - t.depth[b]!)[0];

  // Pelvis and head.
  set("pelvis", shallowest(all.filter((i) => t.has(i, "hips", "hip", "pelvis") && !t.isEnd(i))));
  set(
    "Head",
    shallowest(all.filter((i) => t.has(i, "head") && !t.isEnd(i) && !t.has(i, "eye", "jaw"))),
  );
  const pelvis = out.get("pelvis");
  const head = out.get("Head");
  set(
    "root",
    all.find((i) => t.tok[i]!.length === 1 && t.tok[i]![0] === "root"),
  );

  // Spine: the path pelvis → head, minus the neck.
  if (pelvis !== undefined && head !== undefined && t.isAncestor(pelvis, head)) {
    const path: number[] = [];
    for (let p = t.parent(head); p >= 0 && p !== pelvis; p = t.parent(p)) path.unshift(p);
    let neck = out.has("neck_01") ? out.get("neck_01")! : -1;
    if (neck < 0) {
      neck = path.find((i) => t.has(i, "neck")) ?? -1;
      // No neck keyword: the joint right below the head is the neck when the chain is long enough.
      if (neck < 0 && path.length >= 4) neck = path[path.length - 1]!;
    }
    set("neck_01", neck >= 0 ? neck : undefined);
    const spine = path.filter((i) => i !== neck && !(neck >= 0 && t.isAncestor(neck, i)));
    const free = [1, 2, 3].map((n) => `spine_0${n}`).filter((s) => !out.has(s));
    if (spine.length >= 3 && free.length > 0) {
      const picks = [
        spine[0]!,
        spine[Math.floor((spine.length - 1) / 2)]!,
        spine[spine.length - 1]!,
      ];
      ["spine_01", "spine_02", "spine_03"].forEach((s, k) => set(s, picks[k]));
    } else if (spine.length > 0 && free.length > 0) {
      notes.push(
        `only ${spine.length} spine bone(s) between pelvis and neck (${spine.map((i) => joints[i]!.name).join(", ")}); the standard needs 3`,
      );
    }
  }

  // Limbs, per side, walked from the hand / foot up the hierarchy.
  for (const s of ["l", "r"] as const) {
    const side = (i: number) => {
      const named = t.side[i];
      if (named) return named === s;
      return (
        joints[i]!.pos[0] > (pelvis !== undefined ? joints[pelvis]!.pos[0] : 0) === (s === "l")
      );
    };
    const hand = shallowest(
      all.filter((i) => t.has(i, "hand", "wrist") && !t.isFinger(i) && !t.isEnd(i) && side(i)),
    );
    if (hand !== undefined) {
      const kw = (words: string[], from: number) => (t.has(from, ...words) ? from : undefined);
      set(`hand_${s}`, hand);
      const lower = t.parent(hand);
      set(`lowerarm_${s}`, lower);
      const upper = lower >= 0 ? t.parent(lower) : -1;
      set(`upperarm_${s}`, upper);
      const clav = upper >= 0 ? t.parent(upper) : -1;
      const onSpine = [...out.entries()].some(
        ([k, v]) => v === clav && /^(spine|pelvis|neck)/.test(k),
      );
      if (clav >= 0 && !onSpine)
        set(`clavicle_${s}`, kw(["shoulder", "clavicle", "collar"], clav) ?? clav);
    }
    const foot = shallowest(
      all.filter(
        (i) => t.has(i, "foot", "ankle") && !t.has(i, "toe", "ball") && !t.isEnd(i) && side(i),
      ),
    );
    if (foot !== undefined) {
      set(`foot_${s}`, foot);
      const calf = t.parent(foot);
      set(`calf_${s}`, calf);
      set(`thigh_${s}`, calf >= 0 ? t.parent(calf) : -1);
      const kids = t.descendants(foot).filter((i) => !t.isEnd(i));
      const toe =
        kids.find((i) => t.has(i, "toe", "ball", "toes", "toebase")) ??
        (t.children[foot]!.length === 1 ? t.children[foot]![0] : undefined);
      set(`ball_${s}`, toe);
    }
  }
  return out;
}

// ──────────────────────────────────── API ────────────────────────────────────

export function mapBones(joints: readonly Joint[]): BoneMapResult {
  const notes: string[] = [];
  const found = new Map<string, number>(); // standard → joint
  joints.forEach((j, i) => {
    const std = DICTIONARY.get(canonicalKey(j.name));
    if (std && !found.has(std)) found.set(std, i);
  });
  const required = REQUIRED_BONES as readonly string[];
  const missingNow = () => required.filter((b) => !found.has(b) && !(b === "root"));
  let all = found;
  const heur: string[] = [];
  if (missingNow().length > 0) {
    all = heuristic(joints, found, notes);
    for (const k of all.keys()) if (!found.has(k)) heur.push(k);
  }
  // `root` is created by the importer when no joint is called root.
  const missing = required.filter((b) => b !== "root" && !all.has(b));
  const names = new Map<number, string>();
  for (const [std, i] of all) names.set(i, std);
  if (heur.length > 0) {
    notes.push(`mapped by keyword/hierarchy heuristic (check them): ${heur.join(", ")}`);
  }
  return { names, missing, heuristic: heur, notes };
}

/** Swaps every `_l` / `_r` suffix of the given names. */
export function swapSides(names: Map<number, string>): void {
  for (const [i, n] of names) {
    if (n.endsWith("_l")) names.set(i, `${n.slice(0, -2)}_r`);
    else if (n.endsWith("_r")) names.set(i, `${n.slice(0, -2)}_l`);
  }
}
