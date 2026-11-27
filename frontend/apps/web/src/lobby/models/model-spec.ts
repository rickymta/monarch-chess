/**
 * Contract between the model pipeline (`frontend/tools/models`) and the lobby runtime.
 * Spec: docs/superpowers/specs/2026-11-27-character-model-standard.md. Kept free of three.js so
 * the Node validator can import it.
 */
import type { BodyType, OutfitId } from "../avatar-data";

export const MODEL_BASE = "/models/characters/";

export type Lod = 0 | 1;

export function characterUrl(body: BodyType, lod: Lod): string {
  return `${MODEL_BASE}char-${body}${lod === 1 ? ".lod1" : ""}.glb`;
}

/** Imported NPC model files (`npc-<id>.glb`), one skinned mesh `Npc` with material `M_Npc`. */
export function npcUrl(id: string, lod: Lod): string {
  return `${MODEL_BASE}${id}${lod === 1 ? ".lod1" : ""}.glb`;
}

export const ANIMS_URL = `${MODEL_BASE}anims.glb`;

/** Body bones every character file must have (UE5-mannequin naming, as Quaternius Universal). */
export const REQUIRED_BONES = [
  "root",
  "pelvis",
  "spine_01",
  "spine_02",
  "spine_03",
  "neck_01",
  "Head",
  "clavicle_l",
  "upperarm_l",
  "lowerarm_l",
  "hand_l",
  "clavicle_r",
  "upperarm_r",
  "lowerarm_r",
  "hand_r",
  "thigh_l",
  "calf_l",
  "foot_l",
  "ball_l",
  "thigh_r",
  "calf_r",
  "foot_r",
  "ball_r",
] as const;

export type ClipName =
  "idle" | "walk" | "run" | "talk" | "wave" | "cheer" | "dance" | "interact" | "sit_talk" | "hold";

export const CLIP_NAMES: readonly ClipName[] = [
  "idle",
  "walk",
  "run",
  "talk",
  "wave",
  "cheer",
  "dance",
  "interact",
  "sit_talk",
  "hold",
];

/** Clips that play once (the rest loop). */
export const ONE_SHOT_CLIPS: readonly ClipName[] = ["wave", "interact"];

/** Ground speed (units/s) at which a locomotion clip plays at timeScale 1 (measured from root motion). */
export const CLIP_SPEED = { walk: 0.98, run: 5.4 } as const;

/**
 * Rest position of `pelvis` on the mannequin the clips were authored on (parent space of
 * `pelvis`, i.e. `root`'s Z-up frame). The runtime scales `pelvis.position` tracks by
 * `rigRestPelvis.z / ANIM_REST_PELVIS[2]` so feet stay on the ground for taller or shorter legs.
 */
export const ANIM_REST_PELVIS: readonly [number, number, number] = [0, 0.0501, 0.9167];

/** Material slot names; the slot decides which look colour tints it. */
export type MaterialSlot =
  | "M_Skin"
  | "M_Eyes"
  | "M_Hair"
  | "M_Top"
  | "M_Bottom"
  | "M_Cape"
  | "M_Trim"
  | "M_Gold"
  | "M_Shoe"
  | "M_Sole";

export const MATERIAL_SLOTS: readonly MaterialSlot[] = [
  "M_Skin",
  "M_Eyes",
  "M_Hair",
  "M_Top",
  "M_Bottom",
  "M_Cape",
  "M_Trim",
  "M_Gold",
  "M_Shoe",
  "M_Sole",
];

/** Textures are normalised by the pipeline so `color = chosen × gain` reproduces the source look. */
export const SKIN_GAIN = 1.25;
export const HAIR_GAIN = 1.25;
/** The cape is the top colour darkened by this factor. */
export const CAPE_SHADE = 0.75;

export const HAIR_STYLES = ["SimpleParted", "Long", "Buzzed", "Buns", "Beard"] as const;
export type HairStyle = (typeof HAIR_STYLES)[number];

/** Hair styles included in each body's file; the first is the player default. */
export const BODY_HAIR: Record<BodyType, readonly HairStyle[]> = {
  nam: ["SimpleParted", "Buzzed", "Beard"],
  nu: ["Long", "Buns"],
};

export const DEFAULT_HAIR: Record<BodyType, HairStyle> = { nam: "SimpleParted", nu: "Long" };

/** Mesh node names inside a character file. */
export const MESH = {
  body: "Body",
  eyes: "Eyes",
  brows: "Brows",
  hair: (style: HairStyle) => `Hair_${style}`,
  outfitPrefix: (outfit: OutfitId) => `Outfit_${outfit}_`,
} as const;

/**
 * Body regions (vertex attribute `_REGION` on `Body`). An outfit node's `extras.hideRegions`
 * lists the regions it covers; the runtime drops body triangles whose vertices are all hidden.
 */
export const REGION = {
  headNeck: 0,
  neckLow: 1,
  chest: 2,
  belly: 3,
  hips: 4,
  upperArmTop: 5,
  upperArmLow: 6,
  forearm: 7,
  hand: 8,
  thighTop: 9,
  thighLow: 10,
  calf: 11,
  foot: 12,
} as const;
export const REGION_COUNT = 13;

/** Budgets (spec §4). The validator fails when a file exceeds them. */
export const BUDGET = {
  lod0: { visibleTris: 28_000, fileTris: 70_000, maxTexture: 1024, bytes: 2_400_000 },
  lod1: { visibleTris: 12_500, fileTris: 34_000, maxTexture: 512, bytes: 1_000_000 },
  anims: { bytes: 700_000 },
  maxTextures: 10,
  maxVisibleMaterials: 9,
  maxJoints: 65,
  maxInfluences: 4,
} as const;

export const REQUIRED_EXTENSIONS = ["EXT_meshopt_compression", "KHR_mesh_quantization"] as const;
