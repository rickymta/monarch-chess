export type CosmeticStyle = { label: string; className: string };

/**
 * Chat frames by catalog item id. Adding a template is one line here plus one CSS block in
 * `cosmetics.css`. Empty or unknown ids fall back to `default`.
 */
const DEFAULT: CosmeticStyle = { label: "Mặc định", className: "chat-frame--default" };

export const CHAT_FRAMES: Record<string, CosmeticStyle> = {
  default: DEFAULT,
  "chat-frame-gilded": { label: "Viền vàng", className: "chat-frame--gilded" },
  "chat-frame-jade": { label: "Ngọc bích", className: "chat-frame--jade" },
};

export function resolveChatFrame(id?: string): CosmeticStyle {
  return (id && Object.hasOwn(CHAT_FRAMES, id) ? CHAT_FRAMES[id] : undefined) ?? DEFAULT;
}
