/**
 * Builds every lobby character file into `apps/web/public/models/characters/`.
 *
 *   node src/fetch.ts        # once: download the CC0 source packs
 *   node src/build/index.ts  # then: rebuild the models + manifest.json
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Document } from "@gltf-transform/core";
import type { BodyType } from "../../../../apps/web/src/lobby/avatar-data.ts";
import { CLIP_NAMES } from "../../../../apps/web/src/lobby/models/model-spec.ts";
import { OUT_DIR } from "../paths.ts";
import { buildAnims } from "./anims.ts";
import { buildCharacter, newIO } from "./character.ts";
import { compress, finishTextures } from "./write.ts";

interface Entry {
  bytes: number;
  sha256: string;
  tris: number;
  textures: string[];
}

function tris(doc: Document): number {
  let n = 0;
  for (const m of doc.getRoot().listMeshes())
    for (const p of m.listPrimitives())
      n += (p.getIndices()?.getCount() ?? p.getAttribute("POSITION")!.getCount()) / 3;
  return n;
}

async function write(name: string, doc: Document, files: Record<string, Entry>): Promise<void> {
  const bin = await newIO().writeBinary(doc);
  writeFileSync(resolve(OUT_DIR, name), bin);
  files[name] = {
    bytes: bin.byteLength,
    sha256: createHash("sha256").update(bin).digest("hex"),
    tris: tris(doc),
    textures: doc
      .getRoot()
      .listTextures()
      .map((t) => t.getName()),
  };
  console.log(
    `${name}: ${(bin.byteLength / 1024).toFixed(0)} KB, ${files[name].tris} tris, ${files[name].textures.length} textures`,
  );
}

const only = process.argv.slice(2);
mkdirSync(OUT_DIR, { recursive: true });
const files: Record<string, Entry> = {};
const bodies: BodyType[] = ["nam", "nu"];
for (const body of bodies) {
  for (const lod of [0, 1] as const) {
    const name = `char-${body}${lod ? ".lod1" : ""}.glb`;
    if (only.length && !only.some((o) => name.includes(o))) continue;
    const { doc, stats } = await buildCharacter(body);
    if (lod === 0) console.log(`${body}: skin reference ${stats.skinRef}`);
    await finishTextures(doc, lod ? 512 : 1024);
    await compress(doc, { simplifyRatio: lod ? 0.34 : undefined });
    await write(name, doc, files);
  }
}
if (!only.length || only.includes("anims")) {
  const anims = await buildAnims();
  await compress(anims, { anims: true });
  await write("anims.glb", anims, files);
}

// Keep entries of files not rebuilt this run.
if (only.length) {
  const { readFileSync, existsSync } = await import("node:fs");
  const prev = resolve(OUT_DIR, "manifest.json");
  if (existsSync(prev)) {
    const old = JSON.parse(readFileSync(prev, "utf8")) as { files: Record<string, Entry> };
    for (const [k, v] of Object.entries(old.files))
      if (!files[k] && readdirSync(OUT_DIR).includes(k)) files[k] = v;
  }
}
const manifest = {
  version: 1,
  files: Object.fromEntries(Object.entries(files).sort()),
  clips: CLIP_NAMES,
};
writeFileSync(resolve(OUT_DIR, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
