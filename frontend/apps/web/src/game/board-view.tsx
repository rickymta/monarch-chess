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
import { RoomPiecePicker, roomPieceKey, useRoomPieces } from "./room-piece-picker";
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
}

/** Board column: far-side bar, board, near-side bar. Picks the 2D or 3D renderer. */
export function BoardView(props: Props) {
  const { me } = useMe();
  const viewerId = me?.user?.id ?? "";
  return <RoomBoard key={roomPieceKey(props.game.id, viewerId)} {...props} viewerId={viewerId} />;
}

function RoomBoard({
  game,
  myColor,
  controllerProps,
  renderBar,
  viewerId,
}: Props & { viewerId: string }) {
  const theme = useBoardTheme(game.loadout?.board ?? "");
  const { view, pendingPromotion, choosePromotion, cancelPromotion, flip } = useBoardController({
    ...controllerProps,
    myColor: toBoardColor(myColor),
  });
  const boardMode = useBoardMode();
  const pieces = useRoomPieces(game.id, viewerId, game.loadout);
  const whiteSet = pieces.current("2d", "white");
  const blackSet = pieces.current("2d", "black");
  const bottom = view.orientation === "white" ? Color.WHITE : Color.BLACK;
  const top = oppositeColor(bottom);
  return (
    <div className="room-board-column min-w-0 space-y-2">
      {renderBar(top)}
      {theme ? (
        <BoardRenderer
          mode={boardMode.mode}
          {...view}
          theme={theme}
          whiteSet2d={whiteSet}
          blackSet2d={blackSet}
          whiteSet3d={pieces.current("3d", "white")}
          blackSet3d={pieces.current("3d", "black")}
        />
      ) : (
        <div
          role="status"
          aria-label="Đang tải bàn cờ"
          className={`${BOARD_BOX} animate-pulse rounded-md bg-card`}
        />
      )}
      {renderBar(bottom)}
      <div className="room-board-toolbar relative flex flex-wrap items-center justify-end gap-1.5">
        {boardMode.mode === "3d" && (
          <span className="room-board-orbit-hint mr-auto text-xs text-muted-foreground">
            Giữ chuột phải và kéo để xoay. Cuộn để thu phóng.
          </span>
        )}
        <RoomPiecePicker mode={boardMode.mode} pieces={pieces} />
        <BoardSwitch {...boardMode} />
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
