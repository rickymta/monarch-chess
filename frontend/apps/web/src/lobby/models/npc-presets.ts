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
      colors: { top: "#27574f", bottom: "#303740", hair: "#271d19", skin: "#ddb494" },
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
      colors: { top: "#e0ded2", bottom: "#292a30", hair: "#423531", skin: "#b77c59" },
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
      colors: { top: "#354a67", bottom: "#262935", hair: "#352620", skin: "#d3a184" },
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
      colors: { top: "#874a45", bottom: "#413836", hair: "#56362a", skin: "#c99471" },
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
      colors: { top: "#74695b", bottom: "#45392f", hair: "#a8a197", skin: "#ad775b" },
    },
    hair: ["Buzzed", "Beard"],
    props: ["tape", "glasses", "pincushion"],
    pose: {},
  },
};

export const NPC_ROLES = Object.keys(NPC_PRESETS) as NpcRole[];
