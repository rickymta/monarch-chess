import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import path from "node:path";
import { Document, type Node, type Primitive } from "@gltf-transform/core";
import {
  EXTMeshoptCompression,
  EXTTextureWebP,
  KHRMeshQuantization,
} from "@gltf-transform/extensions";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { OUTFITS } from "../../../apps/web/src/lobby/avatar-data.ts";
import {
  ANIM_REST_PELVIS,
  BODY_HAIR,
  CLIP_NAMES,
  DEFAULT_HAIR,
  MESH,
  REGION_COUNT,
  REQUIRED_BONES,
} from "../../../apps/web/src/lobby/models/model-spec.ts";
import {
  compareRestPoses,
  validateAnimsDocument,
  validateCharacterDocument,
  validateManifest,
  validateModelDir,
  type Issue,
} from "./validate.ts";

async function webp(w: number, h: number): Promise<Uint8Array> {
  return sharp({ create: { width: w, height: h, channels: 3, background: "#888888" } })
    .webp()
    .toBuffer();
}
const WEBP_8 = await webp(8, 8);
const WEBP_2048 = await webp(2048, 8 * 128);
const WEBP_100 = await webp(100, 100);
const PNG_8 = new Uint8Array(
  await sharp({ create: { width: 8, height: 8, channels: 3, background: "#888888" } })
    .png()
    .toBuffer(),
);

const NAME = "char-nam.glb";
const OK = { lod: 0 as const, bytes: 1_000_000, name: NAME };
const errors = (issues: Issue[]) => issues.filter((i) => i.level === "error");
const messages = (issues: Issue[]) => errors(issues).map((i) => i.message);

interface Built {
  doc: Document;
  body: Node;
  nodes: Map<string, Node>;
  bones: Node[];
}

function setupExtensions(doc: Document): void {
  doc.createExtension(EXTMeshoptCompression).setRequired(true);
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  doc.createExtension(EXTTextureWebP).setRequired(true);
}

function buildSkeleton(doc: Document) {
  const scene = doc.createScene("Scene");
  const bones = REQUIRED_BONES.map((b) => doc.createNode(b));
  bones.forEach((b, i) => (i === 0 ? scene.addChild(b) : bones[0]!.addChild(b)));
  const skin = doc.createSkin("Armature");
  bones.forEach((b) => skin.addJoint(b));
  return { scene, bones, skin };
}

/** One triangle per vertex triple; `regions[i]` is the region of triangle i. */
function addMesh(
  doc: Document,
  name: string,
  mat: ReturnType<Document["createMaterial"]>,
  opts: { y: [number, number]; regions?: number[]; extraTris?: number },
): { node: Node; prim: Primitive } {
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const regions = opts.regions ?? [0];
  const nv = regions.length * 3;
  const pos = new Float32Array(nv * 3);
  for (let i = 0; i < nv; i++) {
    pos[i * 3 + 1] = opts.y[0] + ((opts.y[1] - opts.y[0]) * i) / Math.max(1, nv - 1);
    pos[i * 3] = (i % 3) * 0.1;
  }
  const extra = opts.extraTris ?? 0;
  const idx = new Uint32Array((regions.length + extra) * 3);
  for (let i = 0; i < regions.length * 3; i++) idx[i] = i;
  // Extra triangles are degenerate (vertex 0); vertex 0 belongs to the first triangle's region.
  const joints = new Uint8Array(nv * 4);
  const weights = new Float32Array(nv * 4);
  for (let i = 0; i < nv; i++) weights[i * 4] = 1;
  const prim = doc
    .createPrimitive()
    .setMaterial(mat)
    .setIndices(doc.createAccessor().setType("SCALAR").setArray(idx).setBuffer(buffer))
    .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(pos).setBuffer(buffer))
    .setAttribute(
      "JOINTS_0",
      doc.createAccessor().setType("VEC4").setArray(joints).setBuffer(buffer),
    )
    .setAttribute(
      "WEIGHTS_0",
      doc.createAccessor().setType("VEC4").setArray(weights).setBuffer(buffer),
    );
  if (opts.regions) {
    const r = new Uint8Array(nv);
    regions.forEach((v, t) => r.fill(v, t * 3, t * 3 + 3));
    prim.setAttribute(
      "_REGION",
      doc.createAccessor().setType("SCALAR").setArray(r).setBuffer(buffer),
    );
  }
  const node = doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim));
  return { node, prim };
}

