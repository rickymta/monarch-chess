import type { CatalogItem } from "@monarch/api";
import { CatalogKind } from "@monarch/api";
import { Crown } from "lucide-react";
import { pieceImageUrl, useCatalogManifest, useLoadedBoardTheme } from "@/catalog/assets";

const BOX = "grid aspect-square w-full place-items-center overflow-hidden rounded-md bg-background";

function Pieces2D({ setId, name }: { setId: string; name: string }) {
  const { data: manifest } = useCatalogManifest();
  const white = manifest ? pieceImageUrl(manifest, setId, "wk") : undefined;
  const black = manifest ? pieceImageUrl(manifest, setId, "bq") : undefined;
  return (
    <div className={`${BOX} grid-cols-2`}>
      {white ? (
        <img src={white} alt={`${name}: vua trắng`} className="size-full object-contain" />
      ) : null}
      {black ? (
        <img src={black} alt={`${name}: hậu đen`} className="size-full object-contain" />
      ) : null}
    </div>
  );
}

function BoardSwatch({ boardId }: { boardId: string }) {
  // A swatch must show the item's own colours, so there is no fallback theme here.
  const { theme, failed } = useLoadedBoardTheme(boardId);
  if (!theme) return <div className={failed ? BOX : `${BOX} animate-pulse`} />;
  const cells = [theme.light, theme.dark, theme.dark, theme.light];
  return (
    <div className={BOX}>
      <div
        data-testid="board-swatch"
        className="grid aspect-square w-3/4 grid-cols-2 border-4"
        style={{ borderColor: theme.frame }}
      >
        {cells.map((c, i) => (
          <div key={i} style={{ backgroundColor: c }} />
        ))}
      </div>
    </div>
  );
}

/** Static thumbnail of a catalog item. 3D sets get a generic icon: live 3D lives in the collection. */
export function ItemPreview({ item }: { item: CatalogItem }) {
  if (item.kind === CatalogKind.PIECES_2D) return <Pieces2D setId={item.id} name={item.name} />;
  if (item.kind === CatalogKind.BOARD) return <BoardSwatch boardId={item.id} />;
  return (
    <div className={BOX}>
      <Crown aria-hidden className="size-1/3 text-primary" />
    </div>
  );
}
