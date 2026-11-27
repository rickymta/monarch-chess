import { ChatFrame } from "@/cosmetics/chat-frame";
import { Nameplate } from "@/cosmetics/nameplate";
import type { CatalogItem } from "@monarch/api";
import { CatalogKind } from "@monarch/api";
import { Crown } from "lucide-react";
import { useState } from "react";
import { pieceImageUrl, useCatalogManifest, useLoadedBoardTheme } from "@/catalog/assets";
import { useInView } from "@/shop/thumbs/use-in-view";
import { useThumbnail } from "@/shop/thumbs/use-thumbnail";

const BOX = "grid aspect-square w-full place-items-center overflow-hidden rounded-md bg-background";
/** Night-teal backdrop of the 3D lobby, behind rendered thumbnails. */
const STAGE_BG = "radial-gradient(ellipse at 50% 35%, #16302f 0%, #0a1213 75%)";

function Pieces2D({ setId, name }: { setId: string; name: string }) {
  const { data: manifest } = useCatalogManifest();
  const white = manifest ? pieceImageUrl(manifest, setId, "wk") : undefined;
  const black = manifest ? pieceImageUrl(manifest, setId, "bq") : undefined;
  return (
    <span className={`${BOX} grid-cols-2`} style={{ background: STAGE_BG }}>
      {white ? (
        <img src={white} alt={`${name}: vua trắng`} className="size-full object-contain" />
      ) : null}
      {black ? (
        <img src={black} alt={`${name}: hậu đen`} className="size-full object-contain" />
      ) : null}
    </span>
  );
}

function BoardSwatch({ boardId }: { boardId: string }) {
  // A swatch must show the item's own colours, so there is no fallback theme here.
  const { theme, failed } = useLoadedBoardTheme(boardId);
  if (!theme)
    return <span className={failed ? BOX : `${BOX} animate-pulse motion-reduce:animate-none`} />;
  const cells = [theme.light, theme.dark, theme.dark, theme.light];
  return (
    <span className={BOX}>
      <span
        data-testid="board-swatch"
        className="grid aspect-square w-3/4 grid-cols-2 border-4"
        style={{ borderColor: theme.frame }}
      >
        {cells.map((c, i) => (
          <span key={i} className="block" style={{ backgroundColor: c }} />
        ))}
      </span>
    </span>
  );
}

function ThumbImage({ url, alt }: { url: string; alt: string }) {
  const [shown, setShown] = useState(false);
  return (
    <span className={BOX} style={{ background: STAGE_BG }}>
      <img
        src={url}
        alt={alt}
        onLoad={() => setShown(true)}
        className={`size-full object-contain transition-opacity duration-300 ${shown ? "opacity-100" : "opacity-0"}`}
      />
    </span>
  );
}

function CrownBox() {
  return (
    <span className={BOX}>
      <Crown aria-hidden className="size-1/3 text-primary" />
    </span>
  );
}

function Pieces3D({ item }: { item: CatalogItem }) {
  const [ref, inView] = useInView<HTMLSpanElement>();
  const { url, status } = useThumbnail(item, inView);
  let body;
  if (status === "ready" && url) body = <ThumbImage url={url} alt={`${item.name}: xem trước 3D`} />;
  else if (status === "loading")
    body = <span className={`${BOX} animate-pulse motion-reduce:animate-none`} />;
  else body = <CrownBox />;
  return (
    <span ref={ref} className="block w-full">
      {body}
    </span>
  );
}

function Board3D({ item }: { item: CatalogItem }) {
  const [ref, inView] = useInView<HTMLSpanElement>();
  const { url, status } = useThumbnail(item, inView);
  return (
    <span ref={ref} className="block w-full">
      {status === "ready" && url ? (
        <ThumbImage url={url} alt={`${item.name}: xem trước 3D`} />
      ) : (
        <BoardSwatch boardId={item.id} />
      )}
    </span>
  );
}

/**
 * Thumbnail of a catalog item. 2D sets show their own images; 3D sets and boards show a 3D
 * render made on the client once the card is near the viewport.
 */
export function ItemPreview({ item }: { item: CatalogItem }) {
  if (item.kind === CatalogKind.PIECES_2D) return <Pieces2D setId={item.id} name={item.name} />;
  if (item.kind === CatalogKind.BOARD) return <Board3D item={item} />;
  if (item.kind === CatalogKind.CHAT_FRAME) {
    return (
      <ChatFrame frameId={item.id} variant="bubble">
        {item.name}
      </ChatFrame>
    );
  }
  if (item.kind === CatalogKind.NAMEPLATE) {
    return (
      <Nameplate plateId={item.id} variant="floating">
        {item.name}
      </Nameplate>
    );
  }
  return <Pieces3D item={item} />;
}