function buildCharacter(): Built {
  const doc = new Document();
  doc.createBuffer();
  setupExtensions(doc);
  const { scene, bones, skin } = buildSkeleton(doc);
  const mats = new Map<string, ReturnType<Document["createMaterial"]>>();
  for (const s of ["M_Skin", "M_Eyes", "M_Hair", "M_Top", "M_Bottom"]) {
    mats.set(s, doc.createMaterial(s));
  }
  const tex = doc.createTexture("skin").setImage(WEBP_8).setMimeType("image/webp");
  mats.get("M_Skin")!.setBaseColorTexture(tex);

  const nodes = new Map<string, Node>();
  const add = (n: Node) => {
    n.setSkin(skin);
    scene.addChild(n);
    nodes.set(n.getName(), n);
  };
  // Body spans y 0..1.76 across all 13 regions (one triangle each).
  const regions = Array.from({ length: REGION_COUNT }, (_, i) => i);
  add(addMesh(doc, MESH.body, mats.get("M_Skin")!, { y: [0, 1.76], regions }).node);
  add(addMesh(doc, MESH.eyes, mats.get("M_Eyes")!, { y: [1.6, 1.62] }).node);
  add(addMesh(doc, MESH.brows, mats.get("M_Hair")!, { y: [1.62, 1.63] }).node);
  for (const style of BODY_HAIR.nam) {
    add(addMesh(doc, MESH.hair(style), mats.get("M_Hair")!, { y: [1.6, 1.8] }).node);
  }
  for (const o of OUTFITS) {
    const node = addMesh(doc, `${MESH.outfitPrefix(o.id)}top`, mats.get("M_Top")!, {
      y: [1.0, 1.4],
    }).node;
    node.setExtras({ hideRegions: [2, 3] });
    add(node);
  }
  return { doc, body: nodes.get(MESH.body)!, nodes, bones };
}

