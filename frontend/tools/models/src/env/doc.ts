/** glTF document helpers shared by the kit and props builders. */
import {
  Document,
  type Buffer,
  type Material,
  type Node,
  type Scene,
  type Texture,
  type TypedArray,
} from "@gltf-transform/core";
import { EXTTextureWebP } from "@gltf-transform/extensions";
import sharp from "sharp";

type F32 = Float32Array<ArrayBuffer>;

/** Flat attribute arrays of one primitive. */
export interface Parts {
  pos: F32;
  nrm: F32;
  uv: F32;
  /** RGBA, optional. */
  col?: F32;
  idx: Uint32Array<ArrayBuffer>;
}

export function newDoc(): { doc: Document; scene: Scene; buffer: Buffer } {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene("Scene");
  doc.getRoot().setDefaultScene(scene);
  return { doc, scene, buffer };
}

function acc(
  doc: Document,
  buffer: Buffer,
  arr: TypedArray,
  type: "SCALAR" | "VEC2" | "VEC3" | "VEC4",
) {
  return doc.createAccessor().setArray(arr).setType(type).setBuffer(buffer);
}

/**
 * Adds a root node `name` (identity transform) with one child mesh node carrying one primitive
 * per material. Positions are written as they are (already centred on x/z with base at y = 0).
 */
export function addPiece(
  doc: Document,
  scene: Scene,
  buffer: Buffer,
  name: string,
  parts: [Material, Parts][],
  extras?: Record<string, unknown>,
): Node {
  const mesh = doc.createMesh(name);
  for (const [material, p] of parts) {
    const prim = doc
      .createPrimitive()
      .setAttribute("POSITION", acc(doc, buffer, p.pos, "VEC3"))
      .setAttribute("NORMAL", acc(doc, buffer, p.nrm, "VEC3"))
      .setAttribute("TEXCOORD_0", acc(doc, buffer, p.uv, "VEC2"))
      .setIndices(acc(doc, buffer, p.idx, "SCALAR"))
      .setMaterial(material);
    if (p.col) prim.setAttribute("COLOR_0", acc(doc, buffer, p.col, "VEC4"));
    mesh.addPrimitive(prim);
  }
  const root = doc.createNode(name);
  if (extras) root.setExtras(extras);
  root.addChild(doc.createNode(`${name}.mesh`).setMesh(mesh));
  scene.addChild(root);
  return root;
}

/** Role of a texture from how materials use it. */
function textureKind(doc: Document, tex: Texture): "color" | "normal" | "data" {
  for (const m of doc.getRoot().listMaterials()) {
    if (m.getNormalTexture() === tex) return "normal";
    if (m.getMetallicRoughnessTexture() === tex || m.getOcclusionTexture() === tex) return "data";
  }
  return "color";
}

/** Square power-of-two WebP at most `max` px. Quality is tuned for the 3 MB / 1.2 MB budgets. */
export async function finishEnvTextures(doc: Document, max: number): Promise<void> {
  doc.createExtension(EXTTextureWebP).setRequired(true);
  for (const tex of doc.getRoot().listTextures()) {
    const kind = textureKind(doc, tex);
    const q = kind === "normal" ? 84 : kind === "data" ? 80 : 80;
    const img = tex.getImage()!;
    const meta = await sharp(img).metadata();
    let size = Math.min(
      max,
      1 << Math.floor(Math.log2(Math.max(meta.width ?? max, meta.height ?? max))),
    );
    if (size < 1) size = max;
    tex
      .setImage(
        new Uint8Array(
          await sharp(img)
            .resize(size, size, { kernel: "lanczos3", fit: "fill" })
            .webp({ quality: q, alphaQuality: 80, effort: 6, smartSubsample: true })
            .toBuffer(),
        ),
      )
      .setMimeType("image/webp");
    if (tex.getURI()) tex.setURI(tex.getURI().replace(/\.(png|jpe?g)$/i, ".webp"));
  }
}

/** Triangle count of a document (triangle-mode primitives). */
export function docTris(doc: Document): number {
  let n = 0;
  for (const m of doc.getRoot().listMeshes())
    for (const p of m.listPrimitives())
      n += (p.getIndices()?.getCount() ?? p.getAttribute("POSITION")!.getCount()) / 3;
  return n;
}
