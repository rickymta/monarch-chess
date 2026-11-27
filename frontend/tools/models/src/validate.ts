/**
 * Validator for the character model standard (spec §3, §4, §5, §9). Pure checks run on
 * gltf-transform Documents; `validateModelDir` does the file IO.
 */
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  NodeIO,
  type Accessor,
  type Document,
  type Node,
  type Primitive,
} from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { getBounds } from "@gltf-transform/functions";
import { MeshoptDecoder } from "meshoptimizer";
import { OUTFITS } from "../../../apps/web/src/lobby/avatar-data.ts";
import {
  ANIM_REST_PELVIS,
  BODY_HAIR,
  BUDGET,
  CLIP_NAMES,
  DEFAULT_HAIR,
  MATERIAL_SLOTS,
  MESH,
  REGION_COUNT,
  REQUIRED_BONES,
  REQUIRED_EXTENSIONS,
} from "../../../apps/web/src/lobby/models/model-spec.ts";

export interface Issue {
  file: string;
  level: "error" | "warn";
  message: string;
}

export interface CharacterOpts {
  lod: 0 | 1;
  bytes: number;
  name: string;
}

export interface AnimsOpts {
  bytes: number;
  name: string;
}

export interface Manifest {
  version: 1;
  files: Record<string, { bytes: number; sha256: string; tris: number; textures: string[] }>;
  clips: string[];
}

// Registering the extensions also teaches gltf-transform to read WebP sizes (Texture.getSize).
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

const OUTFIT_IDS: readonly string[] = OUTFITS.map((o) => o.id);
const OUTFIT_RE = new RegExp(`^Outfit_(${OUTFIT_IDS.join("|")})_[a-z0-9-]+$`);
const TRIANGLES = 4;
const MAX_CLIP_SECONDS = 10;

function isPow2(n: number): boolean {
  return n > 0 && (n & (n - 1)) === 0;
}

function meshNodes(doc: Document): Node[] {
  return doc
    .getRoot()
    .listNodes()
    .filter((n) => n.getMesh() !== null);
}

function triCount(prim: Primitive): number {
  if (prim.getMode() !== TRIANGLES) return 0;
  const idx = prim.getIndices();
  if (idx) return Math.floor(idx.getCount() / 3);
  const pos = prim.getAttribute("POSITION");
  return pos ? Math.floor(pos.getCount() / 3) : 0;
}

function nodeTris(node: Node): number {
  return node
    .getMesh()!
    .listPrimitives()
    .reduce((s, p) => s + triCount(p), 0);
}

function readHideRegions(node: Node): number[] | null {
  const v = node.getExtras()["hideRegions"];
  if (!Array.isArray(v)) return null;
  return v as number[];
}

function validRegionInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v < REGION_COUNT;
}

/** Body triangles of one primitive that remain visible when `hidden` regions are removed. */
function visibleBodyTris(prim: Primitive, hidden: ReadonlySet<number>): number {
  const region = prim.getAttribute("_REGION");
  if (!region) return triCount(prim);
  const idx = prim.getIndices();
  const tris = triCount(prim);
  let visible = 0;
  for (let t = 0; t < tris; t++) {
    let allHidden = true;
    for (let k = 0; k < 3; k++) {
      const vi = idx ? idx.getScalar(t * 3 + k) : t * 3 + k;
      if (!hidden.has(region.getScalar(vi))) {
        allHidden = false;
        break;
      }
    }
    if (!allHidden) visible++;
  }
  return visible;
}