describe("validateCharacterDocument", () => {
  it("accepts a compliant document", () => {
    const { doc } = buildCharacter();
    expect(messages(validateCharacterDocument(doc, OK))).toEqual([]);
  });

  it("reports a missing required bone", () => {
    const { doc, bones } = buildCharacter();
    const skin = doc.getRoot().listSkins()[0]!;
    skin.removeJoint(bones[REQUIRED_BONES.indexOf("hand_l")]!);
    expect(messages(validateCharacterDocument(doc, OK))).toContain(
      'missing required bone "hand_l"',
    );
  });

  it("reports a missing required extension", () => {
    const { doc } = buildCharacter();
    doc
      .getRoot()
      .listExtensionsUsed()
      .find((e) => e.extensionName === "KHR_mesh_quantization")!
      .dispose();
    expect(messages(validateCharacterDocument(doc, OK))).toContain(
      "missing required extension KHR_mesh_quantization",
    );
  });

  it("reports a bad mesh node name", () => {
    const { doc, nodes } = buildCharacter();
    nodes.get(`${MESH.outfitPrefix("le-phuc")}top`)!.setName("Outfit_unknown_top");
    nodes.get(MESH.eyes)!.setName("Eyeballs");
    const msgs = messages(validateCharacterDocument(doc, OK));
    expect(msgs).toContain('invalid mesh node name "Outfit_unknown_top"');
    expect(msgs).toContain('invalid mesh node name "Eyeballs"');
    expect(msgs).toContain('outfit "le-phuc" has no Outfit_le-phuc_* node');
  });

  it("rejects hair styles of the other body", () => {
    const { doc, nodes } = buildCharacter();
    nodes.get(MESH.hair(DEFAULT_HAIR.nam))!.setName(MESH.hair("Long"));
    expect(messages(validateCharacterDocument(doc, OK))).toContain(
      'invalid mesh node name "Hair_Long"',
    );
  });

  it("reports a bad region value and bad hideRegions", () => {
    const { doc, nodes } = buildCharacter();
    const region = nodes.get(MESH.body)!.getMesh()!.listPrimitives()[0]!.getAttribute("_REGION")!;
    region.setScalar(0, REGION_COUNT);
    nodes.get(`${MESH.outfitPrefix("the-thao")}top`)!.setExtras({ hideRegions: [2, 99] });
    nodes.get(`${MESH.outfitPrefix("hoang-gia")}top`)!.setExtras({});
    const msgs = messages(validateCharacterDocument(doc, OK));
    expect(msgs.some((m) => m.includes("Body _REGION value 13"))).toBe(true);
    expect(msgs.some((m) => m.includes("Outfit_the-thao_top extras.hideRegions has invalid"))).toBe(
      true,
    );
    expect(msgs).toContain("Outfit_hoang-gia_top has no extras.hideRegions array");
  });

  it("reports a missing _REGION attribute", () => {
    const { doc, nodes } = buildCharacter();
    nodes.get(MESH.body)!.getMesh()!.listPrimitives()[0]!.setAttribute("_REGION", null);
    expect(messages(validateCharacterDocument(doc, OK))).toContain(
      "Body primitive has no _REGION attribute",
    );
  });

  it("reports missing JOINTS_0 and a second influence set", () => {
    const { doc, nodes } = buildCharacter();
    const brows = nodes.get(MESH.brows)!.getMesh()!.listPrimitives()[0]!;
    brows.setAttribute("JOINTS_0", null);
    const eyes = nodes.get(MESH.eyes)!.getMesh()!.listPrimitives()[0]!;
    eyes.setAttribute("JOINTS_1", eyes.getAttribute("JOINTS_0"));
    const msgs = messages(validateCharacterDocument(doc, OK));
    expect(msgs.some((m) => m.includes('"Brows" has a primitive without JOINTS_0'))).toBe(true);
    expect(msgs.some((m) => m.includes('"Eyes" uses more than 4 influences'))).toBe(true);
  });

  it("reports an invalid material name", () => {
    const { doc } = buildCharacter();
    doc.getRoot().listMaterials()[0]!.setName("Material.001");
    expect(messages(validateCharacterDocument(doc, OK))).toContain(
      'invalid material name "Material.001"',
    );
  });

  it("reports a non-webp texture", () => {
    const { doc } = buildCharacter();
    doc.getRoot().listTextures()[0]!.setImage(PNG_8).setMimeType("image/png");
    expect(
      messages(validateCharacterDocument(doc, OK)).some((m) => m.includes("must be image/webp")),
    ).toBe(true);
  });

  it("reports an oversized texture (per LOD) and non power of two", async () => {
    const { doc } = buildCharacter();
    const tex = doc.getRoot().listTextures()[0]!;
    tex.setImage(WEBP_2048);
    expect(
      messages(validateCharacterDocument(doc, OK)).some((m) => m.includes("2048x1024, max 1024")),
    ).toBe(true);
    tex.setImage(WEBP_100);
    expect(
      messages(validateCharacterDocument(doc, OK)).some((m) =>
        m.includes("100x100, not power of two"),
      ),
    ).toBe(true);
    // 8x8 is fine; 1024 is too big for LOD1.
    tex.setImage(await webp(1024, 8));
    expect(messages(validateCharacterDocument(doc, OK))).toEqual([]);
    expect(
      messages(validateCharacterDocument(doc, { ...OK, lod: 1, name: "char-nam.lod1.glb" })).some(
        (m) => m.includes("max 512"),
      ),
    ).toBe(true);
  });

  it("reports too many textures", () => {
    const { doc } = buildCharacter();
    for (let i = 0; i < 10; i++)
      doc.createTexture(`t${i}`).setImage(WEBP_8).setMimeType("image/webp");
    expect(
      messages(validateCharacterDocument(doc, OK)).some((m) => m.includes("textures exceeds")),
    ).toBe(true);
  });

  it("reports too many visible triangles", () => {
    const { doc, nodes } = buildCharacter();
    // Region-0 body triangles are never hidden by the test outfits.
    const prim = nodes.get(MESH.body)!.getMesh()!.listPrimitives()[0]!;
    const idx = new Uint32Array(prim.getIndices()!.getCount() + 29_000 * 3);
    idx.set(prim.getIndices()!.getArray()!);
    prim.getIndices()!.setArray(idx);
    const msgs = messages(validateCharacterDocument(doc, OK));
    expect(msgs.some((m) => m.includes("visible triangles, max 28000"))).toBe(true);
    expect(msgs.some((m) => m.includes("file has"))).toBe(false);
  });

  it("reports too many triangles in the whole file", () => {
    const { doc, nodes } = buildCharacter();
    const prim = nodes.get(MESH.body)!.getMesh()!.listPrimitives()[0]!;
    const idx = new Uint32Array(prim.getIndices()!.getCount() + 71_000 * 3);
    idx.set(prim.getIndices()!.getArray()!);
    prim.getIndices()!.setArray(idx);
    expect(messages(validateCharacterDocument(doc, OK)).some((m) => m.includes("max 70000"))).toBe(
      true,
    );
  });

  it("does not count hidden body triangles as visible", () => {
    const { doc, nodes } = buildCharacter();
    // Add 27000 triangles in a hidden region (2): they are in the file but never visible.
    const body = nodes.get(MESH.body)!.getMesh()!.listPrimitives()[0]!;
    const region = body.getAttribute("_REGION")!;
    const pos = body.getAttribute("POSITION")!;
    const n = region.getCount();
    // Triangle t uses vertices of region 2 (triangle index 2 => vertices 6..8).
    const idx = new Uint32Array(body.getIndices()!.getCount() + 29_000 * 3);
    idx.set(body.getIndices()!.getArray()!);
    for (let i = body.getIndices()!.getCount(); i < idx.length; i++) idx[i] = 6 + (i % 3);
    body.getIndices()!.setArray(idx);
    expect(n).toBeGreaterThan(8);
    expect(pos.getCount()).toBe(n);
    const msgs = messages(validateCharacterDocument(doc, OK));
    // Visible for outfits that hide regions 2,3 is fine; none should exceed the visible budget.
    expect(msgs.some((m) => m.includes("visible triangles"))).toBe(false);
  });

  it("reports too many visible materials", () => {
    const { doc, nodes } = buildCharacter();
    const prim = nodes
      .get(`${MESH.outfitPrefix("le-phuc")}top`)!
      .getMesh()!
      .listPrimitives()[0]!;
    // Reuse the outfit's primitive data with 8 more distinct materials: 5 base + 8 > 9.
    const mesh = nodes.get(`${MESH.outfitPrefix("le-phuc")}top`)!.getMesh()!;
    for (let i = 0; i < 8; i++) {
      mesh.addPrimitive(prim.clone().setMaterial(doc.createMaterial("M_Gold")));
    }
    const msgs = messages(validateCharacterDocument(doc, OK));
    expect(msgs.some((m) => m.includes('outfit "le-phuc": 12 visible materials'))).toBe(true);
  });

  it("reports an oversized file", () => {
    const { doc } = buildCharacter();
    expect(messages(validateCharacterDocument(doc, { ...OK, bytes: 3_000_000 }))).toContain(
      "file is 3000000 bytes, max 2400000",
    );
  });

  it("reports a body that is too short or off the ground", () => {
    // Skinned mesh node transforms are ignored (glTF spec); move the skeleton instead.
    const { doc } = buildCharacter();
    const body = doc
      .getRoot()
      .listNodes()
      .find((n) => n.getName() === "root")!;
    body.setScale([1, 0.5, 1]);
    expect(
      messages(validateCharacterDocument(doc, OK)).some((m) => m.includes("Body height")),
    ).toBe(true);
    body.setScale([1, 1, 1]).setTranslation([0, 0.2, 0]);
    expect(messages(validateCharacterDocument(doc, OK)).some((m) => m.includes("Body min y"))).toBe(
      true,
    );
  });

  it("reports more than one skin and too many joints", () => {
    const { doc, nodes, bones } = buildCharacter();
    doc.createSkin("extra");
    expect(messages(validateCharacterDocument(doc, OK))).toContain(
      "expected exactly 1 skin, found 2",
    );
    doc.getRoot().listSkins()[1]!.dispose();
    const skin = doc.getRoot().listSkins()[0]!;
    for (let i = 0; i < 50; i++) skin.addJoint(doc.createNode(`extra_${i}`));
    expect(
      messages(validateCharacterDocument(doc, OK)).some((m) => m.includes("joints exceeds")),
    ).toBe(true);
    void nodes;
    void bones;
  });
});

