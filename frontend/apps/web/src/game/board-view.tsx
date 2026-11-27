import { Color, type Game } from "@monarch/api";
import { Board2D } from "@/board/board-2d";
import { PromotionDialog } from "@/board/promotion-dialog";
import type { Color as BoardColor } from "@/board/types";
import { useBoardController } from "@/board/use-board-controller";
import { useBoardTheme } from "@/catalog/assets";

export function toBoardColor(c: Color): BoardColor | undefined {
  return c === Color.WHITE ? "white" : c === Color.BLACK ? "black" : undefined;
}

interface Props {
  game: Game;
  myColor: Color;
  controllerProps: { fen: string; canMove: boolean; onMove(uci: string): void; lastUci?: string };
}

/** Chooses the renderer (2D only for now) and wires selection to the controller. */
export function BoardView({ game, myColor, controllerProps }: Props) {
  const theme = useBoardTheme(game.loadout?.board ?? "");
  const { view, pendingPromotion, choosePromotion, cancelPromotion } = useBoardController({
    ...controllerProps,
    myColor: toBoardColor(myColor),
  });
  const lo = game.loadout;
  if (!theme) {
    return (
      <div
        role="status"
        aria-label="Đang tải bàn cờ"
        className="mx-auto aspect-square w-[min(100%,calc(100dvh-10rem))] animate-pulse rounded-md bg-card"
      />
    );
  }
  const whiteSet = lo?.whitePieces2d ?? "";
  const blackSet = lo?.blackPieces2d ?? "";
  return (
    <>
      <Board2D
        {...view}
        theme={theme}
        whiteSet2d={whiteSet}
        blackSet2d={blackSet}
        whiteSet3d={lo?.whitePieces3d ?? ""}
        blackSet3d={lo?.blackPieces3d ?? ""}
      />
      {pendingPromotion ? (
        <PromotionDialog
          color={pendingPromotion.color}
          set2d={pendingPromotion.color === "white" ? whiteSet : blackSet}
          onChoose={choosePromotion}
          onCancel={cancelPromotion}
        />
      ) : null}
    </>
  );
}