export function validateCharacterDocument(doc: Document, opts: CharacterOpts): Issue[] {
  const file = opts.name;
  const issues: Issue[] = [];
  const err = (message: string) => issues.push({ file, level: "error", message });
  const budget = opts.lod === 1 ? BUDGET.lod1 : BUDGET.lod0;
  const root = doc.getRoot();

  // Extensions.
  const used = new Set(root.listExtensionsUsed().map((e) => e.extensionName));
  for (const ext of REQUIRED_EXTENSIONS) {
    if (!used.has(ext)) err(`missing required extension ${ext}`);
  }

  // Skin.
  const skins = root.listSkins();
  let jointNames = new Set<string>();
  if (skins.length !== 1) {
    err(`expected exactly 1 skin, found ${skins.length}`);
  }
  const skin = skins[0];
  if (skin) {
    const joints = skin.listJoints();
    jointNames = new Set(joints.map((j) => j.getName()));
    if (joints.length > BUDGET.maxJoints) {
      err(`${joints.length} joints exceeds the limit of ${BUDGET.maxJoints}`);
    }
    for (const bone of REQUIRED_BONES) {
      if (!jointNames.has(bone)) err(`missing required bone "${bone}"`);
    }
  }

  // Body type from the file name (needed for hair styles and default hair).
  const bodyMatch = /char-(nam|nu)\b/.exec(path.basename(opts.name));
  const body = bodyMatch ? (bodyMatch[1] as "nam" | "nu") : null;
  if (!body) err(`cannot tell body type (nam|nu) from file name "${opts.name}"`);

  // Mesh nodes: names, skinning attributes.
  const nodes = meshNodes(doc);
  const allowedHair = new Set(body ? BODY_HAIR[body].map((s) => MESH.hair(s)) : []);
  const fixed = new Set<string>([MESH.body, MESH.eyes, MESH.brows]);
  const byName = new Map<string, Node[]>();
  const outfitNodes = new Map<string, Node[]>();
  for (const n of nodes) {
    const name = n.getName();
    const list = byName.get(name) ?? [];
    list.push(n);
    byName.set(name, list);
    const m = OUTFIT_RE.exec(name);
    if (m) {
      const id = m[1]!;
      outfitNodes.set(id, [...(outfitNodes.get(id) ?? []), n]);
    } else if (!fixed.has(name) && !(body && allowedHair.has(name))) {
      err(`invalid mesh node name "${name}"`);
    }
    if (!n.getSkin()) err(`mesh node "${name}" is not skinned`);
    for (const prim of n.getMesh()!.listPrimitives()) {
      if (!prim.getAttribute("JOINTS_0") || !prim.getAttribute("WEIGHTS_0")) {
        err(`mesh node "${name}" has a primitive without JOINTS_0/WEIGHTS_0`);
      }
      if (prim.getAttribute("JOINTS_1") || prim.getAttribute("WEIGHTS_1")) {
        err(`mesh node "${name}" uses more than ${BUDGET.maxInfluences} influences (JOINTS_1)`);
      }
    }
  }
  for (const [name, list] of byName) {
    if (list.length > 1) err(`mesh node name "${name}" is used ${list.length} times`);
  }
  for (const id of OUTFIT_IDS) {
    if (!outfitNodes.has(id)) err(`outfit "${id}" has no Outfit_${id}_* node`);
  }
  for (const required of [MESH.body, MESH.eyes, MESH.brows]) {
    if (!byName.has(required)) err(`missing mesh node "${required}"`);
  }
  if (body) {
    for (const style of BODY_HAIR[body]) {
      if (!byName.has(MESH.hair(style))) {
        err(
          style === DEFAULT_HAIR[body]
            ? `missing default hair node "${MESH.hair(style)}"`
            : `missing hair node "${MESH.hair(style)}"`,
        );
      }
    }
  }

  // Skin weights: sum ≈ 1 and no all-zero vertex.
  for (const n of nodes) {
    let bad = 0;
    for (const prim of n.getMesh()!.listPrimitives()) {
      const w = prim.getAttribute("WEIGHTS_0");
      if (!w) continue;
      const e = [0, 0, 0, 0];
      for (let i = 0, c = w.getCount(); i < c; i++) {
        w.getElement(i, e);
        const sum = e[0]! + e[1]! + e[2]! + e[3]!;
        if (!(sum >= 0.99 && sum <= 1.01)) bad++;
      }
    }
    if (bad > 0)
      err(`mesh node "${n.getName()}": ${bad} vertices with WEIGHTS_0 sum outside 0.99..1.01`);
  }

  // Regions.
  const bodyNode = byName.get(MESH.body)?.[0];
  if (bodyNode) {
    for (const prim of bodyNode.getMesh()!.listPrimitives()) {
      const region = prim.getAttribute("_REGION");
      if (!region) {
        err("Body primitive has no _REGION attribute");
        continue;
      }
      if (region.getNormalized()) err("Body _REGION must not be normalized");
      for (let i = 0, n = region.getCount(); i < n; i++) {
        const v = region.getScalar(i);
        if (!validRegionInt(v)) {
          err(`Body _REGION value ${v} at vertex ${i} is outside [0, ${REGION_COUNT})`);
          break;
        }
      }
    }
  }
  for (const [id, list] of outfitNodes) {
    for (const n of list) {
      const hide = readHideRegions(n);
      if (!hide) err(`${n.getName()} has no extras.hideRegions array`);
      else if (!hide.every(validRegionInt)) {
        err(`${n.getName()} extras.hideRegions has invalid values (${JSON.stringify(hide)})`);
      }
      const spread = n.getExtras()["armSpread"];
      if (spread !== undefined && !(typeof spread === "number" && spread >= 0 && spread <= 0.4)) {
        err(
          `${n.getName()} extras.armSpread must be a finite number in [0, 0.4], got ${JSON.stringify(spread)}`,
        );
      }
      void id;
    }
  }

  // Materials.
  const slots = new Set<string>(MATERIAL_SLOTS);
  for (const m of root.listMaterials()) {
    if (!slots.has(m.getName())) err(`invalid material name "${m.getName()}"`);
  }

  // Textures.
  const textures = root.listTextures();
  if (textures.length > BUDGET.maxTextures) {
    err(`${textures.length} textures exceeds the limit of ${BUDGET.maxTextures}`);
  }
  if (textures.length > 0 && !used.has("EXT_texture_webp")) {
    err("textures present but EXT_texture_webp is not used");
  }
  for (const t of textures) {
    const label = t.getName() || t.getURI() || "(unnamed texture)";
    if (t.getMimeType() !== "image/webp") {
      err(`texture "${label}" is ${t.getMimeType() || "unknown type"}, must be image/webp`);
    }
    const size = t.getSize();
    if (!size) {
      err(`texture "${label}" size cannot be read`);
      continue;
    }
    const [w, h] = size;
    if (w > budget.maxTexture || h > budget.maxTexture) {
      err(`texture "${label}" is ${w}x${h}, max ${budget.maxTexture}`);
    }
    if (!isPow2(w) || !isPow2(h)) err(`texture "${label}" is ${w}x${h}, not power of two`);
  }

  // Triangles.
  const fileTris = nodes.reduce((s, n) => s + nodeTris(n), 0);
  if (fileTris > budget.fileTris) err(`file has ${fileTris} triangles, max ${budget.fileTris}`);

  if (bodyNode && body) {
    const fixedNodes = [MESH.eyes, MESH.brows, MESH.hair(DEFAULT_HAIR[body])]
      .map((n) => byName.get(n)?.[0])
      .filter((n): n is Node => !!n);
    for (const id of OUTFIT_IDS) {
      const oNodes = outfitNodes.get(id) ?? [];
      const hidden = new Set<number>();
      for (const n of oNodes) for (const r of readHideRegions(n) ?? []) hidden.add(r);
      let tris = 0;
      const mats = new Set<unknown>();
      const addPrim = (p: Primitive, count: number) => {
        tris += count;
        if (count > 0) mats.add(p.getMaterial());
      };
      for (const p of bodyNode.getMesh()!.listPrimitives()) {
        addPrim(p, visibleBodyTris(p, hidden));
      }
      for (const n of [...fixedNodes, ...oNodes]) {
        for (const p of n.getMesh()!.listPrimitives()) addPrim(p, triCount(p));
      }
      if (tris > budget.visibleTris) {
        err(`outfit "${id}": ${tris} visible triangles, max ${budget.visibleTris}`);
      }
      // Facial hair combines with a hairstyle (NPC presets, e.g. Buzzed + Beard): check the
      // largest such pair instead of the default hair.
      const hairNodes = BODY_HAIR[body]
        .map((st) => byName.get(MESH.hair(st))?.[0])
        .filter((n): n is Node => !!n)
        .map((n) => ({ name: n.getName(), tris: nodeTris(n) }));
      const facial = hairNodes.filter((h) => h.name === MESH.hair("Beard"));
      const styles = hairNodes
        .filter((h) => h.name !== MESH.hair("Beard"))
        .sort((a, b) => b.tris - a.tris);
      const [h1, h2] = [styles[0], facial[0]];
      if (h1 && h2) {
        const defaultTris = fixedNodes
          .filter((n) => n.getName() === MESH.hair(DEFAULT_HAIR[body]))
          .reduce((sum, n) => sum + nodeTris(n), 0);
        const pair = tris - defaultTris + h1.tris + h2.tris;
        if (pair > budget.visibleTris) {
          err(
            `outfit "${id}" with hairs ${h1.name}+${h2.name}: ${pair} visible triangles, max ${budget.visibleTris}`,
          );
        }
      }
      if (mats.size > BUDGET.maxVisibleMaterials) {
        err(`outfit "${id}": ${mats.size} visible materials, max ${BUDGET.maxVisibleMaterials}`);
      }
    }
  }

  // Bytes.
  if (opts.bytes > budget.bytes) err(`file is ${opts.bytes} bytes, max ${budget.bytes}`);

  // Scene bounds (Body, world space).
  if (bodyNode) {
    const b = bodyNode.getSkin() ? skinnedBounds(bodyNode) : getBounds(bodyNode);
    const height = b.max[1]! - b.min[1]!;
    const minY = b.min[1]!;
    if (!Number.isFinite(height) || height < 1.6 || height > 1.85) {
      err(`Body height ${height.toFixed(3)} is outside [1.6, 1.85]`);
    }
    if (!Number.isFinite(minY) || Math.abs(minY) > 0.03) {
      err(`Body min y ${minY.toFixed(3)} is not within 0.03 of 0`);
    }
  }

  return issues;
}

