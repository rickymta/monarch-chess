import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Document, type Node } from "@gltf-transform/core";
import { EXTMeshoptCompression, EXTTextureWebP } from "@gltf-transform/extensions";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  ENV_BUDGET,
  KIT_REQUIRED_MATERIALS,
  validateEnvDir,
  validateEnvDocument,
  validateEnvManifest,
  type Issue,
} from "./validate.ts";

const webp = (w: number, h: number) =>
  sharp({ create: { width: w, height: h, channels: 3, background: "#888888" } })
    .webp()
    .toBuffer();
const WEBP_8 = await webp(8, 8);
const WEBP_2048 = await webp(2048, 2048);
const WEBP_100 = await webp(100, 100);

const errors = (issues: Issue[]) => issues.filter((i) => i.level === "error");
const messages = (issues: Issue[]) => errors(issues).map((i) => i.message);

type Kind = "kit" | "props";
const OK = (kind: Kind) => ({ lod: 0 as const, bytes: 1_000_000, name: `${kind}.glb`, kind });

/** One unit triangle with the given vertical offset (so the base can be moved off the ground). */
function addPiece(
  doc: Document,
  name: string,
  mat: ReturnType<Document["createMaterial"]>,
  y = 0,
  tris = 1,
): Node {
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const pos = new Float32Array(new ArrayBuffer(tris * 9 * 4));
  const nrm = new Float32Array(new ArrayBuffer(tris * 9 * 4));
  const uv = new Float32Array(new ArrayBuffer(tris * 6 * 4));
  const idx = new Uint32Array(new ArrayBuffer(tris * 3 * 4));
  for (let t = 0; t < tris; t++) {
    const o = t * 9;
    pos.set([0, y, 0, 1, y, 0, 0, y + 1, 0], o);
    for (let k = 0; k < 3; k++) nrm[o + k * 3 + 2] = 1;
    idx.set([t * 3, t * 3 + 1, t * 3 + 2], t * 3);
  }
  const acc = (
    arr: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>,
    type: "SCALAR" | "VEC2" | "VEC3",
  ) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buffer);
  const prim = doc
    .createPrimitive()
    .setMaterial(mat)
    .setIndices(acc(idx, "SCALAR"))
    .setAttribute("POSITION", acc(pos, "VEC3"))
    .setAttribute("NORMAL", acc(nrm, "VEC3"))
    .setAttribute("TEXCOORD_0", acc(uv, "VEC2"));
  const root = doc.createNode(name);
  root.addChild(doc.createNode(`${name}.mesh`).setMesh(doc.createMesh(name).addPrimitive(prim)));
  doc.getRoot().listScenes()[0]!.addChild(root);
  return root;
}

function build(kind: Kind): Document {
  const doc = new Document();
  doc.createBuffer();
  doc.createScene("Scene");
  doc.createExtension(EXTMeshoptCompression).setRequired(true);
  doc.createExtension(EXTTextureWebP).setRequired(true);
  const tex = doc.createTexture("t").setImage(WEBP_8).setMimeType("image/webp");
  if (kind === "kit") {
    const mats = KIT_REQUIRED_MATERIALS.map((m) => doc.createMaterial(m));
    mats[0]!.setBaseColorTexture(tex);
    addPiece(doc, "Kit_Column", mats[0]!);
    addPiece(doc, "Kit__MaterialLibrary", mats[1]!);
    for (const m of mats.slice(2)) addPiece(doc, `Kit__Lib${m.getName()}`, m);
  } else {
    const mat = doc.createMaterial("MP_Furniture").setBaseColorTexture(tex);
    addPiece(doc, "Prop_Chair_1", mat);
    addPiece(doc, "Prop_Table_Large", mat);
  }
  return doc;
}

