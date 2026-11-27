import {
  AnimationClip,
  Bone,
  BufferAttribute,
  BufferGeometry,
  Color,
  Euler,
  Group,
  Material,
  MeshStandardMaterial,
  Quaternion,
  QuaternionKeyframeTrack,
  Skeleton,
  SkinnedMesh,
  VectorKeyframeTrack,
  type Object3D,
} from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AvatarLook, BodyType } from "../avatar";
import { Raycaster, Vector3, Sphere } from "three";
import { createCharacter } from "./character-model";
import { refCount, setGltfLoaderForTests } from "./model-loader";
import {
  ANIMS_URL,
  BODY_HAIR,
  CAPE_SHADE,
  HAIR_GAIN,
  REQUIRED_BONES,
  SKIN_GAIN,
  characterUrl,
  npcUrl,
} from "./model-spec";

const LOOK: AvatarLook = {
  body: "nam",
  outfit: "thuong-phuc",
  colors: { top: "#3d7a6c", bottom: "#2b3440", hair: "#4a2f1d", skin: "#e3b48d" },
};

const CHILDREN: Record<string, string[]> = {
  root: ["pelvis"],
  pelvis: ["spine_01", "thigh_l"],
  spine_01: ["spine_02"],
  spine_02: ["spine_03"],
  spine_03: ["neck_01", "clavicle_r", "upperarm_l"],
  upperarm_l: ["lowerarm_l"],
  lowerarm_l: ["hand_l"],
  neck_01: ["Head"],
  clavicle_r: ["upperarm_r"],
  upperarm_r: ["lowerarm_r"],
  lowerarm_r: ["hand_r"],
};

function skinned(name: string, material: string, geometry?: BufferGeometry, bones: Bone[] = []) {
  const g = geometry ?? new BufferGeometry();
  if (!geometry) {
    g.setAttribute("position", new BufferAttribute(new Float32Array(9), 3));
    g.setAttribute("skinIndex", new BufferAttribute(new Uint16Array(12), 4));
    g.setAttribute("skinWeight", new BufferAttribute(new Float32Array(12), 4));
    g.setIndex([0, 1, 2]);
  }
  const mat = new MeshStandardMaterial({ color: "#ffffff" });
  mat.name = material;
  const mesh = new SkinnedMesh(g, mat);
  mesh.name = name;
  mesh.bind(new Skeleton(bones));
  return mesh;
}

function quatClip(name: string, bones: string[], angle: number) {
  const q = new Quaternion().setFromEuler(new Euler(angle, 0, 0));
  const tracks = bones.map(
    (b) => new QuaternionKeyframeTrack(`${b}.quaternion`, [0, 1], [0, 0, 0, 1, q.x, q.y, q.z, q.w]),
  );
  return new AnimationClip(name, 1, tracks);
}

function charGltf(body: BodyType): GLTF {
  const scene = new Group();
  const armature = new Group();
  armature.name = "Armature";
  scene.add(armature);
  const bones = new Map<string, Bone>();
  for (const n of REQUIRED_BONES) {
    const b = new Bone();
    b.name = n;
    bones.set(n, b);
  }
  armature.add(bones.get("root")!);
  for (const [p, kids] of Object.entries(CHILDREN)) {
    for (const k of kids) bones.get(p)!.add(bones.get(k)!);
  }
  bones.get("pelvis")!.position.set(0, 0.9, 0);
  bones.get("spine_01")!.position.set(0, 0.1, 0);
  bones.get("spine_03")!.quaternion.setFromEuler(new Euler(0.6, 0, 0));
  bones.get("neck_01")!.position.set(0, 0.2, 0);
  bones.get("Head")!.position.set(0, 0.1, 0);
  scene.updateMatrixWorld(true);
  const all = [...bones.values()];

  const bodyGeo = new BufferGeometry();
  bodyGeo.setAttribute("position", new BufferAttribute(new Float32Array(18), 3));
  bodyGeo.setAttribute("skinIndex", new BufferAttribute(new Uint16Array(24), 4));
  bodyGeo.setAttribute("skinWeight", new BufferAttribute(new Float32Array(24), 4));
  bodyGeo.setAttribute("_region", new BufferAttribute(new Uint8Array([2, 2, 2, 0, 0, 2]), 1));
  bodyGeo.setIndex([0, 1, 2, 3, 4, 5]);
  scene.add(skinned("Body", "M_Skin", bodyGeo, all));
  scene.add(skinned("Eyes", "M_Eyes", undefined, all));
  for (const h of BODY_HAIR[body]) scene.add(skinned(`Hair_${h}`, "M_Hair", undefined, all));
  const coat = skinned("Outfit_thuong-phuc_top", "M_Top", undefined, all);
  coat.userData.hideRegions = [2];
  const gown = skinned("Outfit_le-phuc_coat", "M_Top", undefined, all);
  gown.userData.hideRegions = [4];
  const cape = skinned("Outfit_le-phuc_cape", "M_Cape", undefined, all);
  cape.userData.hideRegions = [];
  gown.userData.armSpread = 0.3;
  scene.add(coat, gown, cape, skinned("Outfit_thuong-phuc_pants", "M_Bottom", undefined, all));
  return { scene, animations: [] } as unknown as GLTF;
}