function buildAnims(): { doc: Document; bones: Map<string, Node> } {
  const doc = new Document();
  const buffer = doc.createBuffer();
  doc.createExtension(EXTMeshoptCompression).setRequired(true);
  const { bones, skin } = buildSkeleton(doc);
  void skin;
  const map = new Map(bones.map((b) => [b.getName(), b]));
  map.get("pelvis")!.setTranslation([...ANIM_REST_PELVIS]);
  const times = doc
    .createAccessor()
    .setType("SCALAR")
    .setArray(new Float32Array([0, 1]))
    .setBuffer(buffer);
  const quats = doc
    .createAccessor()
    .setType("VEC4")
    .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1]))
    .setBuffer(buffer);
  const vecs = doc.createAccessor().setType("VEC3").setArray(new Float32Array(6)).setBuffer(buffer);
  for (const clip of CLIP_NAMES) {
    const anim = doc.createAnimation(clip);
    const add = (node: string, path: "rotation" | "translation" | "scale") => {
      const sampler = doc
        .createAnimationSampler()
        .setInput(times)
        .setOutput(path === "rotation" ? quats : vecs);
      anim.addSampler(sampler);
      anim.addChannel(
        doc
          .createAnimationChannel()
          .setTargetNode(map.get(node)!)
          .setTargetPath(path)
          .setSampler(sampler),
      );
    };
    add("spine_01", "rotation");
    add("pelvis", "translation");
  }
  return { doc, bones: map };
}
const ANIMS = { bytes: 100_000, name: "anims.glb" };