/**
 * World-space bounds of a skinned mesh in its bind pose: Σ wᵢ · jointWorldᵢ · inverseBindᵢ · v.
 * Quantization stores its dequantization transform in the inverse bind matrices, so plain node
 * bounds would be wrong for skinned meshes.
 */
export function skinnedBounds(node: Node): { min: number[]; max: number[] } {
  const skin = node.getSkin()!;
  const joints = skin.listJoints();
  const ibmAcc = skin.getInverseBindMatrices();
  const el: number[] = [];
  const mats = joints.map((j, i) => {
    const ibm = ibmAcc ? (ibmAcc.getElement(i, el), [...el]) : identity();
    return mul4(j.getWorldMatrix() as unknown as number[], ibm);
  });
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const p: number[] = [],
    jw: number[] = [],
    ww: number[] = [];
  for (const prim of node.getMesh()?.listPrimitives() ?? []) {
    const pos = prim.getAttribute("POSITION");
    const ja = prim.getAttribute("JOINTS_0");
    const wa = prim.getAttribute("WEIGHTS_0");
    if (!pos || !ja || !wa) continue;
    for (let i = 0; i < pos.getCount(); i++) {
      pos.getElement(i, p);
      ja.getElement(i, jw);
      wa.getElement(i, ww);
      const out = [0, 0, 0];
      for (let k = 0; k < 4; k++) {
        const w = ww[k]!;
        if (!w) continue;
        const m = mats[jw[k]!]!;
        for (let r = 0; r < 3; r++)
          out[r]! += w * (m[r]! * p[0]! + m[4 + r]! * p[1]! + m[8 + r]! * p[2]! + m[12 + r]!);
      }
      for (let r = 0; r < 3; r++) {
        min[r] = Math.min(min[r]!, out[r]!);
        max[r] = Math.max(max[r]!, out[r]!);
      }
    }
  }
  return { min, max };
}

