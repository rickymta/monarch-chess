/**
 * Intake of externally generated, auto-rigged character models (Tripo3D, Meshy, Mixamo…) into
 * the lobby model standard (spec §9/§10).
 *
 *   node src/import/index.ts <in.glb> --id npc-<name> [--body nam|nu] [--height 1.76]
 *
 * Writes `<id>.glb` + `<id>.lod1.glb` into `apps/web/public/models/characters/` (with the ten
 * standard clips baked onto the imported skeleton) and adds them to `manifest.json`.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Accessor, Buffer, Document, Material, Node, Primitive } from "@gltf-transform/core";
import { prune, simplifyPrimitive, weld } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";
import { Matrix4, Quaternion, Vector3 } from "three";
import {
  BUDGET,
  CLIP_NAMES,
  REQUIRED_BONES,
} from "../../../../apps/web/src/lobby/models/model-spec.ts";
import { computeNormals, concat, type MeshData } from "../build/mesh-data.ts";
import { newIO } from "../build/character.ts";
import { compress, finishTextures } from "../build/write.ts";
import { OUT_DIR } from "../paths.ts";
import { type Issue, validateNpcDocument } from "../validate.ts";
import { type Joint, mapBones, swapSides } from "./bone-map.ts";
import {
  type BakedClip,
  type ClipSource,
  type Rig,
  retargetClip,
  type Track,
  worldRest,
} from "./retarget.ts";

export const DEFAULT_HEIGHT = { nam: 1.76, nu: 1.71 } as const;
const ID_RE = /^npc-[a-z0-9-]+$/;
const Y = new Vector3(0, 1, 0);
/** Triangle targets a little under the budgets, so welding/quantisation never tips over. */
const TRI_TARGET = { 0: 26_000, 1: 11_800 } as const;
const MAX_JOINTS = BUDGET.maxJoints;
const ARM_WARN_DEG = 15;

export interface ImportOptions {
  input: string;
  id: string;
  body?: "nam" | "nu";
  /** Metres; defaults to the body's standard height. */
  height?: number;
  outDir?: string;
  /** Source of the standard clips; defaults to `<outDir>/anims.glb`. */
  animsPath?: string;
  log?: (line: string) => void;
}

export interface ImportResult {
  files: string[];
  warnings: string[];
  height: number;
  forward: string;
  tris: [number, number];
  bytes: [number, number];
  issues: Issue[];
}

// ─────────────────────────────── standard clips ───────────────────────────────

interface AnimSource {
  rig: Rig;
  clips: ClipSource[];
}

function flat(acc: Accessor): Float32Array {
  const size = acc.getElementSize();
  const out = new Float32Array(acc.getCount() * size);
  const el: number[] = [];
  for (let i = 0; i < acc.getCount(); i++) {
    acc.getElement(i, el);
    for (let k = 0; k < size; k++) out[i * size + k] = el[k]!;
  }
  return out;
}

async function loadAnimSource(path: string): Promise<AnimSource> {
  const doc = await newIO().read(path);
  const nodes = doc.getRoot().listNodes();
  const rootNode = nodes.find((n) => n.getName() === "root");
  if (!rootNode) throw new Error(`${path}: no "root" bone`);
  const bones: Rig["bones"] = [];
  const walk = (n: Node, parent: number) => {
    const q = new Quaternion().fromArray(n.getRotation());
    const p = new Vector3().fromArray(n.getTranslation());
    if (parent < 0) {
      // The top bone carries every transform above it (Armature).
      new Matrix4().fromArray(n.getWorldMatrix()).decompose(p, q, new Vector3());
    }
    bones.push({ name: n.getName(), parent, q, p });
    const idx = bones.length - 1;
    for (const c of n.listChildren()) walk(c, idx);
  };
  walk(rootNode, -1);

  const clips: ClipSource[] = [];
  for (const name of CLIP_NAMES) {
    const anim = doc
      .getRoot()
      .listAnimations()
      .find((a) => a.getName() === name);
    if (!anim) throw new Error(`${path}: clip "${name}" missing`);
    const rotation = new Map<string, Track>();
    const translation = new Map<string, Track>();
    let duration = 0;
    for (const ch of anim.listChannels()) {
      const node = ch.getTargetNode();
      const sampler = ch.getSampler();
      if (!node || !sampler) continue;
      if (sampler.getInterpolation() !== "LINEAR") {
        throw new Error(`${path}: clip "${name}" uses ${sampler.getInterpolation()} interpolation`);
      }
      const track = { times: flat(sampler.getInput()!), values: flat(sampler.getOutput()!) };
      duration = Math.max(duration, track.times[track.times.length - 1]!);
      if (ch.getTargetPath() === "rotation") rotation.set(node.getName(), track);
      else if (ch.getTargetPath() === "translation") translation.set(node.getName(), track);
    }
    clips.push({ name, duration, rotation, translation });
  }
  return { rig: { bones }, clips };
}

