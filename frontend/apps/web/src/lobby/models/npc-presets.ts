import type { AvatarLook } from "../avatar";
import type { NpcRole } from "../zones";
import type { CharacterPose } from "./character-model";
import type { HairStyle } from "./model-spec";

/** Props an NPC can wear or hold; built by `npc-props.ts`. */
export type PropId =
  | "headset"
  | "tablet"
  | "whistle"
  | "cap"
  | "microphone"
  | "giftbox"
  | "tape"
  | "glasses"
  | "pincushion";

export interface NpcPreset {
  look: AvatarLook;
  hair: HairStyle[];
  props: PropId[];
  /** Pose defaults, e.g. `hold: 1` when something is held in the left hand. */
  pose: Pick<CharacterPose, "hold">;
}

export const NPC_PRESETS: Record<NpcRole, NpcPreset> = {
  // Tiếp tân Mai
  "le-tan": {
    look: {
      body: "nu",
      outfit: "thuong-phuc",
      colors: { top: "#2f8f7c", bottom: "#2b3440", hair: "#1c1714", skin: "#f2d3b3" },
    },
    hair: ["Buns"],
    props: ["headset", "tablet"],
    pose: { hold: 1 },
  },
  // Trọng tài Hùng
  "trong-tai": {
    look: {
      body: "nam",
      outfit: "thuong-phuc",
      colors: { top: "#f1ede4", bottom: "#1a1d24", hair: "#1c1714", skin: "#c68b5e" },
    },
    hair: ["Buzzed"],
    props: ["whistle", "cap"],
    pose: {},
  },
  // Bình luận viên Nam
  "binh-luan": {
    look: {
      body: "nam",
      outfit: "le-phuc",
      colors: { top: "#4a64b8", bottom: "#1a1d24", hair: "#4a2f1d", skin: "#e3b48d" },
    },
    hair: ["SimpleParted"],
    props: ["microphone"],
    pose: { hold: 1 },
  },
  // Cô Lan
  "ban-hang": {
    look: {
      body: "nu",
      outfit: "thuong-phuc",
      colors: { top: "#d8553f", bottom: "#2b3440", hair: "#8a5a2b", skin: "#f2d3b3" },
    },
    hair: ["Long"],
    props: ["giftbox"],
    pose: { hold: 1 },
  },
  // Thợ may Tâm
  "tho-may": {
    look: {
      body: "nam",
      outfit: "thuong-phuc",
      colors: { top: "#6a5a9a", bottom: "#5b4636", hair: "#b8b2a8", skin: "#c68b5e" },
    },
    hair: ["Buzzed", "Beard"],
    props: ["tape", "glasses", "pincushion"],
    pose: {},
  },
};

export const NPC_ROLES = Object.keys(NPC_PRESETS) as NpcRole[];