function animsGltf(): GLTF {
  const names = ["pelvis", "thigh_l", "spine_01", "upperarm_r", "lowerarm_r", "hand_r"];
  const clips = [
    quatClip("idle", names, 0.05),
    quatClip("walk", names, 0.4),
    quatClip("run", names, 0.8),
    quatClip("talk", names, 0.1),
    quatClip("cheer", names, 1.0),
  ];
  // The wave clip also animates a leg: the runtime must keep only the right arm.
  const wave = quatClip("wave", ["upperarm_r", "hand_r", "thigh_l"], 1.2);
  wave.tracks.push(new VectorKeyframeTrack("hand_r.position", [0, 1], [0, 0, 0, 1, 1, 1]));
  clips.push(wave);
  clips.push(quatClip("hold", ["upperarm_l", "lowerarm_l", "hand_l", "thigh_l"], 1.1));
  return { scene: new Group(), animations: clips } as unknown as GLTF;
}

const loads: string[] = [];
let geometryDispose: ReturnType<typeof vi.spyOn> | undefined;

beforeEach(() => {
  loads.length = 0;
  const store = new Map<string, GLTF>();
  setGltfLoaderForTests(async (url) => {
    loads.push(url);
    await Promise.resolve();
    if (url === ANIMS_URL) return (store.get(url) ?? store.set(url, animsGltf()).get(url))!;
    const body: BodyType = url.includes("char-nu") ? "nu" : "nam";
    return (store.get(url) ?? store.set(url, charGltf(body)).get(url))!;
  });
});

afterEach(() => {
  geometryDispose?.mockRestore();
  setGltfLoaderForTests(undefined);
});

function node(c: { root: Group }, name: string): Object3D {
  const o = c.root.getObjectByName(name);
  if (!o) throw new Error(`missing ${name}`);
  return o;
}

async function make(look = LOOK, opts: Parameters<typeof createCharacter>[1] = {}) {
  const c = createCharacter(look, { quality: "high", ...opts });
  await c.ready;
  return c;
}

const flush = () => new Promise((r) => setTimeout(r, 0));

it("returns a root with a blob shadow at once and attaches the model when ready", async () => {
  const onReady = vi.fn();
  const c = createCharacter(LOOK, { onReady });
  expect(c.root.children.length).toBe(2); // blob shadow + pick proxy
  expect(c.parts()).toBeUndefined();
  await c.ready;
  expect(onReady).toHaveBeenCalledTimes(1);
  expect(c.root.getObjectByName("rig")).toBeDefined();
  expect(c.parts()?.rig.name).toBe("rig");
  expect(loads).toContain(characterUrl("nam", 0));
  c.dispose();
});

it("uses the LOD1 file in low quality", async () => {
  const c = await make(LOOK, { quality: "low" });
  expect(loads).toContain(characterUrl("nam", 1));
  c.dispose();
});

