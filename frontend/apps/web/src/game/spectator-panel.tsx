import { Color, GameStatus, type Game } from "@monarch/api";
import { terminationLabel } from "./labels";
import { resultHeadline } from "./result-dialog";

function signed(n: number) {
  return n > 0 ? `+${n}` : String(n);
}

/** What a viewer who is not seated sees instead of the player's actions and result dialog. */
export function SpectatorPanel({ game }: { game: Game }) {
  if (game.status === GameStatus.ACTIVE) {
    return <p className="text-center text-sm text-muted-foreground">Đang xem trực tiếp</p>;
  }
  const { outcome } = game;
  const showElo = game.rated && !!outcome;
  return (
    <div className="space-y-1 text-center text-sm">
      <p className="text-muted-foreground">
        {resultHeadline(game, Color.UNSPECIFIED)} · {terminationLabel(game.termination)}
      </p>
      {showElo ? (
        <ul className="space-y-0.5">
          <li>
            {game.white?.displayName ?? "Trắng"}: Elo {signed(outcome.whiteRatingDelta)}
          </li>
          <li>
            {game.black?.displayName ?? "Đen"}: Elo {signed(outcome.blackRatingDelta)}
          </li>
        </ul>
      ) : null}
    </div>
  );
}
