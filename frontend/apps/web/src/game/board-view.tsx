import { Color, type Game } from "@monarch/api";
import type { ReactNode } from "react";
import { Board2D } from "@/board/board-2d";
import { PromotionDialog } from "@/board/promotion-dialog";
import type { Color as BoardColor } from "@/board/types";
import { useBoardController } from "@/board/use-board-controller";
import { useBoardTheme } from "@/catalog/assets";
import { Button } from "@/components/ui/button";

export function toBoardColor(c: Color): BoardColor | undefined {
  return c === Color.WHITE ? "white" : c === Color.BLACK ? "black" : undefined;
}

interface Props {
  game: Game;
  myColor: Color;
  controllerProps: { fen: string; canMove: boolean; onMove(uci: string): void; lastUci?: string };
  /** Renders the player bar for a side; the bars follow the board orientation. */
  renderBar(color: Color): ReactNode;
}

/** Board column: far-side bar, board, near-side bar. Picks the renderer (2D only for now). */
export function BoardView({ game, myColor, controllerProps, renderBar }: Props) {
  const theme = useBoardTheme(game.loadout?.board ?? "");
  const { view, pendingPromotion, choosePromotion, cancelPromotion, flip } = useBoardController({
    ...controllerProps,
    myColor: toBoardColor(myColor),
  });
  const lo = game.loadout;
  const whiteSet = lo?.whitePieces2d ?? "";
  const blackSet = lo?.blackPieces2d ?? "";
  const bottom = view.orientation === "white" ? Color.WHITE : Color.BLACK;
  const top = bottom === Color.WHITE ? Color.BLACK : Color.WHITE;
  return (
    <div className="space-y-2">
      {renderBar(top)}
      {theme ? (
        <Board2D
          {...view}
          theme={theme}
          whiteSet2d={whiteSet}
          blackSet2d={blackSet}
          whiteSet3d={lo?.whitePieces3d ?? ""}
          blackSet3d={lo?.blackPieces3d ?? ""}
        />
      ) : (
        <div
          role="status"
          aria-label="Đang tải bàn cờ"
          className="mx-auto aspect-square w-[min(100%,max(12rem,calc(100dvh-19rem)))] animate-pulse rounded-md bg-card md:w-[min(100%,max(12rem,calc(100dvh-14rem)))]"
        />
      )}
      {renderBar(bottom)}
      <div className="flex justify-end">
        <Button variant="ghost" size="sm" onClick={flip}>
          Lật bàn
        </Button>
      </div>
      {pendingPromotion ? (
        <PromotionDialog
          color={pendingPromotion.color}
          set2d={pendingPromotion.color === "white" ? whiteSet : blackSet}
          onChoose={choosePromotion}
          onCancel={cancelPromotion}
        />
      ) : null}
    </div>
  );
}