it("toggles outfit and hair nodes and filters the body index", async () => {
  const c = await make();
  const body = node(c, "Body") as SkinnedMesh;
  expect(node(c, "Outfit_thuong-phuc_top").visible).toBe(true);
  expect(node(c, "Outfit_le-phuc_coat").visible).toBe(false);
  expect(body.geometry.index!.count).toBe(3);
  expect(node(c, "Hair_SimpleParted").visible).toBe(true);
  expect(node(c, "Hair_Buzzed").visible).toBe(false);

  c.setLook({ ...LOOK, outfit: "le-phuc" });
  expect(node(c, "Outfit_thuong-phuc_top").visible).toBe(false);
  expect(node(c, "Outfit_le-phuc_coat").visible).toBe(true);
  expect(node(c, "Outfit_le-phuc_cape").visible).toBe(true);
  expect(body.geometry.index!.count).toBe(6);
  c.dispose();
});

it("honours the hair option", async () => {
  const c = await make(LOOK, { hair: "Beard" });
  expect(node(c, "Hair_Beard").visible).toBe(true);
  expect(node(c, "Hair_SimpleParted").visible).toBe(false);
  c.dispose();
});

it("applies setLook made before the model loaded", async () => {
  const c = createCharacter(LOOK);
  c.setLook({ ...LOOK, outfit: "le-phuc" });
  await c.ready;
  expect(node(c, "Outfit_le-phuc_coat").visible).toBe(true);
  c.dispose();
});

it("tints cloned materials per slot and leaves the cached originals alone", async () => {
  const c = await make({ ...LOOK, outfit: "le-phuc" });
  const mat = (name: string) => (node(c, name) as SkinnedMesh).material as MeshStandardMaterial;
  expect(mat("Body").color.getHex()).toBe(
    new Color(LOOK.colors.skin).multiplyScalar(SKIN_GAIN).getHex(),
  );
  expect(mat("Hair_SimpleParted").color.getHex()).toBe(
    new Color(LOOK.colors.hair).multiplyScalar(HAIR_GAIN).getHex(),
  );
  expect(mat("Outfit_le-phuc_coat").color.getHex()).toBe(new Color(LOOK.colors.top).getHex());
  expect(mat("Outfit_le-phuc_cape").color.getHex()).toBe(
    new Color(LOOK.colors.top).multiplyScalar(CAPE_SHADE).getHex(),
  );
  expect(mat("Eyes").color.getHex()).toBe(0xffffff);

  const orig = (await import("./model-loader")).loadGltf(characterUrl("nam", 0));
  const body = (await orig).scene.getObjectByName("Body") as SkinnedMesh;
  expect((body.material as MeshStandardMaterial).color.getHex()).toBe(0xffffff);
  expect(body.material).not.toBe(mat("Body"));

  c.setLook({ ...LOOK, outfit: "le-phuc", colors: { ...LOOK.colors, top: "#d8553f" } });
  expect(mat("Outfit_le-phuc_coat").color.getHex()).toBe(new Color("#d8553f").getHex());
  c.dispose();
});

it("swaps to the other body's file and disposes the old instance", async () => {
  const c = await make();
  const oldRig = c.parts()!.rig;
  expect(refCount(characterUrl("nam", 0))).toBe(1);
  c.setLook({ ...LOOK, body: "nu" });
  await vi.waitFor(() => expect(c.parts()!.rig).not.toBe(oldRig));
  expect(loads).toContain(characterUrl("nu", 0));
  expect(oldRig.parent).toBeNull();
  expect(refCount(characterUrl("nam", 0))).toBe(0);
  expect(refCount(characterUrl("nu", 0))).toBe(1);
  expect(node(c, "Hair_Long").visible).toBe(true);
  c.dispose();
  expect(refCount(characterUrl("nu", 0))).toBe(0);
});

it("blends locomotion from speed", async () => {
  const c = await make();
  for (let i = 0; i < 40; i++) c.update(0.1, 1);
  let w = c.debugWeights();
  expect(w.walk).toBeGreaterThan(0.8);
  expect(w.idle).toBeLessThan(0.05);
  for (let i = 0; i < 40; i++) c.update(0.1, 4.2);
  w = c.debugWeights();
  expect(w.run).toBeGreaterThan(0.95);
  expect(w.walk).toBeLessThan(0.05);
  expect(w.idle).toBeLessThan(0.01);
  for (let i = 0; i < 60; i++) c.update(0.1, 0);
  expect(c.debugWeights().idle).toBeGreaterThan(0.95);
  c.dispose();
});

