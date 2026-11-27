import type { CosmeticStyle } from "./chat-frames";

/** Nameplates by catalog item id; same rules as `CHAT_FRAMES`. */
const DEFAULT: CosmeticStyle = { label: "Mặc định", className: "nameplate--default" };

export const NAMEPLATES: Record<string, CosmeticStyle> = {
  default: DEFAULT,
  "nameplate-royal": { label: "Hoàng gia", className: "nameplate--royal" },
  "nameplate-ember": { label: "Than hồng", className: "nameplate--ember" },
};

export function resolveNameplate(id?: string): CosmeticStyle {
  return (id && Object.hasOwn(NAMEPLATES, id) ? NAMEPLATES[id] : undefined) ?? DEFAULT;
}