// ───────────────────────────────── source model ─────────────────────────────────

interface Vertex {
  pos: Float32Array;
  nrm: Float32Array | null;
  uv: Float32Array;
  joints: Uint16Array;
  weights: Float32Array;
  index: Uint32Array;
  material: Material | null;
  hadColor: boolean;
}

function readFloats(acc: Accessor | null, size: number, n: number): Float32Array | null {
  if (!acc) return null;
  const out = new Float32Array(n * size);
  const el: number[] = [];
  for (let i = 0; i < n; i++) {
    acc.getElement(i, el);
    for (let k = 0; k < size; k++) out[i * size + k] = el[k] ?? 0;
  }
  return out;
}

/** Top-4 influences out of up to 8 (JOINTS_0/1), renormalised. */
function readSkinData(prim: Primitive, n: number): { joints: Uint16Array; weights: Float32Array } {
  const j0 = readFloats(prim.getAttribute("JOINTS_0"), 4, n)!;
  const w0 = readFloats(prim.getAttribute("WEIGHTS_0"), 4, n)!;
  const j1 = readFloats(prim.getAttribute("JOINTS_1"), 4, n);
  const w1 = readFloats(prim.getAttribute("WEIGHTS_1"), 4, n);
  const joints = new Uint16Array(n * 4);
  const weights = new Float32Array(n * 4);
  for (let v = 0; v < n; v++) {
    const pairs: [number, number][] = [];
    for (let k = 0; k < 4; k++) {
      pairs.push([j0[v * 4 + k]!, w0[v * 4 + k]!]);
      if (j1 && w1) pairs.push([j1[v * 4 + k]!, w1[v * 4 + k]!]);
    }
    pairs.sort((a, b) => b[1] - a[1]);
    const top = pairs.slice(0, 4);
    const sum = top.reduce((s, p) => s + p[1], 0);
    for (let k = 0; k < 4; k++) {
      const [j, w] = top[k]!;
      joints[v * 4 + k] = w > 0 ? Math.round(j) : 0;
      weights[v * 4 + k] = sum > 0 ? w / sum : k === 0 ? 1 : 0;
    }
  }
  return { joints, weights };
}

// ───────────────────────────────── the build ─────────────────────────────────

interface Built {
  doc: Document;
  warnings: string[];
  height: number;
  forward: string;
}

interface OutBone {
  name: string;
  orig: number;
  parent: number;
  q: Quaternion;
  p: Vector3;
  /** World rest (unit scale). */
  wq: Quaternion;
  wp: Vector3;
}

const uniqueName = (taken: Set<string>, base: string, i: number): string => {
  let n = base || `bone_${i}`;
  if (taken.has(n) || n === "Npc") n = `${n}_${i}`;
  taken.add(n);
  return n;
};

/**
 * Normalises `bytes` into a document holding the skeleton, one `Npc` mesh node and (unless
 * `anims` is null) the baked clips. Called once per LOD: textures are processed afterwards.
 */
