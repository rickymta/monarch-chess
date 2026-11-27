import { Color, GameStatus, type Game } from "@monarch/api";
import { terminationLabel } from "./labels";
import { resultFigures, resultHeadline, signed } from "./result-dialog";

/** What a viewer who is not seated sees instead of the player's actions and result dialog. */
export function SpectatorPanel({ game }: { game: Game }) {
  if (game.status === GameStatus.ACTIVE) {
    return <p className="text-center text-sm text-muted-foreground">Đang xem trực tiếp</p>;
  }
  const white = resultFigures(game, Color.WHITE, undefined).ratingDelta;
  const black = resultFigures(game, Color.BLACK, undefined).ratingDelta;
  const showElo = white !== undefined && black !== undefined;
  return (
    <div className="space-y-1 text-center text-sm">
      <p className="text-muted-foreground">
        {resultHeadline(game, Color.UNSPECIFIED)} · {terminationLabel(game.termination)}
      </p>
      {showElo ? (
        <ul className="space-y-0.5">
          <li>
            {game.white?.displayName ?? "Trắng"}: Elo {signed(white)}
          </li>
          <li>
            {game.black?.displayName ?? "Đen"}: Elo {signed(black)}
          </li>
        </ul>
      ) : null}
    </div>
  );
}
