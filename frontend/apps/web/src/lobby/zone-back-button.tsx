import { ArrowLeft } from "lucide-react";

/** "Quay lại" over a zone's scene (top left): leaves the zone for the hall, like Esc does. */
export function ZoneBackButton({ onClick }: { onClick(): void }) {
  return (
    <button type="button" className="zone-back" aria-label="Quay lại sảnh" onClick={onClick}>
      <ArrowLeft size={18} aria-hidden="true" />
      <span aria-hidden="true">Quay lại</span>
    </button>
  );
}