export async function buildNpcDocument(
  bytes: Uint8Array,
  opts: { body: "nam" | "nu"; height: number; anims: AnimSource | null },
): Promise<Built> {
  const warnings: string[] = [];
  const doc = await newIO()
    .readBinary(bytes)
    .catch((e: unknown) => {
      const msg = String(e);
      if (/draco/i.test(msg)) {
        throw new Error(
          `cannot read the file (${msg}). Draco-compressed GLBs are not supported here: export without Draco, or run gltf-transform copy first.`,
        );
      }
      throw e;
    });
  const root = doc.getRoot();

  // 1. Skin and bones.
  const skins = root.listSkins();
  if (skins.length === 0) {
    throw new Error("the file has no skin: export the model with the service's auto-rig applied");
  }
  if (skins.length > 1) {
    throw new Error(`the file has ${skins.length} skins; merge the character into a single skin`);
  }
  const skin = skins[0]!;
  const joints = skin.listJoints();
  const ibmAcc = skin.getInverseBindMatrices();
  if (!ibmAcc) throw new Error("the skin has no inverseBindMatrices");
  const jointIndex = new Map(joints.map((j, i) => [j, i]));
  const parentOf = joints.map((j) => {
    let p = j.getParentNode();
    while (p && !jointIndex.has(p)) p = p.getParentNode();
    return p ? jointIndex.get(p)! : -1;
  });
  const bindQ: Quaternion[] = [];
  const bindP: Vector3[] = [];
  const el: number[] = [];
  joints.forEach((_, i) => {
    ibmAcc.getElement(i, el);
    const m = new Matrix4().fromArray(el).invert();
    const q = new Quaternion();
    const p = new Vector3();
    m.decompose(p, q, new Vector3());
    bindQ.push(q);
    bindP.push(p);
  });

  const names = new Map<number, string>();
  {
    const info: Joint[] = joints.map((j, i) => ({
      name: j.getName(),
      parent: parentOf[i]!,
      pos: [bindP[i]!.x, bindP[i]!.y, bindP[i]!.z],
    }));
    const map = mapBones(info);
    if (map.missing.length > 0) {
      throw new Error(
        `cannot find ${map.missing.length} required bone(s): ${map.missing.join(", ")}.\n` +
          `${map.notes.join("\n")}\nSkeleton bones: ${joints.map((j) => j.getName()).join(", ")}`,
      );
    }
    for (const [i, n] of map.names) names.set(i, n);
    warnings.push(...map.notes);
  }
  const idx = (std: string): number => {
    for (const [i, n] of names) if (n === std) return i;
    return -1;
  };

  // 2. Geometry (bind pose, world space of the skin).
  const prims: Vertex[] = [];
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    if (node.getSkin() !== skin) {
      throw new Error(`mesh node "${node.getName()}" is not skinned to the character's skin`);
    }
    for (const prim of mesh.listPrimitives()) {
      if (prim.getMode() !== 4) {
        warnings.push(`mesh "${mesh.getName()}": non-triangle primitive skipped`);
        continue;
      }
      const posAcc = prim.getAttribute("POSITION");
      if (!posAcc || !prim.getAttribute("JOINTS_0") || !prim.getAttribute("WEIGHTS_0")) {
        throw new Error(
          `mesh "${mesh.getName()}" has a primitive without POSITION/JOINTS_0/WEIGHTS_0`,
        );
      }
      const n = posAcc.getCount();
      const ia = prim.getIndices();
      const index = new Uint32Array(ia ? ia.getCount() : n);
      for (let i = 0; i < index.length; i++) index[i] = ia ? ia.getScalar(i) : i;
      const skinData = readSkinData(prim, n);
      prims.push({
        pos: readFloats(posAcc, 3, n)!,
        nrm: readFloats(prim.getAttribute("NORMAL"), 3, n),
        uv: readFloats(prim.getAttribute("TEXCOORD_0"), 2, n) ?? new Float32Array(n * 2),
        ...skinData,
        index,
        material: prim.getMaterial(),
        hadColor: !!prim.getAttribute("COLOR_0"),
      });
    }
  }
  if (prims.length === 0) throw new Error("the file has no skinned triangle mesh");

  // 3. Orientation: up from pelvis → head, forward from the feet.
  const R = new Quaternion();
  const bp = (std: string) => bindP[idx(std)]!.clone();
  const up = bp("Head").sub(bp("pelvis"));
  const torso = up.length();
  up.normalize();
  if (up.angleTo(Y) > (25 * Math.PI) / 180) {
    R.setFromUnitVectors(up, Y);
    warnings.push(
      `the model is not Y-up (pelvis→head is ${((up.angleTo(Y) * 180) / Math.PI).toFixed(0)}° off); rotated upright`,
    );
  }
  const rot = (v: Vector3) => v.clone().applyQuaternion(R);
  const horiz = (v: Vector3) => new Vector3(v.x, 0, v.z);
  const footDir = new Vector3();
  for (const s of ["l", "r"]) {
    footDir.add(horiz(rot(bp(`ball_${s}`)).sub(rot(bp(`foot_${s}`)))));
  }
  const left = horiz(rot(bp("thigh_l")).sub(rot(bp("thigh_r")))).normalize();
  const nameForward = new Vector3().crossVectors(left, Y).normalize(); // left × up = forward
  let forward: Vector3;
  let forwardHow: string;
  if (footDir.length() > 0.03 * torso) {
    forward = footDir.normalize();
    forwardHow = "toes in front of the ankles";
    if (nameForward.lengthSq() > 0.5 && forward.dot(nameForward) < 0) {
      warnings.push(
        "left/right bone names disagree with the foot direction: the _l/_r labels will be swapped to match the geometry (left = +X when facing +Z)",
      );
      swapSides(names);
    }
  } else if (nameForward.lengthSq() > 0.5) {
    forward = nameForward;
    forwardHow = "left/right bone positions (toes too close to the ankles)";
  } else {
    forward = new Vector3(0, 0, 1);
    forwardHow = "assumed +Z (no usable foot or hip geometry)";
    warnings.push("cannot detect which way the model faces; assuming it already faces +Z");
  }
  const yaw = -Math.atan2(forward.x, forward.z);
  R.premultiply(new Quaternion().setFromAxisAngle(Y, yaw));
  const forwardDesc = `${forwardHow} (yaw ${((yaw * 180) / Math.PI).toFixed(0)}°)`;

  // 4. Scale and placement from the bind-pose bounds.
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pr of prims) {
    const v = new Vector3();
    for (let i = 0; i < pr.pos.length; i += 3) {
      v.set(pr.pos[i]!, pr.pos[i + 1]!, pr.pos[i + 2]!).applyQuaternion(R);
      minY = Math.min(minY, v.y);
      maxY = Math.max(maxY, v.y);
    }
  }
  const scale = opts.height / (maxY - minY);
  const centre = new Vector3();
  for (const s of ["l", "r"]) {
    centre.add(rot(bp(`foot_${s}`)));
  }
  centre.multiplyScalar(0.5);
  const offset = new Vector3(-centre.x * scale, -minY * scale, -centre.z * scale);
  const place = (p: Vector3) => p.clone().applyQuaternion(R).multiplyScalar(scale).add(offset);

  // 5. Skeleton: used joints + required ones + ancestors, under a `root`.
  const used = new Set<number>();
  for (const pr of prims) {
    for (let v = 0; v < pr.weights.length; v++) if (pr.weights[v]! > 0) used.add(pr.joints[v]!);
  }
  const keep = new Set<number>();
  const keepWithParents = (i: number) => {
    for (let k = i; k >= 0 && !keep.has(k); k = parentOf[k]!) keep.add(k);
  };
  for (const i of used) keepWithParents(i);
  for (const b of REQUIRED_BONES) if (b !== "root") keepWithParents(idx(b));
  let rootJoint = idx("root");
  if (rootJoint >= 0 && parentOf[rootJoint] !== -1) {
    names.delete(rootJoint);
    rootJoint = -1;
  }
  if (rootJoint >= 0) keepWithParents(rootJoint);

  const taken = new Set<string>(["Npc", "root"]);
  for (const n of names.values()) taken.add(n);
  const out: OutBone[] = [];
  const outOf = new Map<number, number>();
  const synth = rootJoint < 0;
  if (synth) {
    out.push({
      name: "root",
      orig: -1,
      parent: -1,
      q: new Quaternion(),
      p: new Vector3(),
      wq: new Quaternion(),
      wp: new Vector3(),
    });
  }
  const add = (i: number, parentOut: number) => {
    const wq = R.clone().multiply(bindQ[i]!);
    const wp = place(bindP[i]!);
    const pw = parentOut >= 0 ? out[parentOut]! : null;
    const inv = pw ? pw.wq.clone().invert() : null;
    const std = names.get(i);
    const name = std ?? uniqueName(taken, joints[i]!.getName(), i);
    out.push({
      name,
      orig: i,
      parent: parentOut,
      wq,
      wp,
      q: inv ? inv.clone().multiply(wq) : wq.clone(),
      p: pw ? wp.clone().sub(pw.wp).applyQuaternion(inv!) : wp.clone(),
    });
    outOf.set(i, out.length - 1);
    const me = out.length - 1;
    for (let c = 0; c < joints.length; c++) if (keep.has(c) && parentOf[c] === i) add(c, me);
  };
  for (let i = 0; i < joints.length; i++) {
    if (keep.has(i) && parentOf[i] === -1) add(i, synth ? 0 : -1);
  }
  if (out.length > MAX_JOINTS) {
    throw new Error(
      `${out.length} joints after pruning unused ones exceeds the limit of ${MAX_JOINTS}`,
    );
  }

  // 6. Pose check against the clips' rig.
  const armElevation = (get: (n: string) => Vector3): number[] =>
    ["l", "r"].map((s) => {
      const d = get(`hand_${s}`)
        .sub(get(`upperarm_${s}`))
        .normalize();
      return (Math.asin(Math.max(-1, Math.min(1, d.y))) * 180) / Math.PI;
    });
  const wpOf = (n: string) => out.find((b) => b.name === n)!.wp.clone();
  const tArm = armElevation(wpOf);
  let sArm = [0, 0];
  if (opts.anims) {
    const sr = worldRest(opts.anims.rig);
    sArm = armElevation((n) => sr.p[opts.anims!.rig.bones.findIndex((b) => b.name === n)]!.clone());
  }
  if (tArm.some((a, k) => Math.abs(a - sArm[k]!) > ARM_WARN_DEG)) {
    warnings.push(
      `A-pose detected: the arms point ${tArm.map((a) => a.toFixed(0)).join("°/")}° from horizontal, the standard rig ${sArm.map((a) => a.toFixed(0)).join("°/")}°. Clips are retargeted relative to the rest pose, so arms will hang lower than authored; re-export in T-pose for best results`,
    );
  }
  for (const pr of prims) {
    if (pr.hadColor && !pr.material?.getBaseColorTexture()) {
      warnings.push(
        "COLOR_0 vertex colours are dropped but the material has no base colour texture",
      );
      break;
    }
  }

  // 7. Rebuild the document: clear the source scene graph, keep materials and textures.
  for (const a of root.listAnimations()) {
    for (const ch of a.listChannels()) ch.dispose();
    for (const s of a.listSamplers()) s.dispose();
    a.dispose();
  }
  for (const n of root.listNodes()) n.dispose();
  for (const m of root.listMeshes()) m.dispose();
  for (const s of root.listSkins()) s.dispose();
  const scene = root.getDefaultScene() ?? root.listScenes()[0] ?? doc.createScene("Scene");
  root.setDefaultScene(scene);
  const buffer = root.listBuffers()[0] ?? doc.createBuffer();

  const nodes = out.map((b) => {
    const n = doc.createNode(b.name);
    n.setRotation([b.q.x, b.q.y, b.q.z, b.q.w]).setTranslation([b.p.x, b.p.y, b.p.z]);
    return n;
  });
  out.forEach((b, i) =>
    b.parent < 0 ? scene.addChild(nodes[i]!) : nodes[b.parent]!.addChild(nodes[i]!),
  );

  const newSkin = doc.createSkin("Skin");
  const ibm = new Float32Array(out.length * 16);
  out.forEach((b, i) => {
    newSkin.addJoint(nodes[i]!);
    const m = new Matrix4().compose(b.wp, b.wq, new Vector3(1, 1, 1)).invert();
    ibm.set(m.elements, i * 16);
  });
  newSkin.setInverseBindMatrices(
    doc.createAccessor().setArray(ibm).setType("MAT4").setBuffer(buffer),
  );

  // Mesh: one primitive per material.
  const byMaterial = new Map<Material | null, MeshData[]>();
  for (const pr of prims) {
    const n = pr.pos.length / 3;
    const pos = new Float32Array(n * 3);
    const nrm = new Float32Array(n * 3);
    const v = new Vector3();
    for (let i = 0; i < n; i++) {
      v.set(pr.pos[i * 3]!, pr.pos[i * 3 + 1]!, pr.pos[i * 3 + 2]!);
      place(v).toArray(pos, i * 3);
      if (pr.nrm) {
        v.set(pr.nrm[i * 3]!, pr.nrm[i * 3 + 1]!, pr.nrm[i * 3 + 2]!)
          .applyQuaternion(R)
          .normalize()
          .toArray(nrm, i * 3);
      }
    }
    const joints16 = new Uint16Array(n * 4);
    for (let i = 0; i < joints16.length; i++) {
      const w = pr.weights[i]!;
      const o = w > 0 ? outOf.get(pr.joints[i]!) : 0;
      if (w > 0 && o === undefined) throw new Error("internal: weighted joint was pruned");
      joints16[i] = o ?? 0;
    }
    const data: MeshData = {
      pos,
      nrm,
      uv: pr.uv as Float32Array<ArrayBuffer>,
      joints: joints16,
      weights: pr.weights as Float32Array<ArrayBuffer>,
      index: pr.index as Uint32Array<ArrayBuffer>,
    };
    if (!pr.nrm) computeNormals(data);
    byMaterial.set(pr.material, [...(byMaterial.get(pr.material) ?? []), data]);
  }
  if (byMaterial.size > BUDGET.maxVisibleMaterials) {
    throw new Error(
      `${byMaterial.size} materials exceeds the limit of ${BUDGET.maxVisibleMaterials}; merge materials/texture atlases before importing`,
    );
  }
  const acc = (
    arr: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>,
    type: "VEC2" | "VEC3" | "VEC4" | "SCALAR",
  ) => doc.createAccessor().setArray(arr).setType(type).setBuffer(buffer);
  const meshObj = doc.createMesh("Npc");
  let k = 0;
  for (const [mat, parts] of byMaterial) {
    const d = concat(parts);
    const material = mat ?? doc.createMaterial();
    material.setName(byMaterial.size === 1 ? "M_Npc" : `M_Npc_${k}`);
    k++;
    meshObj.addPrimitive(
      doc
        .createPrimitive()
        .setAttribute("POSITION", acc(d.pos, "VEC3"))
        .setAttribute("NORMAL", acc(d.nrm, "VEC3"))
        .setAttribute("TEXCOORD_0", acc(d.uv, "VEC2"))
        .setAttribute("JOINTS_0", acc(d.joints, "VEC4"))
        .setAttribute("WEIGHTS_0", acc(d.weights, "VEC4"))
        .setIndices(acc(d.index, "SCALAR"))
        .setMaterial(material),
    );
  }
  scene.addChild(doc.createNode("Npc").setMesh(meshObj).setSkin(newSkin));

  // 8. Clips.
  if (opts.anims) {
    const target: Rig = {
      bones: out.map((b) => ({ name: b.name, parent: b.parent, q: b.q, p: b.p })),
    };
    const sr = worldRest(opts.anims.rig);
    const tr = worldRest(target);
    const sP = opts.anims.rig.bones.findIndex((b) => b.name === "pelvis");
    const tP = target.bones.findIndex((b) => b.name === "pelvis");
    const hipScale = tr.p[tP]!.y / sr.p[sP]!.y;
    const skip = new Set(["root"]);
    const nodeOf = new Map(out.map((b, i) => [b.name, nodes[i]!]));
    for (const clip of opts.anims.clips) {
      const baked = retargetClip(opts.anims.rig, target, clip, { hipScale, skip });
      addAnimation(doc, baked, nodeOf, buffer);
    }
  }

  return { doc, warnings, height: opts.height, forward: forwardDesc };
}

