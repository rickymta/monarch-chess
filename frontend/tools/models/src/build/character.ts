import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  type Document,
  type Material,
  NodeIO,
  type Node,
  type Primitive,
  type Skin,
  type Texture,
} from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRTextureTransform } from "@gltf-transform/extensions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import { Matrix3, Matrix4, Vector3 } from "three";
import type { BodyType } from "../../../../apps/web/src/lobby/avatar-data.ts";
import {
  BODY_HAIR,
  type HairStyle,
  type MaterialSlot,
} from "../../../../apps/web/src/lobby/models/model-spec.ts";
import { CACHE_DIR, UBC_DIR } from "../paths.ts";
import { analyseBody, type Body, type Joints } from "./body-model.ts";
import { addSkinnedMesh, concat, type MeshData, readPrimitive } from "./mesh-data.ts";
import { buildOutfits } from "./outfits.ts";
import { decode, fabric, neutraliseHair, neutraliseSkin, webp } from "./textures.ts";

/** Uniform scale from the source (~1.81 m / 1.77 m) to game height (~1.76 / 1.71). */
export const GAME_SCALE = 0.97;

const SRC = {
  nam: {
    file: "Superhero_Male_FullBody.gltf",
    skin: "T_Superhero_Male_Ligh.png",
    bodyNode: "SuperHero_Male",
    browsNode: "Eyebrows",
  },
  nu: {
    file: "Superhero_Female_FullBody.gltf",
    skin: "T_Superhero_Female_Light_BaseColor.png",
    bodyNode: "Superhero_Female",
    browsNode: "Eyebrows",
  },
} as const;

/**
 * The Godot glTF export references a couple of texture files under slightly different names;
 * stage everything into one folder so the glTF reader resolves every URI.
 */
function stage(): string {
  const dir = resolve(CACHE_DIR, "stage");
  mkdirSync(dir, { recursive: true });
  const base = resolve(UBC_DIR, "Base Characters");
  const copyAll = (from: string) => {
    for (const f of readdirSync(from))
      if (/\.(gltf|bin|png)$/.test(f)) copyFileSync(resolve(from, f), resolve(dir, f));
  };
  copyAll(resolve(base, "Godot - UE"));
  copyAll(resolve(base, "Textures"));
  copyAll(resolve(base, "Textures/Normals Unity - Godot")); // OpenGL (+Y) normals = glTF convention
  const aliases: [string, string][] = [
    ["T_Hair_1_Normal_png.png", "T_Hair_1_Normal.png"],
    ["T_Eye_Normal_png.png", "T_Eye_Normal.png"],
  ];
  for (const [alias, real] of aliases) {
    if (!existsSync(resolve(dir, alias))) copyFileSync(resolve(dir, real), resolve(dir, alias));
  }
  return dir;
}

const HAIR_DIR = () => resolve(UBC_DIR, "Hairstyles/Rigged to Head Bone/glTF (Godot -Unreal)");

export function newIO(): NodeIO {
  return new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });
}

/** Fabric texture repeats per body-atlas UV unit (weave ≈ 3 mm). */
export const FABRIC_REPEAT = 14;

function jointsOf(skin: Skin): Joints {
  const nodes = skin.listJoints();
  const ibm = skin.getInverseBindMatrices()!;
  const world = new Float32Array(nodes.length * 16);
  const pos = new Float32Array(nodes.length * 3);
  const m = new Matrix4();
  const el: number[] = [];
  nodes.forEach((_, i) => {
    ibm.getElement(i, el);
    m.fromArray(el).invert();
    world.set(m.elements, i * 16);
    pos.set([m.elements[12]!, m.elements[13]!, m.elements[14]!], i * 3);
  });
  return { names: nodes.map((n) => n.getName()), pos, world };
}

