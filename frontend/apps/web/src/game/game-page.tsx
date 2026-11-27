import { Color, GameStatus } from "@monarch/api";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { useOpponentPresence } from "@/realtime/realtime-provider";
import { usePostGame } from "@/realtime/post-game-store";
import { BoardView } from "./board-view";
import { displayClock } from "./clock";
import { GameActions, WaitingPanel } from "./game-actions";
import { terminationLabel } from "./labels";
import { MoveList } from "./move-list";
import { myColorIn } from "./permissions";
import { PlayerBar } from "./player-bar";
import { ReplayControls } from "./replay-controls";
import { ResultDialog } from "./result-dialog";
import { applyUci, fenAtPly, START_FEN, useGame, useNow } from "./use-game";

export function GamePage({ id }: { id: string }) {
  const { me } = useMe();
  const navigate = useNavigate();
  const { game, isLoading, error, makeMove, pendingUci } = useGame(id);
  const post = usePostGame(id);
  const [dialogOpen, setDialogOpen] = useState(true);
  const [replayPly, setReplayPly] = useState<number>();
  const myColor = game ? myColorIn(game, me?.user?.id ?? "") : Color.UNSPECIFIED;
  const opponent = myColor === Color.BLACK ? Color.WHITE : Color.BLACK;
  const online = useOpponentPresence(
    id,
    myColor === Color.UNSPECIFIED ? Color.UNSPECIFIED : opponent,
  );
  const active = game?.status === GameStatus.ACTIVE;
  const timed =
    !!game?.timeControl &&
    (game.timeControl.initialSeconds > 0 || game.timeControl.incrementSeconds > 0);
  const now = useNow(100, active && timed);

  if (isLoading) return <p className="text-center text-muted-foreground">Đang tải ván…</p>;
  if (!game) {
    return (
      <Card className="mx-auto max-w-md text-center">
        <p className="mb-3 text-sm">{error ? errorMessage(error) : "Không tìm thấy ván."}</p>
        <Link to="/" className="text-primary">
          Về sảnh
        </Link>
      </Card>
    );
  }

  const over = game.status === GameStatus.FINISHED || game.status === GameStatus.ABORTED;
  const waiting = game.status === GameStatus.WAITING;
  const total = game.moves.length;
  const ply = over ? (replayPly ?? total) : total;
  const optimistic = active && pendingUci ? applyUci(game.fen, pendingUci) : undefined;
  const fen = over ? fenAtPly(game.moves, ply) : (optimistic ?? (game.fen || START_FEN));
  const lastUci = over ? game.moves[ply - 1]?.uci : (pendingUci ?? game.moves[total - 1]?.uci);
  const clock = displayClock(game, now);
  const bottom = myColor === Color.BLACK ? Color.BLACK : Color.WHITE;
  const top = bottom === Color.WHITE ? Color.BLACK : Color.WHITE;
  const toMove = total % 2 === 0 ? Color.WHITE : Color.BLACK;

  const bar = (color: Color) => (
    <PlayerBar
      color={color}
      user={color === Color.WHITE ? game.white : game.black}
      category={game.category}
      clockMs={timed ? (color === Color.WHITE ? clock.whiteMs : clock.blackMs) : undefined}
      running={clock.running === (color === Color.WHITE ? "white" : "black")}
      offline={active && color === opponent && online === false}
      firstMoveMsLeft={active && color === toMove ? clock.firstMoveMsLeft : undefined}
    />
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="space-y-2">
        {bar(top)}
        <BoardView
          game={game}
          myColor={myColor}
          controllerProps={{
            fen,
            canMove: active && !pendingUci && myColor !== Color.UNSPECIFIED,
            onMove: makeMove,
            lastUci,
          }}
        />
        {bar(bottom)}
      </div>
      <div className="space-y-4">
        <Card>
          {waiting ? (
            <WaitingPanel game={game} myColor={myColor} />
          ) : (
            <MoveList moves={game.moves} current={ply} onSelect={over ? setReplayPly : undefined} />
          )}
        </Card>
        {over ? (
          <div className="space-y-3">
            <ReplayControls ply={ply} total={total} onChange={setReplayPly} />
            {!dialogOpen ? (
              <p className="text-center text-sm text-muted-foreground">
                Kết quả: {terminationLabel(game.termination)}
              </p>
            ) : null}
            <Button className="w-full" variant="outline" onClick={() => void navigate({ to: "/" })}>
              Về sảnh
            </Button>
          </div>
        ) : !waiting ? (
          <GameActions game={game} myColor={myColor} />
        ) : null}
      </div>
      {over && dialogOpen ? (
        <ResultDialog
          game={game}
          myColor={myColor}
          post={post}
          onReplay={() => setDialogOpen(false)}
          onLobby={() => void navigate({ to: "/" })}
        />
      ) : null}
    </div>
  );
}