function identity(): number[] {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

/** Column-major 4×4 multiply a·b. */
function mul4(a: number[], b: number[]): number[] {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      for (let k = 0; k < 4; k++) o[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return o;
}

function accessorMaxScalar(acc: Accessor): number {
  let max = -Infinity;
  for (let i = 0, n = acc.getCount(); i < n; i++) max = Math.max(max, acc.getScalar(i));
  return max;
}

export function validateAnimsDocument(doc: Document, opts: AnimsOpts): Issue[] {
  const file = opts.name;
  const issues: Issue[] = [];
  const err = (message: string) => issues.push({ file, level: "error", message });
  const root = doc.getRoot();

  const used = new Set(root.listExtensionsUsed().map((e) => e.extensionName));
  if (!used.has("EXT_meshopt_compression")) err("missing extension EXT_meshopt_compression");

  if (root.listMeshes().length > 0) {
    issues.push({ file, level: "warn", message: "anims file should not contain meshes" });
  }

  const skin = root.listSkins()[0];
  const bones = new Set<string>(
    skin
      ? skin.listJoints().map((j) => j.getName())
      : root
          .listNodes()
          .map((n) => n.getName())
          .filter(Boolean),
  );
  for (const bone of REQUIRED_BONES) {
    if (!bones.has(bone)) err(`skeleton is missing required bone "${bone}"`);
  }

  const pelvis = root.listNodes().find((n) => n.getName() === "pelvis");
  if (pelvis) {
    const t = pelvis.getTranslation();
    if (ANIM_REST_PELVIS.some((v, i) => Math.abs(v - t[i]!) > 1e-3)) {
      err(
        `pelvis rest translation [${t.map((v) => v.toFixed(4)).join(", ")}] differs from ANIM_REST_PELVIS [${ANIM_REST_PELVIS.join(", ")}]`,
      );
    }
  }

  const anims = root.listAnimations();
  const clipNames = new Set(anims.map((a) => a.getName()));
  for (const clip of CLIP_NAMES) {
    if (!clipNames.has(clip)) err(`missing clip "${clip}"`);
  }

  for (const anim of anims) {
    const clip = anim.getName();
    let duration = 0;
    for (const ch of anim.listChannels()) {
      const target = ch.getTargetNode();
      const targetName = target?.getName() ?? "(none)";
      const p = ch.getTargetPath();
      if (!target || !bones.has(targetName)) {
        err(`clip "${clip}": channel targets "${targetName}", which is not a skeleton bone`);
      }
      if (p === "rotation") {
        // allowed
      } else if (p === "translation") {
        if (targetName !== "pelvis") {
          err(`clip "${clip}": translation channel on "${targetName}" (only pelvis allowed)`);
        }
      } else {
        err(`clip "${clip}": ${p ?? "unknown"} channel on "${targetName}" is not allowed`);
      }
      const input = ch.getSampler()?.getInput();
      if (input) duration = Math.max(duration, accessorMaxScalar(input));
    }
    if (!(duration > 0)) err(`clip "${clip}" has zero duration`);
    else if (duration > MAX_CLIP_SECONDS) {
      err(`clip "${clip}" lasts ${duration.toFixed(2)} s, max ${MAX_CLIP_SECONDS}`);
    }
  }

  if (opts.bytes > BUDGET.anims.bytes) {
    err(`file is ${opts.bytes} bytes, max ${BUDGET.anims.bytes}`);
  }
  return issues;
}

function restAngles(doc: Document): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const n of doc.getRoot().listNodes()) {
    if ((REQUIRED_BONES as readonly string[]).includes(n.getName())) {
      out.set(n.getName(), n.getRotation().slice());
    }
  }
  return out;
}

/** WARN listing required bones whose rest rotation differs from the anims skeleton by > 2°. */
export function compareRestPoses(charDoc: Document, animsDoc: Document, name: string): Issue[] {
  const a = restAngles(charDoc);
  const b = restAngles(animsDoc);
  const off: string[] = [];
  for (const bone of REQUIRED_BONES) {
    const q = a.get(bone);
    const r = b.get(bone);
    if (!q || !r) continue;
    const dot = Math.min(
      1,
      Math.abs(q[0]! * r[0]! + q[1]! * r[1]! + q[2]! * r[2]! + q[3]! * r[3]!),
    );
    const deg = (2 * Math.acos(dot) * 180) / Math.PI;
    if (deg > 2) off.push(`${bone} ${deg.toFixed(1)}°`);
  }
  if (off.length === 0) return [];
  return [
    {
      file: name,
      level: "warn",
      message: `rest rotation differs from anims.glb by more than 2° on ${off.length} bones: ${off.join(", ")}`,
    },
  ];
}

export function validateManifest(manifest: unknown, files: Record<string, Uint8Array>): Issue[] {
  const file = "manifest.json";
  const issues: Issue[] = [];
  const err = (message: string) => issues.push({ file, level: "error", message });

  if (typeof manifest !== "object" || manifest === null) {
    err("manifest is not an object");
    return issues;
  }
  const m = manifest as Record<string, unknown>;
  if (m["version"] !== 1) err(`manifest version must be 1, got ${JSON.stringify(m["version"])}`);
  const listed = m["files"];
  if (typeof listed !== "object" || listed === null || Array.isArray(listed)) {
    err("manifest.files must be an object");
    return issues;
  }
  const clips = m["clips"];
  if (!Array.isArray(clips) || !clips.every((c) => typeof c === "string")) {
    err("manifest.clips must be a string array");
  } else {
    for (const c of CLIP_NAMES) if (!clips.includes(c)) err(`manifest.clips is missing "${c}"`);
  }

  for (const [name, raw] of Object.entries(listed as Record<string, unknown>)) {
    const e = raw as Record<string, unknown> | null;
    if (
      typeof e !== "object" ||
      e === null ||
      typeof e["bytes"] !== "number" ||
      typeof e["sha256"] !== "string" ||
      typeof e["tris"] !== "number" ||
      !Array.isArray(e["textures"])
    ) {
      err(`manifest entry "${name}" is malformed (need bytes, sha256, tris, textures)`);
      continue;
    }
    const data = files[name];
    if (!data) {
      err(`manifest lists "${name}" but the file does not exist`);
      continue;
    }
    if (data.byteLength !== e["bytes"]) {
      err(`"${name}" is ${data.byteLength} bytes, manifest says ${e["bytes"]}`);
    }
    const sha = createHash("sha256").update(data).digest("hex");
    if (sha !== e["sha256"])
      err(`"${name}" sha256 mismatch (file ${sha}, manifest ${e["sha256"]})`);
  }
  for (const name of Object.keys(files)) {
    if (name.endsWith(".glb") && !(name in (listed as object))) {
      err(`"${name}" is not listed in the manifest`);
    }
  }
  return issues;
}