/** Moves a mesh skinned to another (same-named) skeleton onto `joints` at rest. */
function rebind(m: MeshData, fromSkin: Skin, to: Joints): void {
  const names = fromSkin.listJoints().map((n) => n.getName());
  const ibm = fromSkin.getInverseBindMatrices()!;
  const el: number[] = [];
  const toIdx = new Map(to.names.map((n, i) => [n, i]));
  const remap = names.map((n) => {
    const i = toIdx.get(n);
    if (i === undefined) throw new Error(`bone ${n} not in target skeleton`);
    return i;
  });
  const per = names.map((_, i) => {
    ibm.getElement(i, el);
    const t = new Matrix4().fromArray(
      to.world.subarray(remap[i]! * 16, remap[i]! * 16 + 16) as unknown as number[],
    );
    return t.multiply(new Matrix4().fromArray(el));
  });
  const v = new Vector3();
  const nv = new Vector3();
  const acc = new Matrix4();
  const nm = new Matrix3();
  for (let i = 0; i < m.pos.length / 3; i++) {
    acc.set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = m.weights[i * 4 + k]!;
      if (!w) continue;
      const e = per[m.joints[i * 4 + k]!]!.elements;
      for (let q = 0; q < 16; q++) acc.elements[q]! += e[q]! * w;
    }
    v.fromArray(m.pos, i * 3)
      .applyMatrix4(acc)
      .toArray(m.pos, i * 3);
    nm.getNormalMatrix(acc);
    nv.fromArray(m.nrm, i * 3)
      .applyMatrix3(nm)
      .normalize()
      .toArray(m.nrm, i * 3);
    for (let k = 0; k < 4; k++) m.joints[i * 4 + k] = remap[m.joints[i * 4 + k]!]!;
  }
}

export interface CharacterBuild {
  doc: Document;
  body: Body;
  stats: { skinRef: string };
}

