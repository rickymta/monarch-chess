import { useEffect, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { chip } from "@/game/preset-grid";
import { useMe } from "@/lib/auth";
import { cn } from "@/lib/utils";
import {
  BODIES,
  BOTTOM_COLORS,
  HAIR_COLORS,
  OUTFITS,
  SKIN_COLORS,
  TOP_COLORS,
  useAvatarLook,
  withOutfit,
  type AvatarLook,
} from "../avatar";
import { AvatarPreview } from "./avatar-preview";

type ColorKey = keyof AvatarLook["colors"];

const SWATCHES: { key: ColorKey; label: string; options: readonly string[] }[] = [
  { key: "top", label: "Màu áo", options: TOP_COLORS },
  { key: "bottom", label: "Màu quần/váy", options: BOTTOM_COLORS },
  { key: "hair", label: "Màu tóc", options: HAIR_COLORS },
  { key: "skin", label: "Màu da", options: SKIN_COLORS },
];

/** Edits the lobby character. Every change is saved at once. */
export function WardrobePanel() {
  const { me } = useMe();
  const [look, setLook] = useAvatarLook(me?.user?.id ?? "");
  const [saved, setSaved] = useState(false);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setSaved(true);
  }, [look]);
  return (
    <Card role="region" aria-label="Phòng thay đồ" className="space-y-4">
      <AvatarPreview look={look} />
      <div role="radiogroup" aria-label="Nhân vật" className="flex flex-wrap gap-2">
        {BODIES.map((b) => (
          <button
            key={b.id}
            type="button"
            role="radio"
            aria-checked={look.body === b.id}
            className={chip(look.body === b.id)}
            onClick={() => setLook({ ...look, body: b.id })}
          >
            {b.label}
          </button>
        ))}
      </div>
      <div role="radiogroup" aria-label="Trang phục" className="flex flex-wrap gap-2">
        {OUTFITS.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={look.outfit === o.id}
            className={chip(look.outfit === o.id)}
            onClick={() => setLook(withOutfit(look, o.id))}
          >
            {o.label}
          </button>
        ))}
      </div>
      {SWATCHES.map(({ key, label, options }) => (
        <div key={key}>
          <div className="mb-1 text-xs text-muted-foreground">{label}</div>
          <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
            {options.map((hex) => {
              const on = look.colors[key] === hex;
              return (
                <button
                  key={hex}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={hex}
                  style={{ backgroundColor: hex }}
                  className={cn(
                    "h-7 w-7 rounded-full border",
                    on && "ring-2 ring-primary ring-offset-2 ring-offset-card",
                  )}
                  onClick={() => setLook({ ...look, colors: { ...look.colors, [key]: hex } })}
                />
              );
            })}
          </div>
        </div>
      ))}
      <p aria-live="polite" className="min-h-5 text-sm text-muted-foreground">
        {saved ? "Đã lưu" : ""}
      </p>
    </Card>
  );
}