/** Imported NPC models (`npc-<id>.glb`, `import/index.ts`): one skinned `Npc` mesh + embedded clips. */
export const NPC_HEIGHT_RANGE = [1.5, 1.95] as const;
const NPC_MATERIAL_RE = /^M_Npc(_\d+)?$/;

export function validateNpcDocument(doc: Document, opts: CharacterOpts): Issue[] {
  const file = opts.name;
  const issues: Issue[] = [];
  const err = (message: string) => issues.push({ file, level: "error", message });
  const budget = opts.lod === 1 ? BUDGET.lod1 : BUDGET.lod0;
  const root = doc.getRoot();

  const used = new Set(root.listExtensionsUsed().map((e) => e.extensionName));
  for (const ext of REQUIRED_EXTENSIONS) {
    if (!used.has(ext)) err(`missing required extension ${ext}`);
  }

  const skins = root.listSkins();
  if (skins.length !== 1) err(`expected exactly 1 skin, found ${skins.length}`);
  const joints = skins[0]?.listJoints() ?? [];
  const jointNames = new Set(joints.map((j) => j.getName()));
  if (joints.length > BUDGET.maxJoints) {
    err(`${joints.length} joints exceeds the limit of ${BUDGET.maxJoints}`);
  }
  if (skins[0]) {
    for (const bone of REQUIRED_BONES) {
      if (!jointNames.has(bone)) err(`missing required bone "${bone}"`);
    }
  }

  const nodes = meshNodes(doc);
  if (nodes.length !== 1 || nodes[0]!.getName() !== "Npc") {
    err(
      `expected exactly one mesh node named "Npc", found [${nodes.map((n) => `"${n.getName()}"`).join(", ")}]`,
    );
  }
  const npc = nodes.find((n) => n.getName() === "Npc") ?? nodes[0];
  if (npc) {
    if (!npc.getSkin()) err(`mesh node "${npc.getName()}" is not skinned`);
    for (const prim of npc.getMesh()!.listPrimitives()) {
      if (!prim.getAttribute("JOINTS_0") || !prim.getAttribute("WEIGHTS_0")) {
        err("Npc has a primitive without JOINTS_0/WEIGHTS_0");
      }
      if (prim.getAttribute("JOINTS_1") || prim.getAttribute("WEIGHTS_1")) {
        err(`Npc uses more than ${BUDGET.maxInfluences} influences (JOINTS_1)`);
      }
      const w = prim.getAttribute("WEIGHTS_0");
      if (w) {
        const e = [0, 0, 0, 0];
        let bad = 0;
        for (let i = 0, c = w.getCount(); i < c; i++) {
          w.getElement(i, e);
          const sum = e[0]! + e[1]! + e[2]! + e[3]!;
          if (!(sum >= 0.99 && sum <= 1.01)) bad++;
        }
        if (bad > 0) err(`Npc: ${bad} vertices with WEIGHTS_0 sum outside 0.99..1.01`);
      }
    }
    const tris = nodeTris(npc);
    if (tris > budget.visibleTris) err(`Npc has ${tris} triangles, max ${budget.visibleTris}`);
  }

  const materials = root.listMaterials();
  if (materials.length > BUDGET.maxVisibleMaterials) {
    err(`${materials.length} materials, max ${BUDGET.maxVisibleMaterials}`);
  }
  for (const m of materials) {
    if (!NPC_MATERIAL_RE.test(m.getName())) {
      err(`invalid material name "${m.getName()}" (expected M_Npc or M_Npc_<n>)`);
    }
  }

  const textures = root.listTextures();
  if (textures.length > BUDGET.maxTextures) {
    err(`${textures.length} textures exceeds the limit of ${BUDGET.maxTextures}`);
  }
  if (textures.length > 0 && !used.has("EXT_texture_webp")) {
    err("textures present but EXT_texture_webp is not used");
  }
  for (const t of textures) {
    const label = t.getName() || t.getURI() || "(unnamed texture)";
    if (t.getMimeType() !== "image/webp") {
      err(`texture "${label}" is ${t.getMimeType() || "unknown type"}, must be image/webp`);
    }
    const size = t.getSize();
    if (!size) {
      err(`texture "${label}" size cannot be read`);
      continue;
    }
    const [w, h] = size;
    if (w > budget.maxTexture || h > budget.maxTexture) {
      err(`texture "${label}" is ${w}x${h}, max ${budget.maxTexture}`);
    }
    if (!isPow2(w) || !isPow2(h)) err(`texture "${label}" is ${w}x${h}, not power of two`);
  }

  if (opts.bytes > budget.bytes) err(`file is ${opts.bytes} bytes, max ${budget.bytes}`);

  // Embedded clips: every standard clip, bone targets only, rotations + pelvis translation.
  const anims = root.listAnimations();
  const clipNames = new Set(anims.map((a) => a.getName()));
  for (const clip of CLIP_NAMES) {
    if (!clipNames.has(clip)) err(`missing embedded clip "${clip}"`);
  }
  for (const anim of anims) {
    const clip = anim.getName();
    let duration = 0;
    for (const ch of anim.listChannels()) {
      const targetName = ch.getTargetNode()?.getName() ?? "(none)";
      const p = ch.getTargetPath();
      if (!jointNames.has(targetName)) {
        err(`clip "${clip}": channel targets "${targetName}", which is not a skeleton bone`);
      }
      if (p === "translation" && targetName !== "pelvis") {
        err(`clip "${clip}": translation channel on "${targetName}" (only pelvis allowed)`);
      } else if (p !== "rotation" && p !== "translation") {
        err(`clip "${clip}": ${p ?? "unknown"} channel on "${targetName}" is not allowed`);
      }
      const input = ch.getSampler()?.getInput();
      if (input) duration = Math.max(duration, accessorMaxScalar(input));
    }
    if (!(duration > 0)) err(`clip "${clip}" has zero duration`);
    else if (duration > MAX_CLIP_SECONDS) {
      err(`clip "${clip}" lasts ${duration.toFixed(2)} s, max ${MAX_CLIP_SECONDS}`);
    }
  }

  // Size and facing in the bind pose.
  if (npc?.getSkin()) {
    const b = skinnedBounds(npc);
    const height = b.max[1]! - b.min[1]!;
    const [lo, hi] = NPC_HEIGHT_RANGE;
    if (!Number.isFinite(height) || height < lo || height > hi) {
      err(`Npc height ${height.toFixed(3)} is outside [${lo}, ${hi}]`);
    }
    if (!Number.isFinite(b.min[1]!) || Math.abs(b.min[1]!) > 0.03) {
      err(`Npc min y ${b.min[1]!.toFixed(3)} is not within 0.03 of 0`);
    }
    const world = (name: string) => joints.find((j) => j.getName() === name)?.getWorldTranslation();
    const footL = world("foot_l");
    const ballL = world("ball_l");
    const thighL = world("thigh_l");
    const thighR = world("thigh_r");
    if (footL && ballL && ballL[2]! - footL[2]! <= 0) {
      err("Npc does not face +Z (ball_l is not in front of foot_l)");
    }
    if (thighL && thighR && thighL[0]! <= thighR[0]!) {
      err("Npc left side is not +X (thigh_l.x <= thigh_r.x)");
    }
  }
  return issues;
}

