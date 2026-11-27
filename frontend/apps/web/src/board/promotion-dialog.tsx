import { useCatalogManifest, pieceImageUrl } from "@/catalog/assets";
import type { PieceCode } from "@/catalog/types";
import { Dialog } from "@/components/ui/dialog";
import { pieceLabel } from "./piece-names";
import type { Color, PromotionPiece } from "./types";

const OPTIONS: PromotionPiece[] = ["q", "r", "b", "n"];

interface Props {
  color: Color;
  set2d: string;
  onChoose(p: PromotionPiece): void;
  onCancel(): void;
}

export function PromotionDialog({ color, set2d, onChoose, onCancel }: Props) {
  const { data: manifest } = useCatalogManifest();
  return (
    <Dialog open title="Phong cấp" onClose={onCancel}>
      <div className="grid grid-cols-4 gap-2">
        {OPTIONS.map((p) => {
          const code = ((color === "white" ? "w" : "b") + p) as PieceCode;
          const url = manifest ? pieceImageUrl(manifest, set2d, code) : undefined;
          const label = pieceLabel(code);
          return (
            <button
              key={p}
              type="button"
              aria-label={label}
              onClick={() => onChoose(p)}
              className="flex aspect-square flex-col items-center justify-center gap-1 rounded-md border bg-background p-1 text-xs hover:border-primary focus-visible:outline-2 focus-visible:outline-primary"
            >
              {url ? <img src={url} alt="" className="h-3/4 w-3/4 object-contain" /> : null}
              <span>{label.split(" ")[0]}</span>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        onClick={onCancel}
        className="mt-3 w-full rounded-md border px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        Hủy
      </button>
    </Dialog>
  );
}