/** Builds the full character document for one body (LOD0, PNG textures still at source size). */
export async function buildCharacter(bodyType: BodyType): Promise<CharacterBuild> {
  const dir = stage();
  const io = newIO();
  const src = SRC[bodyType];
  const doc = await io.read(resolve(dir, src.file));
  const root = doc.getRoot();
  const skin = root.listSkins()[0]!;
  const joints = jointsOf(skin);
  const armature = root.listNodes().find((n) => n.getName() === "Armature")!;
  const meshNode = (name: string) =>
    root.listNodes().find((n) => n.getName() === name && n.getMesh())!;

  // ---- Materials (renamed by slot) ---------------------------------------------------------
  const mats = new Map<MaterialSlot, Material>();
  const bodyNode = meshNode(src.bodyNode);
  const eyesNode = meshNode("Eyes");
  const browsNode = meshNode(src.browsNode);
  const firstPrim = (n: Node): Primitive => n.getMesh()!.listPrimitives()[0]!;
  const skinMat = firstPrim(bodyNode).getMaterial()!.setName("M_Skin");
  const eyeMat = firstPrim(eyesNode).getMaterial()!.setName("M_Eyes");
  const hairMat = firstPrim(browsNode).getMaterial()!.setName("M_Hair");
  mats.set("M_Skin", skinMat).set("M_Eyes", eyeMat).set("M_Hair", hairMat);

  // Light skin albedo, neutralised for tinting.
  const skinTex = skinMat.getBaseColorTexture()!;
  const skinImg = await decode(
    new Uint8Array(await import("node:fs").then((fs) => fs.readFileSync(resolve(dir, src.skin)))),
  );
  const skinRef = neutraliseSkin(skinImg);
  skinTex
    .setImage(await webp(skinImg, skinImg.width, "color"))
    .setMimeType("image/webp")
    .setName(`T_Skin_${bodyType}`);
  const hairTex = hairMat.getBaseColorTexture()!;
  const hairImg = await decode(hairTex.getImage()!);
  neutraliseHair(hairImg);
  hairTex
    .setImage(await webp(hairImg, hairImg.width, "color"))
    .setMimeType("image/webp")
    .setName(`T_Hair_${bodyType}`);
  skinMat.setRoughnessFactor(0.86).setMetallicFactor(0).setNormalScale(0.66);
  eyeMat.setRoughnessFactor(0.24).setMetallicFactor(0).setNormalScale(0.55);
  hairMat.setRoughnessFactor(0.53).setMetallicFactor(0).setNormalScale(0.78);

  // ---- Body, eyes, brows: rename, strip unused attributes ----------------------------------
  const strip = (n: Node) => {
    for (const p of n.getMesh()!.listPrimitives()) {
      for (const s of p.listSemantics())
        if (!/^(POSITION|NORMAL|TEXCOORD_0|JOINTS_0|WEIGHTS_0)$/.test(s)) p.setAttribute(s, null);
    }
  };
  [bodyNode, eyesNode, browsNode].forEach(strip);
  bodyNode.setName("Body").getMesh()!.setName("Body");
  eyesNode.setName("Eyes").getMesh()!.setName("Eyes");
  browsNode.setName("Brows").getMesh()!.setName("Brows");

  const bodyPrim = firstPrim(bodyNode);
  const bodyMesh = readPrimitive(bodyPrim);
  const body = analyseBody(bodyMesh, joints);
  bodyPrim.setAttribute(
    "_REGION",
    doc
      .createAccessor()
      .setArray(body.region as Uint8Array<ArrayBuffer>)
      .setType("SCALAR")
      .setBuffer(root.listBuffers()[0]!),
  );

  // ---- Hair styles -------------------------------------------------------------------------
  const hairData = new Map<HairStyle, MeshData>();
  for (const style of BODY_HAIR[bodyType]) {
    const hdoc = await io.read(resolve(HAIR_DIR(), `Hair_${style}.gltf`));
    const hnode = hdoc
      .getRoot()
      .listNodes()
      .find((n) => n.getMesh())!;
    const data = readPrimitive(firstPrim(hnode));
    rebind(data, hdoc.getRoot().listSkins()[0]!, joints);
    hairData.set(style, data);
    addSkinnedMesh(doc, { name: `Hair_${style}`, data, material: hairMat, skin, parent: armature });
  }

  // ---- Garments ----------------------------------------------------------------------------
  const fab = fabric(512);
  const tex = (name: string, bytes: Uint8Array): Texture =>
    doc.createTexture(name).setImage(bytes).setMimeType("image/webp");
  const fabAlbedo = tex("T_Fabric_Albedo", await webp(fab.albedo, 512, "color"));
  const fabNormal = tex("T_Fabric_Normal", await webp(fab.normal, 512, "normal"));
  const fabMR = tex("T_Fabric_MR", await webp(fab.mr, 512, "data"));
  const tt = doc.createExtension(KHRTextureTransform);
  const repeat = (m: Material) => {
    for (const info of [
      m.getBaseColorTextureInfo(),
      m.getNormalTextureInfo(),
      m.getMetallicRoughnessTextureInfo(),
    ])
      info?.setExtension(
        "KHR_texture_transform",
        tt.createTransform().setScale([FABRIC_REPEAT, FABRIC_REPEAT]),
      );
    return m;
  };
  const cloth = (name: MaterialSlot, color: [number, number, number], rough = 1) =>
    repeat(
      doc
        .createMaterial(name)
        .setBaseColorFactor([...color, 1])
        .setBaseColorTexture(fabAlbedo)
        .setNormalTexture(fabNormal)
        .setNormalScale(0.6)
        .setMetallicRoughnessTexture(fabMR)
        .setRoughnessFactor(rough)
        .setMetallicFactor(0),
    );
  mats.set("M_Top", cloth("M_Top", [1, 1, 1]));
  mats.set("M_Bottom", cloth("M_Bottom", [1, 1, 1]));
  mats.set("M_Cape", cloth("M_Cape", [1, 1, 1], 0.92));
  mats.set("M_Trim", cloth("M_Trim", [0.87, 0.84, 0.78]));
  mats.set(
    "M_Gold",
    doc
      .createMaterial("M_Gold")
      .setBaseColorFactor([0.75, 0.47, 0.07, 1])
      .setMetallicFactor(1)
      .setRoughnessFactor(0.32),
  );
  mats.set(
    "M_Shoe",
    doc
      .createMaterial("M_Shoe")
      .setBaseColorFactor([0.028, 0.022, 0.02, 1])
      .setMetallicFactor(0)
      .setRoughnessFactor(0.42),
  );
  mats.set(
    "M_Sole",
    doc
      .createMaterial("M_Sole")
      .setBaseColorFactor([0.012, 0.011, 0.012, 1])
      .setMetallicFactor(0)
      .setRoughnessFactor(0.85),
  );

  const defaultHair = hairData.get(BODY_HAIR[bodyType][0]!)!;
  for (const outfit of buildOutfits(body, bodyType === "nu", defaultHair)) {
    // One node per material slot = one draw call per slot.
    const bySlot = new Map<MaterialSlot, MeshData[]>();
    for (const piece of outfit.pieces) {
      if (!piece.mesh.index.length) continue;
      bySlot.set(piece.slot, [...(bySlot.get(piece.slot) ?? []), piece.mesh]);
    }
    for (const [slot, meshes] of bySlot) {
      addSkinnedMesh(doc, {
        name: `Outfit_${outfit.id}_${slot.slice(2).toLowerCase()}`,
        data: concat(meshes),
        material: mats.get(slot)!,
        skin,
        parent: armature,
        extras: {
          hideRegions: outfit.hideRegions,
          ...(outfit.armSpread ? { armSpread: outfit.armSpread } : {}),
        },
      });
    }
  }

  armature.setScale([GAME_SCALE, GAME_SCALE, GAME_SCALE]);
  return { doc, body, stats: { skinRef } };
}
