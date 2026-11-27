/**
 * Pure appearance data (no React, no network): body types, outfits, palettes, parsing. Shared by
 * the app (`avatar.ts` re-exports it) and the Node model pipeline (`frontend/tools/models`).
 */

export type BodyType = "nam" | "nu";
export type OutfitId = "thuong-phuc" | "the-thao" | "le-phuc" | "hoang-gia";

export interface AvatarLook {
  body: BodyType;
  outfit: OutfitId;
  /** CSS hex colours "#rrggbb". */
  colors: { top: string; bottom: string; hair: string; skin: string };
}

export interface Outfit {
  id: OutfitId;
  label: string;
  /** Colours applied when the player picks this outfit. */
  colors: { top: string; bottom: string };
}

export const BODIES: readonly { id: BodyType; label: string }[] = [
  { id: "nam", label: "Nam" },
  { id: "nu", label: "Nữ" },
];

/**
 * Garment shapes per outfit (built in `hall/character.ts`):
 * - thuong-phuc: shirt + trousers (nữ: shirt + knee skirt);
 * - the-thao: short-sleeve top with a stripe + shorts;
 * - le-phuc: long coat to the knees over trousers;
 * - hoang-gia: tunic + trousers + cape and a small crown.
 */
export const OUTFITS: readonly Outfit[] = [
  { id: "thuong-phuc", label: "Thường phục", colors: { top: "#3d7a6c", bottom: "#2b3440" } },
  { id: "the-thao", label: "Thể thao", colors: { top: "#d8553f", bottom: "#f1ede4" } },
  { id: "le-phuc", label: "Lễ phục", colors: { top: "#1f2a3a", bottom: "#1a1d24" } },
  { id: "hoang-gia", label: "Hoàng gia", colors: { top: "#6a2c3e", bottom: "#d9c8a3" } },
];

export const TOP_COLORS = [
  "#3d7a6c",
  "#d8553f",
  "#1f2a3a",
  "#6a2c3e",
  "#e0b44c",
  "#4a64b8",
  "#f1ede4",
];
export const BOTTOM_COLORS = ["#2b3440", "#f1ede4", "#1a1d24", "#d9c8a3", "#5b4636", "#36553f"];
export const HAIR_COLORS = ["#1c1714", "#4a2f1d", "#8a5a2b", "#d6b26e", "#b8b2a8", "#7a2f2a"];
export const SKIN_COLORS = ["#f2d3b3", "#e3b48d", "#c68b5e", "#8d5a3b"];

/** Vietnamese names of the palette colours, for accessible swatch labels. */
export const COLOR_NAMES: Readonly<Record<string, string>> = {
  "#3d7a6c": "Xanh ngọc",
  "#d8553f": "Đỏ cam",
  "#1f2a3a": "Xanh than",
  "#6a2c3e": "Đỏ rượu",
  "#e0b44c": "Vàng",
  "#4a64b8": "Xanh dương",
  "#f1ede4": "Trắng ngà",
  "#2b3440": "Xám than",
  "#1a1d24": "Đen",
  "#d9c8a3": "Be",
  "#5b4636": "Nâu",
  "#36553f": "Xanh rêu",
  "#1c1714": "Đen",
  "#4a2f1d": "Nâu sẫm",
  "#8a5a2b": "Nâu sáng",
  "#d6b26e": "Vàng hoe",
  "#b8b2a8": "Bạc",
  "#7a2f2a": "Đỏ nâu",
  "#f2d3b3": "Sáng",
  "#e3b48d": "Trung bình",
  "#c68b5e": "Ngăm",
  "#8d5a3b": "Sẫm",
};

export const DEFAULT_LOOK: AvatarLook = {
  body: "nam",
  outfit: "thuong-phuc",
  colors: { top: "#3d7a6c", bottom: "#2b3440", hair: "#1c1714", skin: "#e3b48d" },
};

const HEX = /^#[0-9a-f]{6}$/i;

/** Parses a stored look; anything malformed falls back field by field to the default. */
export function parseLook(raw: unknown): AvatarLook {
  if (!raw || typeof raw !== "object") return DEFAULT_LOOK;
  const r = raw as Record<string, unknown>;
  const c = (r.colors && typeof r.colors === "object" ? r.colors : {}) as Record<string, unknown>;
  const color = (k: keyof AvatarLook["colors"]) => {
    const v = c[k];
    return typeof v === "string" && HEX.test(v) ? v.toLowerCase() : DEFAULT_LOOK.colors[k];
  };
  return {
    body: BODIES.some((b) => b.id === r.body) ? (r.body as BodyType) : DEFAULT_LOOK.body,
    outfit: OUTFITS.some((o) => o.id === r.outfit) ? (r.outfit as OutfitId) : DEFAULT_LOOK.outfit,
    colors: {
      top: color("top"),
      bottom: color("bottom"),
      hair: color("hair"),
      skin: color("skin"),
    },
  };
}

/** The look with `outfit` chosen and its colours applied (hair and skin kept). */
export function withOutfit(look: AvatarLook, outfit: OutfitId): AvatarLook {
  const preset = OUTFITS.find((o) => o.id === outfit);
  if (!preset) return look;
  return { ...look, outfit, colors: { ...look.colors, ...preset.colors } };
}