describe("validateEnvDocument", () => {
  it("accepts compliant kit and props documents", () => {
    expect(messages(validateEnvDocument(build("kit"), OK("kit")))).toEqual([]);
    expect(messages(validateEnvDocument(build("props"), OK("props")))).toEqual([]);
  });

  it("reports a bad root node name and a wrong prefix for the file kind", () => {
    const doc = build("props");
    doc
      .getRoot()
      .listNodes()
      .find((n) => n.getName() === "Prop_Chair_1")!
      .setName("chair 1");
    const msgs = messages(validateEnvDocument(doc, OK("props")));
    expect(msgs).toContain('invalid root node name "chair 1" (need Kit_<Name> or Prop_<Name>)');

    const kit = build("props");
    expect(messages(validateEnvDocument(kit, OK("kit")))).toContain(
      'root node "Prop_Chair_1" in a kit file must start with Kit_',
    );
  });

  it("reports duplicate root names and a root without a mesh", () => {
    const doc = build("props");
    doc
      .getRoot()
      .listNodes()
      .find((n) => n.getName() === "Prop_Table_Large")!
      .setName("Prop_Chair_1");
    doc.getRoot().listScenes()[0]!.addChild(doc.createNode("Prop_Empty"));
    const msgs = messages(validateEnvDocument(doc, OK("props")));
    expect(msgs).toContain('root node name "Prop_Chair_1" is used more than once');
    expect(msgs).toContain('root node "Prop_Empty" has no mesh');
  });

  it("requires every kit material and the material library node", () => {
    const doc = build("kit");
    doc
      .getRoot()
      .listMaterials()
      .find((m) => m.getName() === "M_Veil")!
      .dispose();
    doc
      .getRoot()
      .listNodes()
      .find((n) => n.getName() === "Kit__MaterialLibrary")!
      .setName("Kit_Other");
    const msgs = messages(validateEnvDocument(doc, OK("kit")));
    expect(msgs).toContain('missing kit material "M_Veil"');
    expect(msgs).toContain(
      'missing node "Kit__MaterialLibrary" (keeps every library material in the file)',
    );
  });

  it("reports invalid material names for each kind", () => {
    const kit = build("kit");
    kit.createMaterial("Marble");
    expect(messages(validateEnvDocument(kit, OK("kit")))).toContain(
      'invalid material name "Marble" (need M_<Name>)',
    );
    const props = build("props");
    props.createMaterial("M_Wrong");
    expect(messages(validateEnvDocument(props, OK("props")))).toContain(
      'invalid material name "M_Wrong" (need MP_<Name>)',
    );
  });

  it("requires meshopt and webp", () => {
    const doc = build("props");
    doc
      .getRoot()
      .listExtensionsUsed()
      .find((e) => e.extensionName === "EXT_meshopt_compression")!
      .dispose();
    doc
      .getRoot()
      .listExtensionsUsed()
      .find((e) => e.extensionName === "EXT_texture_webp")!
      .dispose();
    const msgs = messages(validateEnvDocument(doc, OK("props")));
    expect(msgs).toContain("missing required extension EXT_meshopt_compression");
    expect(msgs).toContain("textures present but EXT_texture_webp is not used");
  });

  it("reports non-webp, oversized (per LOD) and non power of two textures", () => {
    const doc = build("props");
    const mat = doc.getRoot().listMaterials()[0]!;
    mat.setNormalTexture(
      doc
        .createTexture("png")
        .setImage(new Uint8Array([1]))
        .setMimeType("image/png"),
    );
    mat.setEmissiveTexture(doc.createTexture("big").setImage(WEBP_2048).setMimeType("image/webp"));
    mat.setOcclusionTexture(doc.createTexture("odd").setImage(WEBP_100).setMimeType("image/webp"));
    const msgs = messages(validateEnvDocument(doc, OK("props")));
    expect(msgs.some((m) => m.includes('texture "png" is image/png, must be image/webp'))).toBe(
      true,
    );
    expect(msgs).toContain('texture "big" is 2048x2048, max 1024');
    expect(msgs).toContain('texture "odd" is 100x100, not power of two');
  });

  it("applies the 512 px limit at LOD1", async () => {
    const doc = build("props");
    const big = await webp(1024, 1024);
    doc
      .getRoot()
      .listMaterials()[0]!
      .setNormalTexture(doc.createTexture("m").setImage(big).setMimeType("image/webp"));
    expect(messages(validateEnvDocument(doc, { ...OK("props"), lod: 1 }))).toContain(
      'texture "m" is 1024x1024, max 512',
    );
    expect(messages(validateEnvDocument(doc, OK("props")))).toEqual([]);
  });

  it("reports more than 16 textures", () => {
    const doc = build("props");
    const mat = doc.getRoot().listMaterials()[0]!;
    mat.setNormalTexture(doc.createTexture("a").setImage(WEBP_8).setMimeType("image/webp"));
    for (let i = 0; i < 16; i++)
      doc
        .createMaterial(`MP_X${i}`)
        .setBaseColorTexture(doc.createTexture(`x${i}`).setImage(WEBP_8).setMimeType("image/webp"));
    expect(messages(validateEnvDocument(doc, OK("props")))).toContain(
      `18 textures exceeds the limit of ${ENV_BUDGET.maxTextures}`,
    );
  });

  it("reports too many triangles and bytes per kind and LOD", () => {
    const doc = build("props");
    addPiece(doc, "Prop_Big", doc.getRoot().listMaterials()[0]!, 0, ENV_BUDGET.props.lod0.tris);
    expect(messages(validateEnvDocument(doc, { ...OK("props"), bytes: 4_000_000 }))).toEqual([
      `file has ${ENV_BUDGET.props.lod0.tris + 2} triangles, max ${ENV_BUDGET.props.lod0.tris}`,
      "file is 4000000 bytes, max 3145728",
    ]);
    const kit = build("kit");
    expect(messages(validateEnvDocument(kit, { ...OK("kit"), lod: 1, bytes: 1_300_000 }))).toEqual([
      `file is 1300000 bytes, max ${ENV_BUDGET.kit.lod1.bytes}`,
    ]);
  });

  it("reports pieces floating above the ground or with silly scale", () => {
    const doc = build("props");
    const mat = doc.getRoot().listMaterials()[0]!;
    addPiece(doc, "Prop_Floating", mat, 1.5);
    const msgs = messages(validateEnvDocument(doc, OK("props")));
    expect(msgs).toContain('"Prop_Floating" base is at y=1.500, expected 0');
  });

  it("reports a primitive without normals or uv", () => {
    const doc = build("props");
    const prim = doc.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
    prim.setAttribute("TEXCOORD_0", null);
    expect(messages(validateEnvDocument(doc, OK("props")))).toContain(
      "a primitive lacks NORMAL or TEXCOORD_0",
    );
  });
});