function addAnimation(
  doc: Document,
  baked: BakedClip,
  nodeOf: Map<string, Node>,
  buffer: Buffer,
): void {
  const anim = doc.createAnimation(baked.name);
  const input = doc
    .createAccessor()
    .setArray(baked.times as Float32Array<ArrayBuffer>)
    .setType("SCALAR")
    .setBuffer(buffer);
  const channel = (node: Node, path: "rotation" | "translation", arr: Float32Array) => {
    const sampler = doc
      .createAnimationSampler()
      .setInput(input)
      .setOutput(
        doc
          .createAccessor()
          .setArray(arr as Float32Array<ArrayBuffer>)
          .setType(path === "rotation" ? "VEC4" : "VEC3")
          .setBuffer(buffer),
      )
      .setInterpolation("LINEAR");
    anim
      .addSampler(sampler)
      .addChannel(
        doc.createAnimationChannel().setTargetNode(node).setTargetPath(path).setSampler(sampler),
      );
  };
  for (const [name, arr] of baked.rotation) channel(nodeOf.get(name)!, "rotation", arr);
  for (const [name, arr] of baked.translation) channel(nodeOf.get(name)!, "translation", arr);
}

// ──────────────────────────── LODs, compression, output ────────────────────────────

function trisOf(doc: Document): number {
  let n = 0;
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of m.listPrimitives()) {
      n += (p.getIndices()?.getCount() ?? p.getAttribute("POSITION")!.getCount()) / 3;
    }
  }
  return Math.floor(n);
}

