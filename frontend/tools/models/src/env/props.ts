/**
 * Props: Quaternius Fantasy Props + Stylized Nature models (CC0), merged into one document.
 * Each model becomes one root node `Prop_<Name>` (base at y = 0, centred on x/z) with one
 * primitive per shared material; trim-sheet materials and textures are deduplicated.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { type Document, type Material, NodeIO, type Texture } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptSimplifier } from "meshoptimizer";
import { CACHE_DIR } from "../paths.ts";
import { addPiece, newDoc, type Parts } from "./doc.ts";

const PROPS_DIR = resolve(CACHE_DIR, "props/Exports/glTF");
const PROPS_TEX = resolve(CACHE_DIR, "props/Textures");
const NATURE_DIR = resolve(CACHE_DIR, "nature/glTF");

interface PropSrc {
  name: string;
  nature: boolean;
}

export const PROP_LIST: PropSrc[] = [
  ...[
    "Chandelier",
    "CandleStick_Stand",
    "CandleStick_Triple",
    "Banner_1_Cloth",
    "Banner_2_Cloth",
    "Bench",
    "Chair_1",
    "Stool",
    "Table_Large",
    "Bookcase_2",
    "BookStand",
    "Dummy",
    "Stall_Empty",
    "Chest_Wood",
    "Coin_Pile",
    "Vase_2",
    "Vase_4",
    "Lantern_Wall",
    "Chalice",
    "Cabinet",
    "Shelf_Arch",
  ].map((name) => ({ name, nature: false })),
  ...["Plant_1_Big", "Plant_7_Big", "Bush_Common_Flowers", "Fern_1", "Flower_3_Group"].map(
    (name) => ({
      name,
      nature: true,
    }),
  ),
];

/** Source material → shared material (and whether the source uses COLOR_0). */
const MAT_MAP: Record<string, { name: string; vertex?: boolean }> = {
  MI_Trim_Metal: { name: "MP_Metal" },
  MI_Trim_Metal_Vertex: { name: "MP_Metal", vertex: true },
  MI_Trim_Furniture: { name: "MP_Furniture" },
  MI_Trim_Props: { name: "MP_Props" },
  MI_Trim_Props_Vertex: { name: "MP_Props", vertex: true },
  MI_Trim_Cloth: { name: "MP_Cloth" },
  MI_Banner: { name: "MP_Banner" },
  Leaves: { name: "MP_Leaves" },
  Leaves_NormalTree: { name: "MP_LeavesTree" },
  Flowers: { name: "MP_Flowers" },
};
/** Materials that always carry COLOR_0 (white where the source has none). */
const VERTEX_MATS = new Set(["MP_Metal", "MP_Props"]);

const fileCache = new Map<string, Uint8Array>();
function readCached(path: string): Uint8Array {
  let b = fileCache.get(path);
  if (!b) fileCache.set(path, (b = new Uint8Array(readFileSync(path))));
  return b;
}

async function readSource(file: string, texDir: string): Promise<Document> {
  const json = JSON.parse(readFileSync(file, "utf8")) as {
    buffers: { uri: string }[];
    images?: { uri: string }[];
  };
  const resources: Record<string, Uint8Array> = {};
  for (const b of json.buffers) resources[b.uri] = readCached(resolve(dirname(file), b.uri));
  for (const im of json.images ?? []) resources[im.uri] = readCached(resolve(texDir, im.uri));
  return new NodeIO().registerExtensions(ALL_EXTENSIONS).readJSON({ json, resources } as never);
}

interface Acc {
  pos: number[];
  nrm: number[];
  uv: number[];
  col: number[];
  idx: number[];
}

/** Compacts `idx` to the vertices it uses. */
function compact(a: Acc, idx: Uint32Array): Acc {
  const remap = new Map<number, number>();
  const o: Acc = { pos: [], nrm: [], uv: [], col: [], idx: [] };
  for (const i of idx) {
    let n = remap.get(i);
    if (n === undefined) {
      n = remap.size;
      remap.set(i, n);
      o.pos.push(a.pos[i * 3]!, a.pos[i * 3 + 1]!, a.pos[i * 3 + 2]!);
      o.nrm.push(a.nrm[i * 3]!, a.nrm[i * 3 + 1]!, a.nrm[i * 3 + 2]!);
      o.uv.push(a.uv[i * 2]!, a.uv[i * 2 + 1]!);
      o.col.push(a.col[i * 4]!, a.col[i * 4 + 1]!, a.col[i * 4 + 2]!, a.col[i * 4 + 3]!);
    }
    o.idx.push(n);
  }
  return o;
}