const NPC_FILE_RE = /^npc-[a-z0-9-]+(\.lod1)?\.glb$/;
const CHARACTER_FILE_RE = /^char-(nam|nu)(\.lod1)?\.glb$/;
const EXPECTED_FILES = [
  "char-nam.glb",
  "char-nu.glb",
  "char-nam.lod1.glb",
  "char-nu.lod1.glb",
  "anims.glb",
];

export async function validateModelDir(dir: string): Promise<Issue[]> {
  const issues: Issue[] = [];
  await MeshoptDecoder.ready;
  io.registerDependencies({ "meshopt.decoder": MeshoptDecoder });

  let names: string[];
  try {
    names = (await readdir(dir)).sort();
  } catch (e) {
    return [{ file: dir, level: "error", message: `cannot read directory: ${String(e)}` }];
  }
  const files: Record<string, Uint8Array> = {};
  for (const n of names) {
    if (n.endsWith(".glb")) files[n] = await readFile(path.join(dir, n));
  }
  if (Object.keys(files).length === 0) {
    return [{ file: dir, level: "error", message: "no .glb files found" }];
  }
  for (const n of EXPECTED_FILES) {
    if (!(n in files))
      issues.push({ file: n, level: "error", message: "expected file is missing" });
  }

  const charDocs = new Map<string, Document>();
  let animsDoc: Document | null = null;
  for (const [name, bytes] of Object.entries(files)) {
    const cm = CHARACTER_FILE_RE.exec(name);
    const nm = NPC_FILE_RE.exec(name);
    if (!cm && !nm && name !== "anims.glb") {
      issues.push({ file: name, level: "warn", message: "unrecognised .glb, not validated" });
      continue;
    }
    let doc: Document;
    try {
      doc = await io.readBinary(bytes);
    } catch (e) {
      issues.push({ file: name, level: "error", message: `cannot parse glTF: ${String(e)}` });
      continue;
    }
    if (cm) charDocs.set(name, doc);
    else if (!nm) animsDoc = doc;
    if (nm) {
      issues.push(
        ...validateNpcDocument(doc, { lod: nm[1] ? 1 : 0, bytes: bytes.byteLength, name }),
      );
    } else if (cm) {
      issues.push(
        ...validateCharacterDocument(doc, { lod: cm[2] ? 1 : 0, bytes: bytes.byteLength, name }),
      );
    } else {
      issues.push(...validateAnimsDocument(doc, { bytes: bytes.byteLength, name }));
    }
  }

  if (animsDoc) {
    for (const [name, doc] of charDocs) issues.push(...compareRestPoses(doc, animsDoc, name));
  }

  let manifest: unknown;
  try {
    manifest = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8"));
  } catch (e) {
    issues.push({
      file: "manifest.json",
      level: "error",
      message: `cannot read manifest: ${String(e)}`,
    });
    return issues;
  }
  issues.push(...validateManifest(manifest, files));
  return issues;
}

// ───────────────────────────── environment (kit + props) ─────────────────────────────