it("blends talk over idle only", async () => {
  const c = await make();
  for (let i = 0; i < 10; i++) c.update(0.1, 0, { talk: 1 });
  const w = c.debugWeights();
  expect(w.talk).toBeGreaterThan(0.9);
  expect(w.idle).toBeLessThan(0.05);
  c.dispose();
});

it("wave only drives the right arm; cheer takes the whole body", async () => {
  const a = await make();
  const b = await make();
  for (let i = 0; i < 10; i++) {
    a.update(0.1, 0, { wave: 1 });
    b.update(0.1, 0);
  }
  const q = (c: typeof a, n: string) => c.parts()!.rig.getObjectByName(n)!.quaternion;
  expect(q(a, "thigh_l").angleTo(q(b, "thigh_l"))).toBeLessThan(1e-6);
  expect(q(a, "upperarm_r").angleTo(q(b, "upperarm_r"))).toBeGreaterThan(0.5);
  expect(a.debugWeights().wave).toBeGreaterThan(0.99);
  expect(a.debugWeights()["idle.armR"]).toBeLessThan(0.01);
  expect(a.debugWeights().idle).toBeGreaterThan(0.99);

  const d = await make();
  for (let i = 0; i < 10; i++) d.update(0.1, 0, { cheer: 1 });
  expect(d.debugWeights().cheer).toBeGreaterThan(0.99);
  expect(d.debugWeights().idle).toBeLessThan(0.01);
  expect(q(d, "thigh_l").angleTo(q(b, "thigh_l"))).toBeGreaterThan(0.5);
  [a, b, d].forEach((c) => c.dispose());
});

it("plays a one-shot gesture and returns to locomotion", async () => {
  const c = await make();
  c.play("wave");
  for (let i = 0; i < 5; i++) c.update(0.1, 0);
  expect(c.debugWeights().gesture).toBeGreaterThan(0.9);
  for (let i = 0; i < 20; i++) c.update(0.1, 0);
  expect(c.debugWeights().gesture).toBe(0);
  expect(c.debugWeights().idle).toBeGreaterThan(0.9);
  c.dispose();
});

it("turns neck and head about the world up axis, clamped", async () => {
  const a = await make();
  const b = await make();
  a.update(0.1, 0, { headYaw: 0.5 });
  b.update(0.1, 0);
  const wq = (c: typeof a, n: string) => {
    const o = c.parts()!.rig.getObjectByName(n)!;
    o.updateWorldMatrix(true, false);
    return o.getWorldQuaternion(new Quaternion());
  };
  const rel = (n: string, x = a, y = b) => wq(x, n).multiply(wq(y, n).invert());
  const headRel = rel("Head");
  expect(2 * Math.acos(Math.min(1, Math.abs(headRel.w)))).toBeCloseTo(0.5, 3);
  expect(headRel.y).toBeGreaterThan(0);
  expect(Math.abs(headRel.x) + Math.abs(headRel.z)).toBeLessThan(1e-4);
  const neckRel = rel("neck_01");
  expect(2 * Math.acos(Math.min(1, Math.abs(neckRel.w)))).toBeCloseTo(0.2, 3);

  const c = await make();
  c.update(0.1, 0, { headYaw: 3 });
  const clamped = wq(c, "Head").multiply(wq(b, "Head").invert());
  expect(2 * Math.acos(Math.min(1, Math.abs(clamped.w)))).toBeCloseTo((65 * Math.PI) / 180, 3);
  [a, b, c].forEach((x) => x.dispose());
});

it("parts anchors are children of the bones and aligned with the character root", async () => {
  const c = await make();
  const p = c.parts()!;
  expect(p.upper.parent?.name).toBe("spine_03");
  expect(p.head.parent?.name).toBe("Head");
  expect(p.armL.parent?.name).toBe("upperarm_l");
  expect(p.armR.parent?.name).toBe("upperarm_r");
  c.root.updateMatrixWorld(true);
  for (const g of [p.upper, p.head, p.armL, p.armR]) {
    const wq = g.getWorldQuaternion(new Quaternion());
    const rq = c.root.getWorldQuaternion(new Quaternion());
    expect(wq.angleTo(rq)).toBeLessThan(1e-5);
  }
  c.dispose();
});

