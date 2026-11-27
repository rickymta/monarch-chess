/** Kit material library: Poly Haven PBR maps (CC0) plus untextured gold / glass / screen / veil. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Document, Material, Texture } from "@gltf-transform/core";
import { KHRTextureTransform } from "@gltf-transform/extensions";
import sharp from "sharp";
import { CACHE_DIR } from "../paths.ts";
import { graniteMaps, marbleMaps, type StoneMaps } from "./procedural.ts";

export const KIT_MATERIALS = [
  "M_Marble",
  "M_Granite",
  "M_Parquet",
  "M_Wood",
  "M_Velvet",
  "M_Plaster",
  "M_Gold",
  "M_Glass",
  "M_Screen",
  "M_Veil",
] as const;
export type KitMaterial = (typeof KIT_MATERIALS)[number];

const PH = resolve(CACHE_DIR, "polyhaven");

export const srgbToLinear = (c: number) =>
  c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
export function hexLinear(hex: string, a = 1): [number, number, number, number] {
  const n = parseInt(hex.replace("#", ""), 16);
  return [
    srgbToLinear(((n >> 16) & 255) / 255),
    srgbToLinear(((n >> 8) & 255) / 255),
    srgbToLinear((n & 255) / 255),
    a,
  ];
}

async function tex(
  doc: Document,
  id: string,
  map: "diff" | "nor_gl" | "arm",
  opts: { grey?: boolean; grade?: { saturation: number; brightness: number } } = {},
): Promise<Texture> {
  let bytes: Uint8Array = readFileSync(resolve(PH, `${id}_${map}_1k.jpg`));
  if (opts.grey) {
    // Tint-neutral albedo (the runtime tints velvet by zone colour): grey, mean ~0.8.
    const g = sharp(bytes).greyscale();
    const mean = (await g.clone().stats()).channels[0]!.mean;
    bytes = new Uint8Array(
      await g
        .linear(Math.min(3, (0.8 * 255) / mean), 0)
        .jpeg({ quality: 92 })
        .toBuffer(),
    );
  }
  if (opts.grade) {
    bytes = new Uint8Array(
      await sharp(bytes).modulate(opts.grade).jpeg({ quality: 92 }).toBuffer(),
    );
  }
  return doc.createTexture(`${id}_${map}`).setImage(bytes).setMimeType("image/jpeg");
}

/** Creates all kit materials in `doc` (textures are shared per material). */
export async function kitMaterials(doc: Document): Promise<Map<string, Material>> {
  const out = new Map<string, Material>();
  const textured = async (
    name: KitMaterial,
    id: string,
    o: {
      arm?: boolean;
      rough?: number;
      metal?: number;
      grey?: boolean;
      grade?: { saturation: number; brightness: number };
      tint?: [number, number, number];
    },
  ) => {
    const m = doc
      .createMaterial(name)
      .setBaseColorTexture(await tex(doc, id, "diff", { grey: o.grey, grade: o.grade }))
      .setNormalTexture(await tex(doc, id, "nor_gl"))
      .setRoughnessFactor(o.rough ?? 1)
      .setMetallicFactor(o.metal ?? 1);
    if (o.tint) m.setBaseColorFactor([...o.tint, 1]);
    if (o.arm) {
      const arm = await tex(doc, id, "arm");
      m.setOcclusionTexture(arm).setMetallicRoughnessTexture(arm);
    } else {
      m.setMetallicFactor(0);
    }
    out.set(name, m);
  };
  // Procedural stone (tileable): one texture covers ~1.8 m (marble) / ~1.5 m (granite).
  const stone = (name: KitMaterial, maps: StoneMaps, repeat: number) => {
    const t = (n: string, b: Uint8Array) =>
      doc.createTexture(`${name}_${n}`).setImage(b).setMimeType("image/png");
    const arm = t("arm", maps.arm);
    const m = doc
      .createMaterial(name)
      .setBaseColorTexture(t("diff", maps.diff))
      .setNormalTexture(t("nor", maps.nor))
      .setOcclusionTexture(arm)
      .setMetallicRoughnessTexture(arm)
      .setRoughnessFactor(1)
      .setMetallicFactor(1);
    const tt = doc.createExtension(KHRTextureTransform).setRequired(true);
    for (const info of [
      m.getBaseColorTextureInfo(),
      m.getNormalTextureInfo(),
      m.getOcclusionTextureInfo(),
      m.getMetallicRoughnessTextureInfo(),
    ]) {
      info!.setExtension("KHR_texture_transform", tt.createTransform().setScale([repeat, repeat]));
    }
    out.set(name, m);
  };
  stone("M_Marble", await marbleMaps(), 0.55);
  stone("M_Granite", await graniteMaps(), 0.66);
  await textured("M_Parquet", "herringbone_parquet", { arm: true, rough: 1 });
  await textured("M_Wood", "dark_wood", { arm: true, rough: 1, tint: [0.62, 0.56, 0.52] });
  await textured("M_Velvet", "velour_velvet", { rough: 0.95, grey: true });
  await textured("M_Plaster", "beige_wall_001", {
    rough: 0.92,
    grade: { saturation: 0.85, brightness: 1.35 },
  });
  out.set(
    "M_Gold",
    doc
      .createMaterial("M_Gold")
      .setBaseColorFactor(hexLinear("#e0b44c"))
      .setMetallicFactor(1)
      .setRoughnessFactor(0.3),
  );
  out.set(
    "M_Glass",
    doc
      .createMaterial("M_Glass")
      .setBaseColorFactor([0.92, 0.96, 1, 1])
      .setMetallicFactor(1)
      .setRoughnessFactor(0.05),
  );
  out.set(
    "M_Screen",
    doc
      .createMaterial("M_Screen")
      .setBaseColorFactor([0.02, 0.03, 0.04, 1])
      .setEmissiveFactor([0.1, 0.14, 0.18])
      .setMetallicFactor(0)
      .setRoughnessFactor(0.4),
  );
  out.set(
    "M_Veil",
    doc
      .createMaterial("M_Veil")
      .setBaseColorFactor([0.15, 0.85, 0.8, 0.45])
      .setEmissiveFactor([0.2, 0.9, 0.85])
      .setAlphaMode("BLEND")
      .setDoubleSided(true)
      .setMetallicFactor(0)
      .setRoughnessFactor(0.5),
  );
  return out;
}