describe("validateEnvManifest", () => {
  const a = new Uint8Array([1, 2, 3, 4]);
  const hdr = new Uint8Array([7, 7]);
  const sha = (d: Uint8Array) => createHash("sha256").update(d).digest("hex");
  const manifest = () => ({
    version: 1,
    files: {
      "kit.glb": { bytes: 4, sha256: sha(a), tris: 10, textures: [], nodes: ["Kit_Column"] },
    },
    assets: { "hall.hdr": { bytes: 2, sha256: sha(hdr) } },
  });

  it("accepts a matching manifest", () => {
    expect(validateEnvManifest(manifest(), { "kit.glb": a, "hall.hdr": hdr })).toEqual([]);
  });

  it("reports mismatches, unlisted and missing files, bad nodes", () => {
    const b = new Uint8Array([9, 9, 9]);
    const msgs = messages(
      validateEnvManifest(manifest(), { "kit.glb": b, "other.glb": a, "hall.hdr": a }),
    );
    expect(msgs.some((m) => m.includes("sha256 mismatch"))).toBe(true);
    expect(msgs).toContain('"other.glb" is not listed in the manifest');
    expect(msgs).toContain('"hall.hdr" does not match manifest.assets');
    const m = manifest();
    (m.files["kit.glb"] as { nodes: unknown }).nodes = [1];
    expect(messages(validateEnvManifest(m, { "kit.glb": a, "hall.hdr": hdr }))[0]).toContain(
      "malformed",
    );
    expect(messages(validateEnvManifest(null, {}))).toEqual(["manifest is not an object"]);
  });
});

const ENV_DIR = path.resolve(import.meta.dirname, "../../../apps/web/public/models/env");
describe("real env files", () => {
  const manifest = JSON.parse(readFileSync(path.join(ENV_DIR, "manifest.json"), "utf8")) as {
    files: Record<string, { nodes: string[] }>;
  };

  it("public/models/env passes", async () => {
    expect(errors(await validateEnvDir(ENV_DIR))).toEqual([]);
  }, 60_000);

  it("kit and props list the expected nodes", () => {
    const kit = manifest.files["kit.glb"]!.nodes;
    for (const n of [
      "Column",
      "Pilaster",
      "Wall4",
      "Balustrade4",
      "Arch",
      "SignFrame",
      "ScreenFrame",
      "Pedestal",
      "DaisEdge",
      "DaisCorner",
      "PodiumStep1",
      "PodiumStep2",
      "PodiumStep3",
      "Trophy",
      "ChessTable",
      "PortalGate",
      "Mirror",
      "Wardrobe",
      "Planter",
      "Carpet",
    ]) {
      expect(kit).toContain(`Kit_${n}`);
    }
    const props = manifest.files["props.glb"]!.nodes;
    for (const n of ["Chandelier", "Bench", "Chest_Wood", "Plant_1_Big", "Flower_3_Group"]) {
      expect(props).toContain(`Prop_${n}`);
    }
    expect(manifest.files["kit.lod1.glb"]!.nodes).toEqual(kit);
    expect(manifest.files["props.lod1.glb"]!.nodes).toEqual(props);
  });
});