it("falls back to the procedural character when loading fails", async () => {
  setGltfLoaderForTests(() => Promise.reject(new Error("404")));
  const onReady = vi.fn();
  const c = createCharacter(LOOK, { onReady });
  await c.ready;
  expect(onReady).toHaveBeenCalled();
  expect(c.root.getObjectByName("character")).toBeDefined();
  expect(c.parts()).toBeUndefined();
  c.setLook({ ...LOOK, outfit: "hoang-gia" });
  c.update(0.1, 1, { wave: 1 });
  c.faceToward(1, 0.1);
  c.dispose();
});

it("retries a failed load on the next character", async () => {
  let fail = true;
  const real = new Map<string, GLTF>();
  setGltfLoaderForTests(async (url) => {
    if (fail) throw new Error("x");
    const g = url === ANIMS_URL ? animsGltf() : charGltf("nam");
    return real.get(url) ?? real.set(url, g).get(url)!;
  });
  const a = createCharacter(LOOK);
  await a.ready;
  expect(a.parts()).toBeUndefined();
  fail = false;
  const b = await make();
  expect(b.parts()).toBeDefined();
  [a, b].forEach((x) => x.dispose());
});

it("dispose releases references and disposes only its own material clones", async () => {
  const a = await make();
  const b = await make();
  const url = characterUrl("nam", 0);
  expect(refCount(url)).toBe(2);
  const cloned = (a.root.getObjectByName("Body") as SkinnedMesh).material as Material;
  const spy = vi.spyOn(cloned, "dispose");
  const shared = (await import("./model-loader")).loadGltf(url);
  const srcGeo = ((await shared).scene.getObjectByName("Body") as SkinnedMesh).geometry;
  geometryDispose = vi.spyOn(srcGeo, "dispose");

  a.dispose();
  await flush();
  expect(spy).toHaveBeenCalled();
  expect(refCount(url)).toBe(1);
  expect(geometryDispose).not.toHaveBeenCalled();
  expect(a.root.parent).toBeNull();

  b.dispose();
  await flush();
  expect(refCount(url)).toBe(0);
  expect(geometryDispose).toHaveBeenCalled();
});

it("spreads the arms outward for outfits with armSpread, less while cheering", async () => {
  const a = await make({ ...LOOK, outfit: "le-phuc" });
  const b = await make();
  a.update(0.1, 0);
  b.update(0.1, 0);
  const wq = (c: typeof a, n: string) => {
    const o = c.parts()!.rig.getObjectByName(n)!;
    o.updateWorldMatrix(true, false);
    return o.getWorldQuaternion(new Quaternion());
  };
  const rel = (n: string) => wq(a, n).multiply(wq(b, n).invert());
  const l = rel("upperarm_l");
  const r = rel("upperarm_r");
  expect(2 * Math.acos(Math.min(1, Math.abs(l.w)))).toBeCloseTo(0.3, 3);
  expect(l.z * r.z).toBeLessThan(0); // opposite directions about forward
  expect(Math.abs(l.x) + Math.abs(l.y)).toBeLessThan(1e-4);
  expect(wq(a, "thigh_l").angleTo(wq(b, "thigh_l"))).toBeLessThan(1e-6);
  [a, b].forEach((c) => c.dispose());
});

it("reports mesh and triangle stats using the filtered body index", async () => {
  const c = await make();
  // Visible: Body (3 of 6 index entries kept = 1 tri), Eyes, 1 hair, top, pants = 5 meshes.
  expect(c.debugStats()).toEqual({ meshes: 9, visibleMeshes: 5, triangles: 1 + 4 });
  c.setLook({ ...LOOK, outfit: "le-phuc" });
  expect(c.debugStats().triangles).toBe(2 + 4);
  const early = createCharacter(LOOK);
  expect(early.debugStats().meshes).toBe(0);
  early.dispose();
  c.dispose();
});

