import { Color, GameStatus } from "@monarch/api";
import { Link, useNavigate } from "@tanstack/react-router";
import { Maximize, Minimize } from "lucide-react";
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
import { hasTimeLimit, oppositeColor, sideToMove } from "./rules";
import { PlayerBar } from "./player-bar";
import { ReplayControls } from "./replay-controls";
import { ResultDialog, resultHeadline } from "./result-dialog";
import { applyUci, fenAtPly, START_FEN, useGame, useNow } from "./use-game";

import { useRoomFullscreen } from "./use-room-fullscreen";

export function GamePage({ id }: { id: string }) {
  const { expanded, toggle } = useRoomFullscreen();
  const { me } = useMe();
  const navigate = useNavigate();
  const { game, isLoading, error, makeMove, pendingUci } = useGame(id);
  const post = usePostGame(id);
  const [dialogOpen, setDialogOpen] = useState(true);
  const [replayPly, setReplayPly] = useState<number>();
  const myColor = game ? myColorIn(game, me?.user?.id ?? "") : Color.UNSPECIFIED;
  const opponent = oppositeColor(myColor);
  const online = useOpponentPresence(
    id,
    myColor === Color.UNSPECIFIED ? Color.UNSPECIFIED : opponent,
  );
  const active = game?.status === GameStatus.ACTIVE;
  const timed = hasTimeLimit(game?.timeControl);
  const now = useNow(100, active && (timed || (game?.moves.length ?? 0) < 2));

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
  const toMove = sideToMove(game.fen, total);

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
    <section
      aria-label="Phòng đấu"
      className={`room-layout grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] ${expanded ? "room-expanded" : ""}`}
    >
      <div className="room-play min-w-0">
        <BoardView
          game={game}
          myColor={myColor}
          renderBar={bar}
          controllerProps={{
            fen,
            canMove: active && !pendingUci && myColor !== Color.UNSPECIFIED,
            onMove: makeMove,
            lastUci,
          }}
        />
      </div>
      <aside aria-label="Điều khiển phòng đấu" className="room-side min-w-0 space-y-4">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="room-fullscreen-toggle w-full"
          aria-pressed={expanded}
          onClick={toggle}
        >
          {expanded ? (
            <Minimize size={16} aria-hidden="true" />
          ) : (
            <Maximize size={16} aria-hidden="true" />
          )}
          <span>{expanded ? "Thoát toàn màn hình" : "Toàn màn hình"}</span>
        </Button>
        <Card className="room-ledger">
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
                {resultHeadline(game, myColor)} · {terminationLabel(game.termination)}
              </p>
            ) : null}
            <Button className="w-full" variant="outline" onClick={() => void navigate({ to: "/" })}>
              Về sảnh
            </Button>
          </div>
        ) : !waiting ? (
          <GameActions game={game} myColor={myColor} />
        ) : null}
      </aside>
      {over && dialogOpen ? (
        <ResultDialog
          game={game}
          myColor={myColor}
          post={post}
          onReplay={() => setDialogOpen(false)}
          onLobby={() => void navigate({ to: "/" })}
        />
      ) : null}
    </section>
  );
}