describe("rest pose and extra checks", () => {
  it("reports pelvis rest translation different from ANIM_REST_PELVIS", () => {
    const { doc, bones } = buildAnims();
    bones.get("pelvis")!.setTranslation([0, 0.05, 0.95]);
    expect(
      messages(validateAnimsDocument(doc, ANIMS)).some((m) =>
        m.includes("pelvis rest translation"),
      ),
    ).toBe(true);
    bones.get("pelvis")!.setTranslation([0, 0.0505, 0.9172]);
    expect(messages(validateAnimsDocument(doc, ANIMS))).toEqual([]);
  });

  it("reports a missing non-default hair node", () => {
    const { doc, nodes } = buildCharacter();
    nodes.get(MESH.hair("Buzzed"))!.dispose();
    expect(messages(validateCharacterDocument(doc, OK))).toContain(
      'missing hair node "Hair_Buzzed"',
    );
  });

  it("validates extras.armSpread", () => {
    const { doc, nodes } = buildCharacter();
    const n = nodes.get(`${MESH.outfitPrefix("le-phuc")}top`)!;
    n.setExtras({ hideRegions: [2], armSpread: 0.2 });
    expect(messages(validateCharacterDocument(doc, OK))).toEqual([]);
    n.setExtras({ hideRegions: [2], armSpread: 0.5 });
    expect(messages(validateCharacterDocument(doc, OK)).some((m) => m.includes("armSpread"))).toBe(
      true,
    );
    n.setExtras({ hideRegions: [2], armSpread: "x" });
    expect(messages(validateCharacterDocument(doc, OK)).some((m) => m.includes("armSpread"))).toBe(
      true,
    );
  });

  it("checks the worst pair of hair styles against the visible budget", () => {
    const { doc, nodes } = buildCharacter();
    // Two non-default hairs of 14000 tris each: default alone is fine, any pair is not.
    for (const style of ["Buzzed", "Beard"] as const) {
      const prim = nodes.get(MESH.hair(style))!.getMesh()!.listPrimitives()[0]!;
      const idx = new Uint32Array(14_000 * 3);
      prim.getIndices()!.setArray(idx);
    }
    const msgs = messages(validateCharacterDocument(doc, OK));
    expect(msgs.some((m) => m.includes("with hairs Hair_Buzzed+Hair_Beard"))).toBe(true);
    expect(msgs.some((m) => m.startsWith('outfit "le-phuc": '))).toBe(false);
  });

  it("reports bad skin weights", () => {
    const { doc, nodes } = buildCharacter();
    const w = nodes.get(MESH.eyes)!.getMesh()!.listPrimitives()[0]!.getAttribute("WEIGHTS_0")!;
    w.setElement(0, [0, 0, 0, 0]);
    w.setElement(1, [0.5, 0.2, 0, 0]);
    expect(messages(validateCharacterDocument(doc, OK))).toContain(
      'mesh node "Eyes": 2 vertices with WEIGHTS_0 sum outside 0.99..1.01',
    );
  });

  it("warns about rest rotation differences above 2 degrees", () => {
    const a = buildAnims().doc;
    const c = buildCharacter();
    expect(compareRestPoses(c.doc, a, NAME)).toEqual([]);
    const half = (deg: number) => [
      Math.sin((deg * Math.PI) / 360),
      0,
      0,
      Math.cos((deg * Math.PI) / 360),
    ];
    c.bones[REQUIRED_BONES.indexOf("Head")]!.setRotation(
      half(10) as [number, number, number, number],
    );
    c.bones[REQUIRED_BONES.indexOf("hand_l")]!.setRotation(
      half(1) as [number, number, number, number],
    );
    const issues = compareRestPoses(c.doc, a, NAME);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.level).toBe("warn");
    expect(issues[0]!.message).toContain("Head 10.0°");
    expect(issues[0]!.message).not.toContain("hand_l");
  });
});