it("hold drives only the left arm, loses to cheer and cancels left arm spread", async () => {
  const a = await make();
  const b = await make();
  for (let i = 0; i < 10; i++) {
    a.update(0.1, 0, { hold: 1 });
    b.update(0.1, 0);
  }
  const q = (c: typeof a, n: string) => c.parts()!.rig.getObjectByName(n)!.quaternion;
  expect(q(a, "thigh_l").angleTo(q(b, "thigh_l"))).toBeLessThan(1e-6);
  expect(q(a, "upperarm_r").angleTo(q(b, "upperarm_r"))).toBeLessThan(1e-6);
  expect(q(a, "upperarm_l").angleTo(q(b, "upperarm_l"))).toBeGreaterThan(0.5);
  expect(a.debugWeights().hold).toBeGreaterThan(0.99);
  expect(a.debugWeights()["idle.armL"]).toBeLessThan(0.01);

  const d = await make();
  for (let i = 0; i < 10; i++) d.update(0.1, 0, { hold: 1, cheer: 1 });
  expect(d.debugWeights().hold).toBe(0);
  expect(d.debugWeights().cheer).toBeGreaterThan(0.99);

  // Spread outfit: held left arm is not spread, the right one is.
  const s1 = await make({ ...LOOK, outfit: "le-phuc" });
  const s2 = await make({ ...LOOK, outfit: "le-phuc" });
  s1.update(0.1, 0, { hold: 1 });
  s2.update(0.1, 0, { hold: 1 });
  expect(q(s1, "upperarm_l").angleTo(q(s2, "upperarm_l"))).toBeLessThan(1e-9);
  const s3 = await make({ ...LOOK, outfit: "le-phuc" });
  const s4 = await make();
  s3.update(0.1, 0, { hold: 1 });
  s4.update(0.1, 0, { hold: 1 });
  expect(q(s3, "upperarm_l").angleTo(q(s4, "upperarm_l"))).toBeLessThan(1e-3);
  expect(q(s3, "upperarm_r").angleTo(q(s4, "upperarm_r"))).toBeGreaterThan(0.1);
  [a, b, d, s1, s2, s3, s4].forEach((c) => c.dispose());
});

it("parts include hand anchors under the hand bones", async () => {
  const c = await make();
  const p = c.parts()!;
  expect(p.handL.parent?.name).toBe("hand_l");
  expect(p.handR.parent?.name).toBe("hand_r");
  c.dispose();
});

it("accepts several hair styles and setHair", async () => {
  const c = await make(LOOK, { hair: ["Buzzed", "Beard"] });
  expect(node(c, "Hair_Buzzed").visible).toBe(true);
  expect(node(c, "Hair_Beard").visible).toBe(true);
  expect(node(c, "Hair_SimpleParted").visible).toBe(false);
  c.setHair("SimpleParted");
  expect(node(c, "Hair_SimpleParted").visible).toBe(true);
  expect(node(c, "Hair_Beard").visible).toBe(false);
  c.setHair(["Long"]); // not in this body's file: falls back to the default
  expect(node(c, "Hair_SimpleParted").visible).toBe(true);
  c.dispose();
});

it("picks the default LOD from role and quality", async () => {
  const urls = async (o: Parameters<typeof createCharacter>[1]) => {
    loads.length = 0;
    const c = await make(LOOK, o);
    c.dispose();
    return loads.filter((u) => u !== ANIMS_URL);
  };
  expect(await urls({ quality: "high" })).toEqual([characterUrl("nam", 0)]);
  expect(await urls({ quality: "high", role: "npc" })).toEqual([characterUrl("nam", 1)]);
  expect(await urls({ quality: "high", role: "figure" })).toEqual([characterUrl("nam", 1)]);
  expect(await urls({ quality: "low", role: "player" })).toEqual([characterUrl("nam", 1)]);
  expect(await urls({ quality: "high", role: "npc", lod: 0 })).toEqual([characterUrl("nam", 0)]);
});

