import { type Loadout } from "@monarch/api";
import { BoardSwitch } from "@/board/board-switch";
import { useBoardController } from "@/board/use-board-controller";
import type { BoardMode } from "@/board/use-board-mode";
import { useBoardTheme } from "@/catalog/assets";
import { BoardRenderer } from "@/game/board-view";
import { START_FEN } from "@/game/use-game";

const noMove = () => {};

interface Props {
  loadout: Loadout;
  mode: BoardMode;
  setMode(m: BoardMode): void;
  webgl: boolean;
  /** Shown instead of the board (e.g. a 3D set on a device without WebGL). */
  unavailable?: string;
}

/** Live starting-position board with the given loadout applied. The caller owns the 2D/3D mode. */
export function LoadoutPreview({ loadout, mode, setMode, webgl, unavailable }: Props) {
  const theme = useBoardTheme(loadout.board);
  const { view } = useBoardController({ fen: START_FEN, canMove: false, onMove: noMove });
  return (
    <div className="mx-auto w-full max-w-sm space-y-2">
      {unavailable ? (
        <p
          role="status"
          className="grid aspect-square place-items-center bg-background p-4 text-center text-sm text-muted-foreground"
        >
          {unavailable}
        </p>
      ) : theme ? (
        <BoardRenderer
          mode={mode}
          {...view}
          theme={theme}
          whiteSet2d={loadout.pieces2d}
          blackSet2d={loadout.pieces2d}
          whiteSet3d={loadout.pieces3d}
          blackSet3d={loadout.pieces3d}
        />
      ) : (
        <div
          role="status"
          aria-label="Đang tải bàn cờ"
          className="aspect-square animate-pulse bg-card"
        />
      )}
      <div className="flex justify-end">
        <BoardSwitch mode={mode} setMode={setMode} webgl={webgl} />
      </div>
    </div>
  );
}
