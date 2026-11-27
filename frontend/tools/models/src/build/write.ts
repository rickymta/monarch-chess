import { type Document, PropertyType, type Texture } from "@gltf-transform/core";
import {
  EXTMeshoptCompression,
  EXTTextureWebP,
  KHRMeshQuantization,
} from "@gltf-transform/extensions";
import {
  dedup,
  meshopt,
  prune,
  resample,
  simplifyPrimitive,
  weld,
} from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";
import { webp } from "./textures.ts";

/** Role of a texture from how materials use it. */
function textureKind(doc: Document, tex: Texture): "color" | "normal" | "data" {
  for (const m of doc.getRoot().listMaterials()) {
    if (m.getNormalTexture() === tex) return "normal";
    if (m.getMetallicRoughnessTexture() === tex || m.getOcclusionTexture() === tex) return "data";
  }
  return "color";
}

/** Resizes every texture to at most `max` and encodes WebP. */
export async function finishTextures(doc: Document, max: number): Promise<void> {
  doc.createExtension(EXTTextureWebP).setRequired(true);
  for (const tex of doc.getRoot().listTextures()) {
    const img = tex.getImage()!;
    const meta = await sharp(img).metadata();
    const size = Math.min(max, meta.width ?? max);
    if (tex.getMimeType() === "image/webp" && (meta.width ?? 0) <= max) continue;
    tex.setImage(await webp(img, size, textureKind(doc, tex))).setMimeType("image/webp");
    if (tex.getURI()) tex.setURI(tex.getURI().replace(/\.png$/i, ".webp"));
  }
}

export async function compress(
  doc: Document,
  opts: { simplifyRatio?: number; anims?: boolean },
): Promise<void> {
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  // Materials are slots (tinted separately at runtime): never merge identical-looking ones.
  await doc.transform(
    dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.MESH, PropertyType.TEXTURE] }),
    prune({ keepAttributes: true, keepExtras: true }),
    weld(),
  );
  if (opts.simplifyRatio) {
    // Thin garment shells (3–20 mm off the skin) get a much smaller error than the body/hair,
    // otherwise the simplified skin can poke through the simplified cloth.
    for (const node of doc.getRoot().listNodes()) {
      const mesh = node.getMesh();
      if (!mesh) continue;
      const cloth = node.getName().startsWith("Outfit_");
      for (const prim of mesh.listPrimitives()) {
        simplifyPrimitive(prim, {
          simplifier: MeshoptSimplifier,
          ratio: cloth ? Math.min(1, opts.simplifyRatio * 1.5) : opts.simplifyRatio,
          error: cloth ? 0.002 : 0.004,
          lockBorder: true,
        });
      }
    }
  }
  await doc.transform(resample({ tolerance: 2e-4 }));
  if (opts.anims) quantizeRotations(doc);
  await doc.transform(
    prune({ keepAttributes: true, keepExtras: true }),
    meshopt({
      encoder: MeshoptEncoder,
      level: "medium",
      quantizationVolume: opts.anims ? "mesh" : "scene",
      quantizePosition: 14,
      quantizeNormal: 10,
      quantizeTexcoord: 12,
    }),
  );
}

/** Animation rotations as normalized int16 (allowed by glTF 2.0 core); halves their size. */
function quantizeRotations(doc: Document): void {
  for (const a of doc.getRoot().listAnimations()) {
    for (const ch of a.listChannels()) {
      if (ch.getTargetPath() !== "rotation") continue;
      const out = ch.getSampler()!.getOutput()!;
      const src = out.getArray()!;
      if (!(src instanceof Float32Array)) continue;
      const q = new Int16Array(src.length);
      for (let i = 0; i < src.length; i++)
        q[i] = Math.round(Math.max(-1, Math.min(1, src[i]!)) * 32767);
      out.setArray(q).setNormalized(true);
    }
  }
}
