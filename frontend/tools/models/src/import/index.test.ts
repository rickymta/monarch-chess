import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Document, type Accessor } from "@gltf-transform/core";
import { Quaternion, Vector3 } from "three";
import { afterAll, describe, expect, it } from "vitest";
import { CLIP_NAMES } from "../../../../apps/web/src/lobby/models/model-spec.ts";
import { newIO } from "../build/character.ts";
import { OUT_DIR } from "../paths.ts";
import { skinnedBounds, validateModelDir, validateNpcDocument } from "../validate.ts";
import { importModel } from "./index.ts";
import { poseWorldPositions, sampleQuat, sampleVec3, type Rig } from "./retarget.ts";

const ANIMS = path.join(OUT_DIR, "anims.glb");
const tmp = mkdtempSync(path.join(tmpdir(), "npc-import-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const MIXAMO: Record<string, string> = {
  root: "Rig",
  pelvis: "Hips",
  spine_01: "Spine",
  spine_02: "Spine1",
  spine_03: "Spine2",
  neck_01: "Neck",
  Head: "Head",
};
for (const [s, side] of [
  ["l", "Left"],
  ["r", "Right"],
] as const) {
  Object.assign(MIXAMO, {
    [`clavicle_${s}`]: `${side}Shoulder`,
    [`upperarm_${s}`]: `${side}Arm`,
    [`lowerarm_${s}`]: `${side}ForeArm`,
    [`hand_${s}`]: `${side}Hand`,
    [`thigh_${s}`]: `${side}UpLeg`,
    [`calf_${s}`]: `${side}Leg`,
    [`foot_${s}`]: `${side}Foot`,
    [`ball_${s}`]: `${side}ToeBase`,
    [`ball_leaf_${s}`]: `${side}Toe_End`,
  });
  for (const [f, name] of [
    ["thumb", "Thumb"],
    ["index", "Index"],
    ["middle", "Middle"],
    ["ring", "Ring"],
    ["pinky", "Pinky"],
  ] as const) {
    for (const n of [1, 2, 3]) MIXAMO[`${f}_0${n}_${s}`] = `${side}Hand${name}${n}`;
    MIXAMO[`${f}_04_leaf_${s}`] = `${side}Hand${name}4`;
  }
}

function flatten(acc: Accessor): number[] {
  const size = acc.getElementSize();
  const out: number[] = [];
  const el: number[] = [];
  for (let i = 0; i < acc.getCount(); i++) {
    acc.getElement(i, el);
    for (let k = 0; k < size; k++) out.push(el[k]!);
  }
  return out;
}

/**
 * A "foreign" model made from char-nam.glb: Mixamo bone names under a `mixamorig:` prefix, the
 * root joint renamed (Mixamo has none called root), in centimetres and turned 180° about Y
 * (facing -Z).
 */
async function makeForeign(): Promise<Uint8Array> {
  const doc = await newIO().read(path.join(OUT_DIR, "char-nam.glb"));
  const root = doc.getRoot();
  for (const n of root.listNodes()) {
    if (n.getMesh() && !["Body", "Eyes", "Brows"].includes(n.getName())) n.dispose();
  }
  const skin = root.listSkins()[0]!;
  for (const j of skin.listJoints()) {
    const m = MIXAMO[j.getName()];
    if (m) j.setName(`mixamorig:${m}`);
  }
  const k = 100;
  const buffer = root.listBuffers()[0]!;
  const f32 = (arr: number[], type: "VEC3" | "MAT4") =>
    doc.createAccessor().setArray(new Float32Array(arr)).setType(type).setBuffer(buffer);
  for (const node of root.listNodes()) {
    for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      const pos = flatten(prim.getAttribute("POSITION")!);
      const nrm = flatten(prim.getAttribute("NORMAL")!);
      const p2 = pos.map((v, i) => (i % 3 === 1 ? v * k : -v * k));
      const n2 = nrm.map((v, i) => (i % 3 === 1 ? v : -v));
      prim.setAttribute("POSITION", f32(p2, "VEC3")).setAttribute("NORMAL", f32(n2, "VEC3"));
      for (const sem of prim.listSemantics()) if (sem.startsWith("_")) prim.setAttribute(sem, null);
    }
  }
  // IBM' = IBM · T⁻¹ with T = turn 180° about Y, scale 100 (column-major diag(-1,1,-1,100)/100).
  const tInv = [-0.01, 0, 0, 0, 0, 0.01, 0, 0, 0, 0, -0.01, 0, 0, 0, 0, 1];
  const ibm = skin.getInverseBindMatrices()!;
  const all: number[] = [];
  const el: number[] = [];
  for (let n = 0; n < ibm.getCount(); n++) {
    ibm.getElement(n, el);
    const o = new Array<number>(16).fill(0);
    for (let c = 0; c < 4; c++)
      for (let r = 0; r < 4; r++)
        for (let i = 0; i < 4; i++) o[c * 4 + r]! += el[i * 4 + r]! * tInv[c * 4 + i]!;
    all.push(...o);
  }
  skin.setInverseBindMatrices(f32(all, "MAT4"));
  const armature = root.listNodes().find((n) => n.getName() === "Armature")!;
  armature.setRotation([0, 1, 0, 0]).setScale([k, k, k]);
  for (const e of root.listExtensionsUsed()) {
    if (e.extensionName !== "EXT_texture_webp") e.dispose();
  }
  return newIO().writeBinary(doc);
}