async function simplifyDoc(doc: Document, ratio: number): Promise<void> {
  await MeshoptSimplifier.ready;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      simplifyPrimitive(prim, {
        simplifier: MeshoptSimplifier,
        ratio,
        error: 0.01,
        lockBorder: false,
      });
    }
  }
}

/** Largest simplification ratio (≤ 1) that brings the welded mesh under `limit` triangles. */
async function fitRatio(
  bytes: Uint8Array,
  limit: number,
  base: Parameters<typeof buildNpcDocument>[1],
) {
  const trial = async (ratio: number) => {
    const { doc } = await buildNpcDocument(bytes, { ...base, anims: null });
    await doc.transform(weld());
    if (ratio < 1) await simplifyDoc(doc, ratio);
    await doc.transform(prune({ keepAttributes: true, keepExtras: true }));
    return trisOf(doc);
  };
  const full = await trial(1);
  if (full <= limit) return { ratio: 1, tris: full };
  let ratio = limit / full;
  for (let i = 0; i < 8; i++) {
    const tris = await trial(ratio);
    if (tris <= limit) return { ratio, tris };
    ratio *= 0.8;
  }
  return { ratio, tris: await trial(ratio) };
}

async function finish(
  bytes: Uint8Array,
  lod: 0 | 1,
  base: Parameters<typeof buildNpcDocument>[1],
): Promise<{ doc: Document; built: Built }> {
  const { ratio } = await fitRatio(bytes, TRI_TARGET[lod], base);
  const built = await buildNpcDocument(bytes, base);
  const doc = built.doc;
  await doc.transform(weld());
  if (ratio < 1) await simplifyDoc(doc, ratio);
  await shrinkTextures(doc, lod ? 512 : 1024);
  await finishTextures(doc, lod ? 512 : 1024);
  await compress(doc, { anims: true });
  return { doc, built };
}

