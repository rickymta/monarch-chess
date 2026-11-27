import { useEffect, useRef, useState } from "react";
import { hasWebGL } from "@/board/use-board-mode";
import { BODIES, COLOR_NAMES, OUTFITS, type AvatarLook } from "../avatar";

/** Vietnamese description of a look, for the preview's accessible name. */
export function describeLook(look: AvatarLook): string {
  const body = BODIES.find((b) => b.id === look.body)?.label ?? "";
  const outfit = OUTFITS.find((o) => o.id === look.outfit)?.label ?? "";
  const c = look.colors;
  const n = (hex: string) => COLOR_NAMES[hex] ?? hex;
  return `Nhân vật: ${body}, ${outfit}, áo ${n(c.top)}, quần ${n(c.bottom)}, tóc ${n(c.hair)}, da ${n(c.skin)}`;
}

function saveDataOn(): boolean {
  return (
    (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true
  );
}

/**
 * 3D turntable of the lobby character when WebGL is available; the SVG figure stands in until
 * the model is ready and whenever 3D is unavailable (no WebGL, reduced data, load error, lost context).
 */
export function AvatarPreview({ look }: { look: AvatarLook }) {
  const [enabled] = useState(() => hasWebGL() && !saveDataOn());
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const handle = useRef<{ setLook(l: AvatarLook): void } | undefined>(undefined);
  const lookRef = useRef(look);
  lookRef.current = look;
  const use3d = enabled && !failed;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!use3d || !canvas) return;
    let cancelled = false;
    let dispose: (() => void) | undefined;
    import("./avatar-preview-3d")
      .then(({ mountAvatarPreview }) => {
        if (cancelled) return;
        const m = mountAvatarPreview(canvas, lookRef.current, {
          onReady: () => !cancelled && setReady(true),
          onFail: () => !cancelled && setFailed(true),
        });
        handle.current = m;
        dispose = m.dispose;
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      handle.current = undefined;
      dispose?.();
    };
  }, [use3d]);

  useEffect(() => {
    handle.current?.setLook(look);
  }, [look]);

  if (!use3d) return <AvatarPreviewSvg look={look} />;
  return (
    <div className="relative mx-auto h-64 w-full max-w-xs">
      {ready ? null : (
        <div aria-hidden="true" className="absolute inset-0 grid place-items-center">
          <AvatarPreviewSvg look={look} />
        </div>
      )}
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={describeLook(look)}
        className="absolute inset-0 h-full w-full touch-pan-y"
        style={{ opacity: ready ? 1 : 0 }}
      />
    </div>
  );
}

/** Front-view figure of the lobby character, drawn from the look. */
export function AvatarPreviewSvg({ look }: { look: AvatarLook }) {
  const { top, bottom, hair, skin } = look.colors;
  const female = look.body === "nu";
  const { outfit } = look;
  const coat = outfit === "le-phuc";
  const skirt = female && outfit === "thuong-phuc";
  const shorts = outfit === "the-thao";
  return (
    <svg
      role="img"
      aria-label={describeLook(look)}
      viewBox="0 0 120 200"
      className="mx-auto h-48 w-28"
    >
      {outfit === "hoang-gia" ? <path d="M38 62 L82 62 L92 160 L28 160 Z" fill="#8c2f45" /> : null}
      {female ? <rect x="40" y="26" width="40" height="52" rx="16" fill={hair} /> : null}
      <rect x="42" y="150" width="14" height="38" rx="4" fill={skin} />
      <rect x="64" y="150" width="14" height="38" rx="4" fill={skin} />
      <rect x="40" y="184" width="18" height="8" rx="3" fill="#222" />
      <rect x="62" y="184" width="18" height="8" rx="3" fill="#222" />
      <rect x="18" y="66" width="14" height="60" rx="6" fill={shorts ? skin : top} />
      <rect x="88" y="66" width="14" height="60" rx="6" fill={shorts ? skin : top} />
      {skirt ? (
        <path d="M40 112 L80 112 L88 152 L32 152 Z" fill={bottom} />
      ) : (
        <>
          <rect x="42" y="112" width="16" height={shorts ? 24 : 52} rx="4" fill={bottom} />
          <rect x="62" y="112" width="16" height={shorts ? 24 : 52} rx="4" fill={bottom} />
        </>
      )}
      <rect x="36" y="64" width="48" height={coat ? 88 : 54} rx="8" fill={top} />
      {outfit === "the-thao" ? <rect x="36" y="86" width="48" height="6" fill="#f1ede4" /> : null}
      <circle cx="60" cy="40" r="18" fill={skin} />
      <path
        d={
          female
            ? "M42 40 A18 18 0 0 1 78 40 L78 30 Q60 14 42 30 Z"
            : "M42 38 A18 18 0 0 1 78 38 Q60 26 42 38 Z"
        }
        fill={hair}
      />
      {outfit === "hoang-gia" ? (
        <path d="M46 22 L50 10 L56 18 L60 8 L64 18 L70 10 L74 22 Z" fill="#e0b44c" />
      ) : null}
      <circle cx="53" cy="42" r="2" fill="#222" />
      <circle cx="67" cy="42" r="2" fill="#222" />
    </svg>
  );
}
