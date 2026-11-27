import { Color, GameStatus, type Game } from "@monarch/api";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Link } from "@tanstack/react-router";
import { Avatar } from "@/components/avatar";
import { terminationLabel, resultFor, type GameOutcome } from "./labels";
import { myColorIn } from "./permissions";
import { resultFigures, signed } from "./result-dialog";
import { UNLIMITED } from "./presets";
import { hasTimeLimit } from "./rules";

const OUTCOME_TEXT: Record<GameOutcome, string> = {
  win: "Thắng",
  loss: "Thua",
  draw: "Hòa",
  aborted: "Huỷ",
};
const OUTCOME_TONE: Record<GameOutcome, string> = {
  win: "text-primary",
  loss: "text-destructive",
  draw: "text-muted-foreground",
  aborted: "text-muted-foreground",
};

export function timeControlLabel(tc: Game["timeControl"]): string {
  if (!hasTimeLimit(tc)) return UNLIMITED.label;
  const initial = tc?.initialSeconds ?? 0;
  const inc = tc?.incrementSeconds ?? 0;
  return `${initial < 60 ? `${initial}s` : initial / 60}+${inc}`;
}

const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function statusText(game: Game, outcome: GameOutcome | null): string {
  if (outcome) return OUTCOME_TEXT[outcome];
  return game.status === GameStatus.WAITING ? "Đang chờ" : "Đang chơi";
}

export function GameRow({ game, myId }: { game: Game; myId: string }) {
  const color = myColorIn(game, myId);
  const opponent = color === Color.WHITE ? game.black : game.white;
  const outcome = resultFor(game, color);
  const delta = resultFigures(game, color, undefined).ratingDelta;
  const termination = upperFirst(terminationLabel(game.termination));
  return (
    <li className="relative flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border bg-card p-3 hover:border-primary">
      <Link
        to="/van/$id"
        params={{ id: game.id }}
        className={`min-w-16 font-semibold after:absolute after:inset-0 ${outcome ? OUTCOME_TONE[outcome] : "text-foreground"}`}
      >
        {statusText(game, outcome)}
      </Link>
      {delta !== undefined && (
        <span
          className={`text-sm font-medium ${delta > 0 ? "text-primary" : delta < 0 ? "text-destructive" : "text-muted-foreground"}`}
        >
          {signed(delta)}
        </span>
      )}
      <span className="text-sm text-muted-foreground">{termination}</span>
      <span className="relative z-10 flex items-center gap-2">
        <Avatar value={opponent?.avatar ?? ""} size={24} />
        {opponent?.deleted ? (
          <span className="text-muted-foreground">{opponent.displayName}</span>
        ) : opponent ? (
          <Link to="/nguoi-choi/$id" params={{ id: opponent.id }} className="hover:underline">
            {opponent.displayName}
          </Link>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </span>
      <span className="text-sm">{color === Color.BLACK ? "Đen" : "Trắng"}</span>
      <span className="text-sm">{timeControlLabel(game.timeControl)}</span>
      {game.createdAt && (
        <time className="ml-auto text-xs text-muted-foreground">
          {timestampDate(game.createdAt).toLocaleDateString("vi-VN")}
        </time>
      )}
    </li>
  );
}
