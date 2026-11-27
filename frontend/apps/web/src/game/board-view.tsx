import { Color, type Game } from "@monarch/api";
import { Component, lazy, Suspense, type ReactNode } from "react";
import { Board2D } from "@/board/board-2d";
import { BoardSwitch } from "@/board/board-switch";
import { BOARD_BOX } from "@/board/board-size";
import { PromotionDialog } from "@/board/promotion-dialog";
import type { BoardViewProps, Color as BoardColor } from "@/board/types";
import { useBoardController } from "@/board/use-board-controller";
import { type BoardMode, useBoardMode } from "@/board/use-board-mode";
import { useBoardTheme } from "@/catalog/assets";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/auth";
import { RoomDisplayPicker, useRoomDisplay } from "./room-display-picker";
import { oppositeColor } from "./rules";

// three.js lives in this chunk; it is only fetched when the 3D board is first shown.
const Board3D = lazy(() => import("@/board/board-3d"));

/** Catches a failed 3D chunk load or WebGL start-up; the switch still leads back to 2D. */
class Board3DBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        role="alert"
        className={`${BOARD_BOX} flex items-center justify-center rounded-md bg-card p-4`}
      >
        <p className="text-center text-sm text-destructive">Không tải được bàn cờ 3D</p>
      </div>
    );
  }
}

export function toBoardColor(c: Color): BoardColor | undefined {
  return c === Color.WHITE ? "white" : c === Color.BLACK ? "black" : undefined;
}

interface Props {
  game: Game;
  myColor: Color;
  controllerProps: { fen: string; canMove: boolean; onMove(uci: string): void; lastUci?: string };
  /** Renders the player bar for a side; the bars follow the board orientation. */
  renderBar(color: Color): ReactNode;
  /** Rendered last in the toolbar row (the focus layout puts its exit button here). */
  toolbarEnd?: ReactNode;
}

/**
 * Board column: far-side bar, board, near-side bar. Picks the 2D or 3D renderer.
 * The `room-*` classes are layout hooks for the focus layout in index.css.
 */
export function BoardView({ game, myColor, controllerProps, renderBar, toolbarEnd }: Props) {
  const { me } = useMe();
  const display = useRoomDisplay(me?.user?.id ?? "", game.id, game.loadout);
  const theme = useBoardTheme(display.currentBoard());
  const { view, pendingPromotion, choosePromotion, cancelPromotion, flip } = useBoardController({
    ...controllerProps,
    myColor: toBoardColor(myColor),
  });
  const boardMode = useBoardMode();
  const whiteSet = display.current("2d", "white");
  const blackSet = display.current("2d", "black");
  const bottom = view.orientation === "white" ? Color.WHITE : Color.BLACK;
  const top = oppositeColor(bottom);
  return (
    <div className="room-board-col min-w-0 space-y-2">
      <div className="room-bar-top">{renderBar(top)}</div>
      <div className="room-board-cell">
        {theme ? (
          <BoardRenderer
            mode={boardMode.mode}
            {...view}
            theme={theme}
            whiteSet2d={whiteSet}
            blackSet2d={blackSet}
            whiteSet3d={display.current("3d", "white")}
            blackSet3d={display.current("3d", "black")}
          />
        ) : (
          <div
            role="status"
            aria-label="Đang tải bàn cờ"
            className={`${BOARD_BOX} animate-pulse rounded-md bg-card`}
          />
        )}
      </div>
      <div className="room-bar-bottom">{renderBar(bottom)}</div>
      <div className="room-toolbar relative flex flex-wrap items-center justify-end gap-1.5">
        {boardMode.mode === "3d" && (
          <span className="mr-auto min-w-0 flex-1 basis-32 text-xs text-muted-foreground">
            <span className="orbit-hint-fine">
              Giữ chuột phải và kéo để xoay. Cuộn để thu phóng.
            </span>
            <span className="orbit-hint-coarse">
              Kéo một ngón để xoay, chụm hai ngón để thu phóng.
            </span>
          </span>
        )}
        <RoomDisplayPicker mode={boardMode.mode} display={display} />
        <BoardSwitch {...boardMode} />
        <Button variant="ghost" size="sm" onClick={flip}>
          Lật bàn
        </Button>
        {toolbarEnd}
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

export function BoardRenderer({ mode, ...props }: BoardViewProps & { mode: BoardMode }) {
  if (mode === "2d") return <Board2D {...props} />;
  return (
    <Board3DBoundary>
      <Suspense fallback={<Board2D {...props} />}>
        <Board3D {...props} />
      </Suspense>
    </Board3DBoundary>
  );
}