function npcGltf(withAnims: boolean): GLTF {
  const scene = new Group();
  const armature = new Group();
  armature.name = "Armature";
  const bones = new Map<string, Bone>();
  for (const n of REQUIRED_BONES) {
    const b = new Bone();
    b.name = n;
    bones.set(n, b);
  }
  armature.add(bones.get("root")!);
  for (const [p, kids] of Object.entries(CHILDREN))
    for (const k of kids) bones.get(p)!.add(bones.get(k)!);
  bones.get("pelvis")!.position.set(0, 0.9, 0);
  scene.add(armature);
  scene.updateMatrixWorld(true);
  scene.add(skinned("Npc", "M_Npc", undefined, [...bones.values()]));
  return {
    scene,
    animations: withAnims ? [quatClip("idle", ["pelvis"], 0.2)] : [],
  } as unknown as GLTF;
}

it("loads an imported NPC model, ignores look changes and uses embedded animations", async () => {
  const npc = npcGltf(true);
  setGltfLoaderForTests(async (url) => {
    loads.push(url);
    if (url === npcUrl("npc-le-tan", 0)) return npc;
    throw new Error("unexpected " + url);
  });
  const c = await make(LOOK, { model: "npc-le-tan" });
  expect(loads).toEqual([npcUrl("npc-le-tan", 0)]); // anims.glb not needed
  expect(c.parts()).toBeDefined();
  const mat = (node(c, "Npc") as SkinnedMesh).material as MeshStandardMaterial;
  c.setLook({ ...LOOK, body: "nu", outfit: "hoang-gia" });
  expect((node(c, "Npc") as SkinnedMesh).material).toBe(mat);
  await flush();
  expect(loads.length).toBe(1);
  expect(mat.color.getHex()).toBe(0xffffff);
  c.update(0.1, 0);
  expect(c.debugWeights().idle).toBeGreaterThan(0.9);
  c.dispose();
  expect(npcUrl("npc-x", 1)).toBe("/models/characters/npc-x.lod1.glb");
});

it("falls back to anims.glb when an NPC file has no animations", async () => {
  const npc = npcGltf(false);
  const anims = animsGltf();
  setGltfLoaderForTests(async (url) => {
    loads.push(url);
    return url === ANIMS_URL ? anims : npc;
  });
  const c = await make(LOOK, { model: "npc-le-tan", role: "npc" });
  expect(loads).toContain(npcUrl("npc-le-tan", 1));
  expect(loads).toContain(ANIMS_URL);
  c.update(0.1, 0, { wave: 1 });
  expect(c.debugWeights().wave).toBeGreaterThan(0.9);
  c.dispose();
});

it("offsets from headYaw and armSpread never stack, including with dt = 0", async () => {
  const c = await make({ ...LOOK, outfit: "le-phuc" });
  const bones = ["neck_01", "Head", "upperarm_l", "upperarm_r"];
  const snap = () => bones.map((n) => c.parts()!.rig.getObjectByName(n)!.quaternion.clone());
  c.update(0.1, 0, { headYaw: 0.5 });
  const first = snap();
  for (let i = 0; i < 3; i++) c.update(0, 0, { headYaw: 0.5 });
  snap().forEach((q, n) => expect(q.angleTo(first[n]!)).toBeLessThan(1e-9));
  // Dropping and re-adding the head turn gives back exactly the same pose.
  c.update(0, 0, { headYaw: 0 });
  c.update(0, 0, { headYaw: 0.5 });
  snap().forEach((q, n) => expect(q.angleTo(first[n]!)).toBeLessThan(1e-9));
  c.dispose();
});

it("makes skinned meshes unpickable and exposes an invisible capsule proxy", async () => {
  const c = await make();
  c.root.updateMatrixWorld(true);
  expect(c.pickProxy.userData.pickProxy).toBe(true);
  expect(c.pickProxy.parent).toBe(c.root);
  const ray = new Raycaster(new Vector3(0, 0.9, 3), new Vector3(0, 0, -1));
  const hits = ray.intersectObject(c.root, true);
  expect(hits.length).toBeGreaterThan(0);
  expect(hits.every((h) => h.object === c.pickProxy)).toBe(true);
  // Not drawn, but the object itself stays visible so ancestor visibility checks pass.
  expect(c.pickProxy.visible).toBe(true);
  expect((c.pickProxy as unknown as { material: Material }).material.visible).toBe(false);
  c.dispose();
});