describe("validateAnimsDocument", () => {
  it("accepts a compliant document", () => {
    const { doc } = buildAnims();
    expect(messages(validateAnimsDocument(doc, ANIMS))).toEqual([]);
  });

  it("reports a missing clip", () => {
    const { doc } = buildAnims();
    doc
      .getRoot()
      .listAnimations()
      .find((a) => a.getName() === "dance")!
      .dispose();
    expect(messages(validateAnimsDocument(doc, ANIMS))).toContain('missing clip "dance"');
  });

  it("reports a scale channel", () => {
    const { doc, bones } = buildAnims();
    const anim = doc.getRoot().listAnimations()[0]!;
    const sampler = anim.listSamplers()[1]!;
    anim.addChannel(
      doc
        .createAnimationChannel()
        .setTargetNode(bones.get("Head")!)
        .setTargetPath("scale")
        .setSampler(sampler),
    );
    expect(
      messages(validateAnimsDocument(doc, ANIMS)).some((m) => m.includes("scale channel")),
    ).toBe(true);
  });

  it("reports translation on a non-pelvis bone", () => {
    const { doc, bones } = buildAnims();
    const anim = doc.getRoot().listAnimations()[0]!;
    anim.addChannel(
      doc
        .createAnimationChannel()
        .setTargetNode(bones.get("hand_l")!)
        .setTargetPath("translation")
        .setSampler(anim.listSamplers()[1]!),
    );
    expect(messages(validateAnimsDocument(doc, ANIMS))).toContain(
      'clip "idle": translation channel on "hand_l" (only pelvis allowed)',
    );
  });

  it("reports a channel on a non-bone node", () => {
    const { doc } = buildAnims();
    const anim = doc.getRoot().listAnimations()[0]!;
    anim.addChannel(
      doc
        .createAnimationChannel()
        .setTargetNode(doc.createNode("Cube"))
        .setTargetPath("rotation")
        .setSampler(anim.listSamplers()[0]!),
    );
    expect(
      messages(validateAnimsDocument(doc, ANIMS)).some((m) => m.includes('"Cube", which is not')),
    ).toBe(true);
  });

  it("reports bad durations", () => {
    const { doc } = buildAnims();
    const anims = doc.getRoot().listAnimations();
    const input = doc
      .createAccessor()
      .setType("SCALAR")
      .setArray(new Float32Array([0, 11]))
      .setBuffer(doc.getRoot().listBuffers()[0]!);
    anims[0]!.listSamplers().forEach((s) => s.setInput(input));
    const zero = doc
      .createAccessor()
      .setType("SCALAR")
      .setArray(new Float32Array([0, 0]))
      .setBuffer(doc.getRoot().listBuffers()[0]!);
    anims[1]!.listSamplers().forEach((s) => s.setInput(zero));
    const msgs = messages(validateAnimsDocument(doc, ANIMS));
    expect(msgs.some((m) => m.includes('clip "idle" lasts 11.00 s'))).toBe(true);
    expect(msgs).toContain('clip "walk" has zero duration');
  });

  it("reports missing meshopt and oversize", () => {
    const { doc } = buildAnims();
    doc
      .getRoot()
      .listExtensionsUsed()
      .find((e) => e.extensionName === "EXT_meshopt_compression")!
      .dispose();
    const msgs = messages(validateAnimsDocument(doc, { ...ANIMS, bytes: 800_000 }));
    expect(msgs).toContain("missing extension EXT_meshopt_compression");
    expect(msgs).toContain("file is 800000 bytes, max 700000");
  });
});