export async function buildPropsDoc(
  lod: 0 | 1,
): Promise<{ doc: Document; tris: Record<string, number> }> {
  await MeshoptSimplifier.ready;
  const { doc, scene, buffer } = newDoc();
  const textures = new Map<string, Texture>();
  const mats = new Map<string, Material>();
  const triStats: Record<string, number> = {};

  const texture = (t: Texture | null): Texture | null => {
    if (!t) return null;
    const key = t.getURI() || t.getName();
    let out = textures.get(key);
    if (!out) {
      out = doc
        .createTexture(key.replace(/\.(png|jpe?g)$/i, ""))
        .setImage(t.getImage()!)
        .setMimeType(t.getMimeType());
      textures.set(key, out);
    }
    return out;
  };
  const material = (src: Material): Material => {
    const map = MAT_MAP[src.getName()];
    if (!map) throw new Error(`unmapped material ${src.getName()}`);
    let m = mats.get(map.name);
    if (m) return m;
    m = doc
      .createMaterial(map.name)
      .setBaseColorFactor(src.getBaseColorFactor())
      .setRoughnessFactor(src.getRoughnessFactor())
      .setMetallicFactor(src.getMetallicFactor())
      .setAlphaMode(src.getAlphaMode())
      .setAlphaCutoff(src.getAlphaCutoff())
      .setDoubleSided(src.getDoubleSided())
      .setEmissiveFactor(src.getEmissiveFactor())
      .setBaseColorTexture(texture(src.getBaseColorTexture()))
      .setNormalTexture(texture(src.getNormalTexture()))
      .setNormalScale(src.getNormalScale());
    const srcMr = src.getMetallicRoughnessTexture();
    const mr = texture(srcMr);
    m.setMetallicRoughnessTexture(mr);
    // Trim sheets ship ORM: wire its R channel as ambient occlusion too.
    if (mr && srcMr && /ORM$/.test(srcMr.getName())) m.setOcclusionTexture(mr);
    mats.set(map.name, m);
    return m;
  };

  for (const prop of PROP_LIST) {
    const dir = prop.nature ? NATURE_DIR : PROPS_DIR;
    const src = await readSource(
      resolve(dir, `${prop.name}.gltf`),
      prop.nature ? NATURE_DIR : PROPS_TEX,
    );
    const byMat = new Map<string, { m: Material; a: Acc }>();
    for (const node of src.getRoot().listNodes()) {
      const mesh = node.getMesh();
      if (!mesh) continue;
      const w = node.getWorldMatrix();
      const sx = Math.hypot(w[0]!, w[1]!, w[2]!) || 1;
      for (const prim of mesh.listPrimitives()) {
        const sm = prim.getMaterial()!;
        const info = MAT_MAP[sm.getName()]!;
        const m = material(sm);
        let e = byMat.get(m.getName());
        if (!e)
          byMat.set(m.getName(), (e = { m, a: { pos: [], nrm: [], uv: [], col: [], idx: [] } }));
        const a = e.a;
        const base = a.pos.length / 3;
        const P = prim.getAttribute("POSITION")!;
        const N = prim.getAttribute("NORMAL")!;
        const U = prim.getAttribute("TEXCOORD_0");
        const C = info.vertex ? prim.getAttribute("COLOR_0") : null;
        const v: number[] = [];
        for (let i = 0; i < P.getCount(); i++) {
          P.getElement(i, v);
          const [x, y, z] = [v[0]!, v[1]!, v[2]!];
          a.pos.push(
            w[0]! * x + w[4]! * y + w[8]! * z + w[12]!,
            w[1]! * x + w[5]! * y + w[9]! * z + w[13]!,
            w[2]! * x + w[6]! * y + w[10]! * z + w[14]!,
          );
          N.getElement(i, v);
          const [nx, ny, nz] = [v[0]!, v[1]!, v[2]!];
          const tx = (w[0]! * nx + w[4]! * ny + w[8]! * nz) / sx;
          const ty = (w[1]! * nx + w[5]! * ny + w[9]! * nz) / sx;
          const tz = (w[2]! * nx + w[6]! * ny + w[10]! * nz) / sx;
          const l = Math.hypot(tx, ty, tz) || 1;
          a.nrm.push(tx / l, ty / l, tz / l);
          if (U) {
            U.getElement(i, v);
            a.uv.push(v[0]!, v[1]!);
          } else a.uv.push(0, 0);
          if (C) {
            C.getElement(i, v);
            a.col.push(v[0]!, v[1]!, v[2]!, C.getElementSize() === 4 ? v[3]! : 1);
          } else a.col.push(1, 1, 1, 1);
        }
        const idx = prim.getIndices()!;
        for (let i = 0; i < idx.getCount(); i++) a.idx.push(idx.getScalar(i) + base);
      }
    }
    // Centre on x/z, base on y = 0.
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const { a } of byMat.values())
      for (let i = 0; i < a.pos.length; i += 3)
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k]!, a.pos[i + k]!);
          max[k] = Math.max(max[k]!, a.pos[i + k]!);
        }
    const off = [(min[0]! + max[0]!) / 2, min[1]!, (min[2]! + max[2]!) / 2];
    let total = 0;
    for (const { a } of byMat.values()) total += a.idx.length / 3;
    const parts: [Material, Parts][] = [];
    let tris = 0;
    for (const { m, a } of byMat.values()) {
      for (let i = 0; i < a.pos.length; i += 3)
        for (let k = 0; k < 3; k++) a.pos[i + k]! -= off[k]!;
      let cur = a;
      if (lod === 1 && total > 1000 && m.getAlphaMode() !== "MASK" && a.idx.length / 3 > 200) {
        const target = Math.max(300, Math.floor(a.idx.length / 2 / 3) * 3);
        const [simp] = MeshoptSimplifier.simplify(
          new Uint32Array(a.idx),
          new Float32Array(a.pos),
          3,
          target,
          0.02,
          ["LockBorder"],
        );
        cur = compact(a, simp);
      }
      tris += cur.idx.length / 3;
      parts.push([
        m,
        {
          pos: new Float32Array(cur.pos),
          nrm: new Float32Array(cur.nrm),
          uv: new Float32Array(cur.uv),
          col: VERTEX_MATS.has(m.getName()) ? new Float32Array(cur.col) : undefined,
          idx: new Uint32Array(cur.idx),
        },
      ]);
    }
    triStats[prop.name] = tris;
    addPiece(doc, scene, buffer, `Prop_${prop.name}`, parts, { prop: true });
  }
  return { doc, tris: triStats };
}