export type EnvKind = "kit" | "props";

export interface EnvOpts {
  lod: 0 | 1;
  bytes: number;
  name: string;
  kind: EnvKind;
}

/** Budgets of the environment files (spec 2026-11-27-lobby-environment-standard §5). */
export const ENV_BUDGET = {
  kit: {
    lod0: { tris: 120_000, bytes: 3 * 1024 * 1024 },
    lod1: { tris: 45_000, bytes: 1_258_291 },
  },
  props: {
    lod0: { tris: 80_000, bytes: 3 * 1024 * 1024 },
    lod1: { tris: 35_000, bytes: 1_258_291 },
  },
  maxTextures: 16,
  maxTexture: { lod0: 1024, lod1: 512 },
} as const;

/** Materials of the kit library (also used by the runtime for procedural floors/daises). */
export const KIT_REQUIRED_MATERIALS = [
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

const ENV_ROOT_RE = /^(Kit|Prop)_[A-Za-z0-9_]+$/;
const KIT_MATERIAL_RE = /^M_[A-Za-z0-9]+$/;
const PROP_MATERIAL_RE = /^MP_[A-Za-z0-9]+$/;
const ENV_REQUIRED_EXTENSIONS = ["EXT_meshopt_compression"] as const;

function hasMesh(node: Node): boolean {
  return node.getMesh() !== null || node.listChildren().some(hasMesh);
}

function subtreeTris(node: Node): number {
  let n = node.getMesh() ? nodeTris(node) : 0;
  for (const c of node.listChildren()) n += subtreeTris(c);
  return n;
}

export function validateEnvDocument(doc: Document, opts: EnvOpts): Issue[] {
  const file = opts.name;
  const issues: Issue[] = [];
  const err = (message: string) => issues.push({ file, level: "error", message });
  const root = doc.getRoot();
  const budget = ENV_BUDGET[opts.kind][opts.lod === 1 ? "lod1" : "lod0"];
  const maxTex = opts.lod === 1 ? ENV_BUDGET.maxTexture.lod1 : ENV_BUDGET.maxTexture.lod0;

  const used = new Set(root.listExtensionsUsed().map((e) => e.extensionName));
  for (const ext of ENV_REQUIRED_EXTENSIONS)
    if (!used.has(ext)) err(`missing required extension ${ext}`);

  // Root nodes.
  const roots = root.listScenes()[0]?.listChildren() ?? [];
  if (roots.length === 0) err("scene has no root nodes");
  const seen = new Set<string>();
  for (const n of roots) {
    const name = n.getName();
    if (!ENV_ROOT_RE.test(name)) {
      err(`invalid root node name "${name}" (need Kit_<Name> or Prop_<Name>)`);
    } else if (opts.kind === "kit" && !name.startsWith("Kit_")) {
      err(`root node "${name}" in a kit file must start with Kit_`);
    } else if (opts.kind === "props" && !name.startsWith("Prop_")) {
      err(`root node "${name}" in a props file must start with Prop_`);
    }
    if (seen.has(name)) err(`root node name "${name}" is used more than once`);
    seen.add(name);
    if (!hasMesh(n)) err(`root node "${name}" has no mesh`);
  }
  if (opts.kind === "kit" && !seen.has("Kit__MaterialLibrary")) {
    err('missing node "Kit__MaterialLibrary" (keeps every library material in the file)');
  }

  // Materials.
  const matRe = opts.kind === "kit" ? KIT_MATERIAL_RE : PROP_MATERIAL_RE;
  const matNames = new Set<string>();
  for (const m of root.listMaterials()) {
    matNames.add(m.getName());
    if (!matRe.test(m.getName())) {
      err(
        `invalid material name "${m.getName()}" (need ${opts.kind === "kit" ? "M_<Name>" : "MP_<Name>"})`,
      );
    }
  }
  if (opts.kind === "kit") {
    for (const req of KIT_REQUIRED_MATERIALS)
      if (!matNames.has(req)) err(`missing kit material "${req}"`);
  }

  // Textures.
  const textures = root.listTextures();
  if (textures.length > ENV_BUDGET.maxTextures) {
    err(`${textures.length} textures exceeds the limit of ${ENV_BUDGET.maxTextures}`);
  }
  if (textures.length > 0 && !used.has("EXT_texture_webp")) {
    err("textures present but EXT_texture_webp is not used");
  }
  for (const t of textures) {
    const label = t.getName() || t.getURI() || "(unnamed texture)";
    if (t.getMimeType() !== "image/webp") {
      err(`texture "${label}" is ${t.getMimeType() || "unknown type"}, must be image/webp`);
    }
    let size: [number, number] | null = null;
    try {
      size = t.getSize();
    } catch {
      // unreadable image data: reported below
    }
    if (!size) {
      err(`texture "${label}" size cannot be read`);
      continue;
    }
    const [w, h] = size;
    if (w > maxTex || h > maxTex) err(`texture "${label}" is ${w}x${h}, max ${maxTex}`);
    if (!isPow2(w) || !isPow2(h)) err(`texture "${label}" is ${w}x${h}, not power of two`);
  }

  // Geometry.
  for (const prim of root.listMeshes().flatMap((m) => m.listPrimitives())) {
    if (!prim.getAttribute("NORMAL") || !prim.getAttribute("TEXCOORD_0")) {
      err("a primitive lacks NORMAL or TEXCOORD_0");
      break;
    }
  }
  const tris = roots.reduce((s, n) => s + subtreeTris(n), 0);
  if (tris > budget.tris) err(`file has ${tris} triangles, max ${budget.tris}`);
  if (opts.bytes > budget.bytes) err(`file is ${opts.bytes} bytes, max ${budget.bytes}`);

  // Scale sanity: pieces are in metres with the base on the ground.
  for (const n of roots) {
    if (n.getName() === "Kit__MaterialLibrary" || !hasMesh(n)) continue;
    const b = getBounds(n);
    const size = b.max.map((v, i) => v - b.min[i]!);
    if (!size.every(Number.isFinite) || Math.max(...size) > 12 || Math.max(...size) < 0.04) {
      err(`"${n.getName()}" has implausible size ${size.map((v) => v.toFixed(2)).join("×")} m`);
    }
    if (Math.abs(b.min[1]!) > 0.07) {
      err(`"${n.getName()}" base is at y=${b.min[1]!.toFixed(3)}, expected 0`);
    }
  }
  return issues;
}

export function validateEnvManifest(manifest: unknown, files: Record<string, Uint8Array>): Issue[] {
  const file = "manifest.json";
  const issues: Issue[] = [];
  const err = (message: string) => issues.push({ file, level: "error", message });
  if (typeof manifest !== "object" || manifest === null) {
    err("manifest is not an object");
    return issues;
  }
  const m = manifest as Record<string, unknown>;
  if (m["version"] !== 1) err(`manifest version must be 1, got ${JSON.stringify(m["version"])}`);
  const listed = m["files"];
  if (typeof listed !== "object" || listed === null || Array.isArray(listed)) {
    err("manifest.files must be an object");
    return issues;
  }
  for (const [name, raw] of Object.entries(listed as Record<string, unknown>)) {
    const e = raw as Record<string, unknown> | null;
    if (
      typeof e !== "object" ||
      e === null ||
      typeof e["bytes"] !== "number" ||
      typeof e["sha256"] !== "string" ||
      typeof e["tris"] !== "number" ||
      !Array.isArray(e["textures"]) ||
      !Array.isArray(e["nodes"]) ||
      !e["nodes"].every((n) => typeof n === "string")
    ) {
      err(`manifest entry "${name}" is malformed (need bytes, sha256, tris, textures, nodes)`);
      continue;
    }
    const data = files[name];
    if (!data) {
      err(`manifest lists "${name}" but the file does not exist`);
      continue;
    }
    if (data.byteLength !== e["bytes"])
      err(`"${name}" is ${data.byteLength} bytes, manifest says ${e["bytes"]}`);
    const sha = createHash("sha256").update(data).digest("hex");
    if (sha !== e["sha256"])
      err(`"${name}" sha256 mismatch (file ${sha}, manifest ${e["sha256"]})`);
  }
  for (const name of Object.keys(files)) {
    if (name.endsWith(".glb") && !(name in (listed as object)))
      err(`"${name}" is not listed in the manifest`);
  }
  const assets = m["assets"] as Record<string, { bytes?: unknown; sha256?: unknown }> | undefined;
  const hdr = files["hall.hdr"];
  if (hdr) {
    const a = assets?.["hall.hdr"];
    if (!a) err('manifest.assets is missing "hall.hdr"');
    else if (
      a.bytes !== hdr.byteLength ||
      a.sha256 !== createHash("sha256").update(hdr).digest("hex")
    ) {
      err('"hall.hdr" does not match manifest.assets');
    }
  }
  return issues;
}

const ENV_FILE_RE = /^(kit|props)(\.lod1)?\.glb$/;
const ENV_EXPECTED_FILES = ["kit.glb", "kit.lod1.glb", "props.glb", "props.lod1.glb", "hall.hdr"];

/** Validates `public/models/env/`: kit and props files (both LODs), the HDRI and the manifest. */
export async function validateEnvDir(dir: string): Promise<Issue[]> {
  const issues: Issue[] = [];
  await MeshoptDecoder.ready;
  io.registerDependencies({ "meshopt.decoder": MeshoptDecoder });

  let names: string[];
  try {
    names = (await readdir(dir)).sort();
  } catch (e) {
    return [{ file: dir, level: "error", message: `cannot read directory: ${String(e)}` }];
  }
  const files: Record<string, Uint8Array> = {};
  for (const n of names) {
    if (n.endsWith(".glb") || n.endsWith(".hdr")) files[n] = await readFile(path.join(dir, n));
  }
  for (const n of ENV_EXPECTED_FILES) {
    if (!(n in files))
      issues.push({ file: n, level: "error", message: "expected file is missing" });
  }
  for (const [name, bytes] of Object.entries(files)) {
    if (name.endsWith(".hdr")) continue;
    const em = ENV_FILE_RE.exec(name);
    if (!em) {
      issues.push({ file: name, level: "warn", message: "unrecognised .glb, not validated" });
      continue;
    }
    let doc: Document;
    try {
      doc = await io.readBinary(bytes);
    } catch (e) {
      issues.push({ file: name, level: "error", message: `cannot parse glTF: ${String(e)}` });
      continue;
    }
    issues.push(
      ...validateEnvDocument(doc, {
        lod: em[2] ? 1 : 0,
        bytes: bytes.byteLength,
        name,
        kind: em[1] as EnvKind,
      }),
    );
  }
  let manifest: unknown;
  try {
    manifest = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8"));
  } catch (e) {
    issues.push({
      file: "manifest.json",
      level: "error",
      message: `cannot read manifest: ${String(e)}`,
    });
    return issues;
  }
  issues.push(...validateEnvManifest(manifest, files));
  return issues;
}