describe("validateManifest", () => {
  const a = new Uint8Array([1, 2, 3, 4]);
  const sha = (d: Uint8Array) => createHash("sha256").update(d).digest("hex");
  const manifest = () => ({
    version: 1,
    files: { "char-nam.glb": { bytes: 4, sha256: sha(a), tris: 10, textures: [] } },
    clips: [...CLIP_NAMES],
  });

  it("accepts a matching manifest", () => {
    expect(validateManifest(manifest(), { "char-nam.glb": a })).toEqual([]);
  });

  it("reports a hash mismatch and size mismatch", () => {
    const b = new Uint8Array([9, 9, 9]);
    const msgs = messages(validateManifest(manifest(), { "char-nam.glb": b }));
    expect(msgs.some((m) => m.includes("sha256 mismatch"))).toBe(true);
    expect(msgs.some((m) => m.includes("is 3 bytes, manifest says 4"))).toBe(true);
  });

  it("reports unlisted and missing files", () => {
    const msgs = messages(validateManifest(manifest(), { "other.glb": a }));
    expect(msgs).toContain('manifest lists "char-nam.glb" but the file does not exist');
    expect(msgs).toContain('"other.glb" is not listed in the manifest');
  });

  it("reports a malformed manifest and missing clips", () => {
    expect(messages(validateManifest(null, {}))).toEqual(["manifest is not an object"]);
    const m = manifest();
    m.version = 2;
    m.clips = ["idle"];
    const msgs = messages(validateManifest(m, { "char-nam.glb": a }));
    expect(msgs).toContain("manifest version must be 1, got 2");
    expect(msgs).toContain('manifest.clips is missing "walk"');
  });
});

const REAL_DIR = path.resolve(import.meta.dirname, "../../../apps/web/public/models/characters");
describe("real models", () => {
  it("the committed model directory has character files", () => {
    expect(readdirSync(REAL_DIR).filter((f) => f.endsWith(".glb")).length).toBeGreaterThanOrEqual(
      5,
    );
  });

  it("real models in public/models/characters pass", async () => {
    const issues = await validateModelDir(REAL_DIR);
    expect(errors(issues)).toEqual([]);
  }, 60_000);
});