it("keeps frustum culling on with a padded bounding sphere", async () => {
  const c = await make();
  const body = node(c, "Body") as SkinnedMesh;
  expect(body.frustumCulled).toBe(true);
  const s = body.boundingSphere as Sphere;
  expect(s.radius).toBeCloseTo(1.3);
  expect(s.center.y).toBeCloseTo(0.95);
  c.update(0.1, 1);
  expect(body.boundingSphere).toBe(s);
  c.dispose();
});

it("shares untinted materials, the blob shadow and filtered indices between instances", async () => {
  const a = await make({ ...LOOK, outfit: "thuong-phuc" });
  const b = await make({ ...LOOK, outfit: "thuong-phuc" });
  const m = (c: typeof a, n: string) => (node(c, n) as SkinnedMesh).material;
  expect(m(a, "Eyes")).toBe(m(b, "Eyes"));
  expect(m(a, "Body")).not.toBe(m(b, "Body"));
  const sh = (c: typeof a) => (c.root.children[0] as unknown as { geometry: object }).geometry;
  expect(sh(a)).toBe(sh(b));
  const idx = (c: typeof a) => (node(c, "Body") as SkinnedMesh).geometry.index!.array;
  expect(idx(a)).toBe(idx(b));
  const geo = sh(a) as { dispose: () => void };
  const spy = vi.spyOn(geo, "dispose");
  a.dispose();
  expect(spy).not.toHaveBeenCalled();
  b.dispose();
  expect(spy).toHaveBeenCalled();
});

it("restarts a running gesture after a body swap", async () => {
  const c = await make();
  c.play("wave", { once: false });
  for (let i = 0; i < 5; i++) c.update(0.1, 0);
  expect(c.debugWeights().gesture).toBeGreaterThan(0.9);
  const old = c.parts()!.rig;
  c.setLook({ ...LOOK, body: "nu" });
  await vi.waitFor(() => expect(c.parts()!.rig).not.toBe(old));
  for (let i = 0; i < 5; i++) c.update(0.1, 0);
  expect(c.debugWeights().gesture).toBeGreaterThan(0.9);
  c.dispose();
});

it("play(cheer) uses its own action, separate from the cheer pose layer", async () => {
  const c = await make();
  c.play("cheer", { once: false });
  for (let i = 0; i < 5; i++) c.update(0.1, 0);
  expect(c.debugWeights().gesture).toBeGreaterThan(0.9);
  expect(c.debugWeights().cheer).toBe(0); // the pose layer is untouched
  for (let i = 0; i < 5; i++) c.update(0.1, 0, { cheer: 1 });
  const w = c.debugWeights();
  expect(w.gesture).toBeGreaterThan(0.9);
  c.dispose();
});

it("crossfades between gestures instead of cutting", async () => {
  const c = await make();
  c.play("wave", { once: false });
  for (let i = 0; i < 5; i++) c.update(0.1, 0);
  c.play("cheer", { once: false, fade: 1 });
  c.update(0.1, 0);
  // Mid-fade: the total gesture weight is still full, split over two actions.
  expect(c.debugWeights().gesture).toBeGreaterThan(0.9);
  for (let i = 0; i < 15; i++) c.update(0.1, 0);
  expect(c.debugWeights().gesture).toBeGreaterThan(0.9);
  c.dispose();
});

it("seeks looping clips to opts.phase on attach", async () => {
  const a = await make(LOOK, { phase: 0.5 });
  const b = await make(LOOK);
  a.update(0.01, 0);
  b.update(0.01, 0);
  const q = (c: typeof a) => c.parts()!.rig.getObjectByName("thigh_l")!.quaternion;
  expect(q(a).angleTo(q(b))).toBeGreaterThan(0.01);
  [a, b].forEach((c) => c.dispose());
});

it("releases the character file when only the animations fail to load", async () => {
  setGltfLoaderForTests(async (url) => {
    if (url === ANIMS_URL) throw new Error("no anims");
    return charGltf("nam");
  });
  const c = createCharacter(LOOK);
  await c.ready;
  await flush();
  expect(refCount(characterUrl("nam", 0))).toBe(0);
  expect(c.parts()).toBeUndefined();
  c.dispose();
});
