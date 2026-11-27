import { Color, GameStatus, type Game } from "@monarch/api";

const opposite = (c: Color): Color => (c === Color.WHITE ? Color.BLACK : Color.WHITE);
const seated = (c: Color) => c === Color.WHITE || c === Color.BLACK;
const isActive = (g: Game) => g.status === GameStatus.ACTIVE;

export function myColorIn(game: Game, userId: string): Color {
  if (!userId) return Color.UNSPECIFIED;
  if (game.white?.id === userId) return Color.WHITE;
  if (game.black?.id === userId) return Color.BLACK;
  return Color.UNSPECIFIED;
}

/**
 * Waiting: the only seated player is the creator, who may abort.
 * Active: only before I have made a move (white: no plies, black: at most one).
 */
export function canAbort(game: Game, myColor: Color): boolean {
  if (!seated(myColor)) return false;
  if (game.status === GameStatus.WAITING) return true;
  if (!isActive(game)) return false;
  return game.moves.length <= (myColor === Color.WHITE ? 0 : 1);
}

export function canResign(game: Game, myColor: Color): boolean {
  return seated(myColor) && isActive(game) && game.moves.length >= 2;
}

/** Still allowed when the opponent has offered (the server treats it as accepting). */
export function canOfferDraw(game: Game, myColor: Color): boolean {
  return seated(myColor) && isActive(game) && game.moves.length >= 2 && game.drawOffer !== myColor;
}

export function canRespondDraw(game: Game, myColor: Color): boolean {
  return seated(myColor) && isActive(game) && game.drawOffer === opposite(myColor);
}