function rigOf(doc: Document): Rig {
  const joints = doc.getRoot().listSkins()[0]!.listJoints();
  return {
    bones: joints.map((j) => ({
      name: j.getName(),
      parent: joints.indexOf(j.getParentNode()!),
      q: new Quaternion().fromArray(j.getRotation()),
      p: new Vector3().fromArray(j.getTranslation()),
    })),
  };
}

describe("importModel", async () => {
  const input = path.join(tmp, "foreign.glb");
  writeFileSync(input, await makeForeign());
  const logs: string[] = [];
  const result = await importModel({
    input,
    id: "npc-test",
    body: "nam",
    height: 1.76,
    outDir: tmp,
    animsPath: ANIMS,
    log: (l) => logs.push(l),
  });
  const read = (name: string) =>
    newIO().readBinary(new Uint8Array(readFileSync(path.join(tmp, name))));

  it("writes both LODs and a manifest", () => {
    expect(result.files).toEqual(["npc-test.glb", "npc-test.lod1.glb"]);
    const manifest = JSON.parse(readFileSync(path.join(tmp, "manifest.json"), "utf8"));
    expect(Object.keys(manifest.files)).toEqual(["npc-test.glb", "npc-test.lod1.glb"]);
    expect(manifest.clips).toEqual([...CLIP_NAMES]);
  });

  it("produces files the validator accepts", async () => {
    for (const [lod, name] of ["npc-test.glb", "npc-test.lod1.glb"].entries()) {
      const doc = await read(name);
      const size = readFileSync(path.join(tmp, name)).byteLength;
      const issues = validateNpcDocument(doc, { lod: lod as 0 | 1, bytes: size, name });
      expect(issues.filter((i) => i.level === "error")).toEqual([]);
    }
  });

  it("faces +Z, stands on y = 0 and has the requested height", async () => {
    const doc = await read("npc-test.glb");
    const nodes = doc.getRoot().listNodes();
    const b = skinnedBounds(nodes.find((n) => n.getName() === "Npc")!);
    expect(b.max[1]! - b.min[1]!).toBeCloseTo(1.76, 2);
    expect(Math.abs(b.min[1]!)).toBeLessThan(0.01);
    const world = (n: string) => nodes.find((x) => x.getName() === n)!.getWorldTranslation();
    expect(world("ball_l")[2]!).toBeGreaterThan(world("foot_l")[2]! + 0.05);
    expect(world("hand_l")[0]!).toBeGreaterThan(0.3); // left = +X
    expect(world("hand_r")[0]!).toBeLessThan(-0.3);
    expect((world("foot_l")[0]! + world("foot_r")[0]!) / 2).toBeCloseTo(0, 2);
    const mats = doc
      .getRoot()
      .listMaterials()
      .map((m) => m.getName());
    expect(mats.every((n) => /^M_Npc(_\d+)?$/.test(n))).toBe(true);
  });

  it("embeds all ten clips, retargeted so the wave raises the right hand", async () => {
    const doc = await read("npc-test.glb");
    const anims = doc.getRoot().listAnimations();
    expect(anims.map((a) => a.getName()).sort()).toEqual([...CLIP_NAMES].sort());
    const rig = rigOf(doc);
    const wave = anims.find((a) => a.getName() === "wave")!;
    const rotations = new Map<string, Quaternion>();
    const translations = new Map<string, Vector3>();
    for (const ch of wave.listChannels()) {
      const name = ch.getTargetNode()!.getName();
      const s = ch.getSampler()!;
      const track = { times: flatten(s.getInput()!), values: flatten(s.getOutput()!) };
      if (ch.getTargetPath() === "rotation") {
        rotations.set(name, sampleQuat(track, 1.1, new Quaternion()));
      } else translations.set(name, sampleVec3(track, 1.1, new Vector3()));
    }
    const pose = poseWorldPositions(rig, rotations, translations);
    expect(pose.get("hand_r")!.y).toBeGreaterThan(pose.get("Head")!.y);
    const rest = poseWorldPositions(rig, new Map());
    expect(Math.abs(pose.get("pelvis")!.y - rest.get("pelvis")!.y)).toBeLessThan(0.1);
  });

  it("is accepted by validateModelDir instead of being skipped", async () => {
    const issues = await validateModelDir(tmp);
    expect(issues.filter((i) => i.level === "error" && i.file.startsWith("npc-"))).toEqual([]);
    expect(
      issues.some((i) => i.file.startsWith("npc-") && i.message.includes("unrecognised")),
    ).toBe(false);
  });

  it("reports how it found the facing direction", () => {
    expect(result.forward).toContain("toes in front of the ankles");
    expect(logs.join("\n")).toContain("npc-test.glb");
  });

  it("rejects a file without a skin", async () => {
    const doc = new Document();
    doc.createScene();
    const file = path.join(tmp, "static.glb");
    writeFileSync(file, await newIO().writeBinary(doc));
    await expect(
      importModel({ input: file, id: "npc-static", outDir: tmp, animsPath: ANIMS }),
    ).rejects.toThrow(/no skin/);
  });

  it("rejects a bad id", async () => {
    await expect(
      importModel({ input, id: "le-tan", outDir: tmp, animsPath: ANIMS }),
    ).rejects.toThrow(/npc-<name>/);
  });
});
