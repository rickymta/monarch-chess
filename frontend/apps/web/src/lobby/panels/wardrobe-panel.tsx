import { useEffect, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { chip } from "@/game/preset-grid";
import { useMe } from "@/lib/auth";
import { cn } from "@/lib/utils";
import {
  BODIES,
  BOTTOM_COLORS,
  COLOR_NAMES,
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
  const [look, setLook, sync] = useAvatarLook(me?.user?.id ?? "");
  const [saved, setSaved] = useState<{ n: number; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  /** Applies a change and announces it; the counter makes repeated saves re-announce. */
  const change = (next: AvatarLook, what: string) => {
    setLook(next);
    setSaved((s) => ({ n: (s?.n ?? 0) + 1, text: `Đã lưu: ${what}` }));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaved(null), 2000);
  };
  return (
    <Card className="space-y-4">
      <AvatarPreview look={look} />
      <div role="radiogroup" aria-label="Nhân vật" className="flex flex-wrap gap-2">
        {BODIES.map((b) => (
          <button
            key={b.id}
            type="button"
            role="radio"
            aria-checked={look.body === b.id}
            className={chip(look.body === b.id)}
            onClick={() => change({ ...look, body: b.id }, b.label)}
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
            onClick={() => change(withOutfit(look, o.id), o.label)}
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
                  aria-label={COLOR_NAMES[hex] ?? hex}
                  style={{ backgroundColor: hex }}
                  className={cn(
                    "h-7 w-7 rounded-full border",
                    on && "ring-2 ring-primary ring-offset-2 ring-offset-card",
                  )}
                  onClick={() =>
                    change(
                      { ...look, colors: { ...look.colors, [key]: hex } },
                      `${label.toLowerCase()} ${COLOR_NAMES[hex] ?? hex}`,
                    )
                  }
                />
              );
            })}
          </div>
        </div>
      ))}
      <p aria-live="polite" className="min-h-5 text-sm text-muted-foreground">
        {sync.isError ? (
          "Chưa lưu được lên máy chủ"
        ) : saved ? (
          <span key={saved.n}>{saved.text}</span>
        ) : (
          ""
        )}
      </p>
    </Card>
  );
}
