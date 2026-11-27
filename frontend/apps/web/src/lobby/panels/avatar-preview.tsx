import { BODIES, OUTFITS, type AvatarLook } from "../avatar";

/** Front-view figure of the lobby character, drawn from the look. */
export function AvatarPreview({ look }: { look: AvatarLook }) {
  const { top, bottom, hair, skin } = look.colors;
  const female = look.body === "nu";
  const { outfit } = look;
  const summary = `${BODIES.find((b) => b.id === look.body)?.label ?? ""}, ${OUTFITS.find((o) => o.id === outfit)?.label ?? ""}`;
  const coat = outfit === "le-phuc";
  const skirt = female && outfit === "thuong-phuc";
  const shorts = outfit === "the-thao";
  return (
    <svg
      role="img"
      aria-label={`Nhân vật: ${summary}`}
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