/** Pre-pass: resize to a power of two (finishTextures only caps the size). */
async function shrinkTextures(doc: Document, max: number): Promise<void> {
  for (const tex of doc.getRoot().listTextures()) {
    const img = tex.getImage();
    if (!img) continue;
    const meta = await sharp(img).metadata();
    const w = meta.width ?? max;
    const target = Math.min(max, 2 ** Math.floor(Math.log2(Math.max(4, w))));
    if (target === w && tex.getMimeType() === "image/webp") continue;
    tex
      .setImage(new Uint8Array(await sharp(img).resize(target, target).png().toBuffer()))
      .setMimeType("image/png");
  }
}

function entryOf(name: string, bin: Uint8Array, doc: Document) {
  return {
    bytes: bin.byteLength,
    sha256: createHash("sha256").update(bin).digest("hex"),
    tris: trisOf(doc),
    textures: doc
      .getRoot()
      .listTextures()
      .map((t) => t.getName()),
    name,
  };
}

export async function importModel(opts: ImportOptions): Promise<ImportResult> {
  const log = opts.log ?? ((s: string) => console.log(s));
  if (!ID_RE.test(opts.id)) throw new Error(`--id must look like npc-<name> (got "${opts.id}")`);
  const body = opts.body ?? "nam";
  const height = opts.height ?? DEFAULT_HEIGHT[body];
  const outDir = opts.outDir ?? OUT_DIR;
  const animsPath = opts.animsPath ?? resolve(outDir, "anims.glb");
  if (!existsSync(animsPath)) {
    throw new Error(`${animsPath} not found: run "node src/build/index.ts" first`);
  }
  const bytes = new Uint8Array(readFileSync(opts.input));
  const anims = await loadAnimSource(animsPath);
  const base = { body, height, anims };

  const results: { name: string; bin: Uint8Array; doc: Document }[] = [];
  const warnings = new Set<string>();
  let forward = "";
  let outHeight = height;
  for (const lod of [0, 1] as const) {
    const { doc, built } = await finish(bytes, lod, base);
    built.warnings.forEach((w) => warnings.add(w));
    forward = built.forward;
    outHeight = built.height;
    const name = `${opts.id}${lod ? ".lod1" : ""}.glb`;
    const bin = await newIO().writeBinary(doc);
    results.push({ name, bin, doc });
  }

  // Validate what would be written (read back from the bytes).
  const issues: Issue[] = [];
  for (const [lod, r] of results.entries()) {
    const back = await newIO().readBinary(r.bin);
    issues.push(
      ...validateNpcDocument(back, { lod: lod as 0 | 1, bytes: r.bin.byteLength, name: r.name }),
    );
  }
  const errors = issues.filter((i) => i.level === "error");
  if (errors.length > 0) {
    throw new Error(
      `the imported model fails validation (nothing written):\n${errors.map((e) => `  ${e.file}: ${e.message}`).join("\n")}`,
    );
  }

  mkdirSync(outDir, { recursive: true });
  const manifestPath = resolve(outDir, "manifest.json");
  const manifest = existsSync(manifestPath)
    ? (JSON.parse(readFileSync(manifestPath, "utf8")) as {
        version: number;
        files: Record<string, unknown>;
        clips: string[];
      })
    : { version: 1, files: {}, clips: [...CLIP_NAMES] };
  for (const r of results) {
    writeFileSync(resolve(outDir, r.name), r.bin);
    const { name: _n, ...entry } = entryOf(r.name, r.bin, r.doc);
    void _n;
    manifest.files[r.name] = entry;
    log(`${r.name}: ${(r.bin.byteLength / 1024).toFixed(0)} KB, ${entry.tris} tris`);
  }
  manifest.files = Object.fromEntries(
    Object.entries(manifest.files).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  for (const w of warnings) log(`WARN ${w}`);
  for (const i of issues) log(`${i.level.toUpperCase()} ${i.file}: ${i.message}`);
  log(`facing: ${forward}; height ${outHeight.toFixed(2)} m`);
  return {
    files: results.map((r) => r.name),
    warnings: [...warnings],
    height: outHeight,
    forward,
    tris: [trisOf(results[0]!.doc), trisOf(results[1]!.doc)],
    bytes: [results[0]!.bin.byteLength, results[1]!.bin.byteLength],
    issues,
  };
}

// ──────────────────────────────────── CLI ────────────────────────────────────

function parseArgs(argv: string[]): ImportOptions {
  const o: Partial<ImportOptions> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--id") o.id = argv[++i];
    else if (a === "--body") o.body = argv[++i] as "nam" | "nu";
    else if (a === "--height") o.height = Number(argv[++i]);
    else if (a === "--out") o.outDir = resolve(argv[++i]!);
    else if (a === "--anims") o.animsPath = resolve(argv[++i]!);
    else if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
    else o.input = resolve(a);
  }
  if (!o.input || !o.id) {
    throw new Error(
      "usage: node src/import/index.ts <in.glb> --id npc-<name> [--body nam|nu] [--height 1.76]",
    );
  }
  if (o.body && o.body !== "nam" && o.body !== "nu") throw new Error("--body must be nam or nu");
  if (o.height !== undefined && !(o.height > 0.5 && o.height < 3)) {
    throw new Error("--height must be in metres (0.5..3)");
  }
  return o as ImportOptions;
}

if (import.meta.main) {
  try {
    await importModel(parseArgs(process.argv.slice(2)));
  } catch (e) {
    console.error(`import failed: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
