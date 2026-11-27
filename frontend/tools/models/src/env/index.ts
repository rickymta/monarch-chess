/**
 * Builds the lobby environment files into `apps/web/public/models/env/`:
 * `kit.glb`/`kit.lod1.glb` (generated architecture + material library),
 * `props.glb`/`props.lod1.glb` (Quaternius props, CC0), `hall.hdr` and `manifest.json`.
 *
 *   node src/fetch.ts        # once: download sources (Poly Haven, Quaternius)
 *   node src/env/index.ts    # then: rebuild (optionally: kit | props | kit.lod1 | ...)
 *
 * `DIMS=1` also prints the bounding box of every root node.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Document } from "@gltf-transform/core";
import { getBounds } from "@gltf-transform/functions";
import { newIO } from "../build/character.ts";
import { compress } from "../build/write.ts";
import { CACHE_DIR, WEB_DIR } from "../paths.ts";
import { docTris, finishEnvTextures } from "./doc.ts";
import { buildKitDoc } from "./kit-doc.ts";
import { buildPropsDoc } from "./props.ts";

const OUT = resolve(WEB_DIR, "public/models/env");

interface Entry {
  bytes: number;
  sha256: string;
  tris: number;
  textures: string[];
  nodes: string[];
}

async function write(name: string, doc: Document, files: Record<string, Entry>): Promise<void> {
  const bin = await newIO().writeBinary(doc);
  writeFileSync(resolve(OUT, name), bin);
  const nodes = doc
    .getRoot()
    .listScenes()[0]!
    .listChildren()
    .map((n) => n.getName());
  files[name] = {
    bytes: bin.byteLength,
    sha256: createHash("sha256").update(bin).digest("hex"),
    tris: docTris(doc),
    textures: doc
      .getRoot()
      .listTextures()
      .map((t) => t.getName()),
    nodes,
  };
  console.log(
    `${name}: ${(bin.byteLength / 1024).toFixed(0)} KB, ${files[name].tris} tris, ${files[name].textures.length} textures, ${nodes.length} nodes`,
  );
}

function dims(doc: Document): void {
  for (const n of doc.getRoot().listScenes()[0]!.listChildren()) {
    const b = getBounds(n);
    const f = (a: number[]) => a.map((v) => v.toFixed(2)).join(", ");
    console.log(
      `  ${n.getName().padEnd(26)} size ${f(b.max.map((v, i) => v - b.min[i]!))}  min ${f(b.min)}`,
    );
  }
}

const only = process.argv.slice(2);
const want = (name: string) => !only.length || only.some((o) => name.startsWith(o));
mkdirSync(OUT, { recursive: true });
const files: Record<string, Entry> = {};

for (const lod of [0, 1] as const) {
  const name = `kit${lod ? ".lod1" : ""}.glb`;
  if (!want(name)) continue;
  const { doc, windingErrors } = await buildKitDoc(lod);
  for (const [k, v] of Object.entries(windingErrors))
    console.warn(`  winding: ${k} has ${v} inverted triangles`);
  await finishEnvTextures(doc, lod ? 512 : 1024);
  await compress(doc, {});
  if (!lod && process.env["DIMS"]) dims(doc);
  await write(name, doc, files);
}
for (const lod of [0, 1] as const) {
  const name = `props${lod ? ".lod1" : ""}.glb`;
  if (!want(name)) continue;
  const { doc } = await buildPropsDoc(lod);
  await finishEnvTextures(doc, lod ? 512 : 1024);
  await compress(doc, {});
  if (!lod && process.env["DIMS"]) dims(doc);
  await write(name, doc, files);
}

const hdrSrc = resolve(CACHE_DIR, "polyhaven/ballroom_1k.hdr");
if (existsSync(hdrSrc)) copyFileSync(hdrSrc, resolve(OUT, "hall.hdr"));

// Keep entries of files not rebuilt this run.
const manifestPath = resolve(OUT, "manifest.json");
if (only.length && existsSync(manifestPath)) {
  const old = JSON.parse(readFileSync(manifestPath, "utf8")) as { files: Record<string, Entry> };
  for (const [k, v] of Object.entries(old.files))
    if (!files[k] && existsSync(resolve(OUT, k))) files[k] = v;
}
const hdr = readFileSync(resolve(OUT, "hall.hdr"));
const manifest = {
  version: 1,
  files: Object.fromEntries(Object.entries(files).sort()),
  assets: {
    "hall.hdr": { bytes: hdr.byteLength, sha256: createHash("sha256").update(hdr).digest("hex") },
  },
};
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
