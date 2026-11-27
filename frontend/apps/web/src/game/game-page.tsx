import { Code, ConnectError } from "@connectrpc/connect";
import { Color, GameStatus } from "@monarch/api";
import { Link, useNavigate } from "@tanstack/react-router";
import { Maximize, Minimize } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { useOpponentPresence } from "@/realtime/realtime-provider";
import { usePostGame } from "@/realtime/post-game-store";
import { BoardView } from "./board-view";
import { displayClock } from "./clock";
import { GameActions, WaitingPanel } from "./game-actions";
import { GameChat } from "./game-chat";
import { terminationLabel } from "./labels";
import { MoveList } from "./move-list";
import { myColorIn } from "./permissions";
import { hasTimeLimit, oppositeColor, sideToMove } from "./rules";
import { PlayerBar } from "./player-bar";
import { SpectatorPanel } from "./spectator-panel";
import { ReplayControls } from "./replay-controls";
import { ResultDialog, resultHeadline } from "./result-dialog";
import { applyUci, fenAtPly, START_FEN, useGame, useNow } from "./use-game";
import { useRoomFullscreen } from "./use-room-fullscreen";
import { useWatchGame } from "./use-watch-game";

const isNotFound = (err: unknown) => err instanceof ConnectError && err.code === Code.NotFound;

export function GamePage({ id }: { id: string }) {
  const { expanded, toggle } = useRoomFullscreen();
  const { me, isLoading: meLoading, isGuest } = useMe();
  const navigate = useNavigate();
  const { game, isLoading, error, makeMove, pendingUci } = useGame(id);
  const post = usePostGame(id);
  const [dialogOpen, setDialogOpen] = useState(true);
  const [replayPly, setReplayPly] = useState<number>();
  const enterRef = useRef<HTMLButtonElement>(null);
  const exitRef = useRef<HTMLButtonElement>(null);
  const shownExpanded = useRef(expanded);
  // The toggled button unmounts, so hand keyboard focus to its replacement; only on a real change.
  useEffect(() => {
    if (shownExpanded.current === expanded) return;
    shownExpanded.current = expanded;
    (expanded ? exitRef : enterRef).current?.focus();
  }, [expanded]);
  const myColor = game ? myColorIn(game, me?.user?.id ?? "") : Color.UNSPECIFIED;
  const opponent = oppositeColor(myColor);
  const online = useOpponentPresence(
    id,
    myColor === Color.UNSPECIFIED ? Color.UNSPECIFIED : opponent,
  );
  const active = game?.status === GameStatus.ACTIVE;
  const timed = hasTimeLimit(game?.timeControl);
  // Not seated and the player query settled: watch live instead of playing.
  const meSettled = !!me || isGuest || !meLoading;
  const spectator = !!game && meSettled && (me ? myColor === Color.UNSPECIFIED : isGuest);
  useWatchGame(id, spectator && active);
  const now = useNow(100, active && (timed || (game?.moves.length ?? 0) < 2));

  // Until GetMe settles nobody knows whether the viewer is seated: show no player UI yet.
  if (isLoading || !meSettled)
    return <p className="text-center text-muted-foreground">Đang tải ván…</p>;
  if (!game) {
    return (
      <Card className="mx-auto max-w-md text-center">
        <p className="mb-3 text-sm">
          {error && !isNotFound(error)
            ? errorMessage(error)
            : "Không tìm thấy ván này. Ván có thể chưa bắt đầu hoặc không tồn tại."}
        </p>
        <Link to="/xem" className="text-primary">
          Xem các ván đang diễn ra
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
      reportGameId={color === opponent && myColor !== Color.UNSPECIFIED ? game.id : undefined}
    />
  );

  return (
    <div
      className={`grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] ${expanded ? "room-expanded" : ""}`}
    >
      <BoardView
        game={game}
        myColor={myColor}
        renderBar={bar}
        toolbarEnd={
          expanded ? (
            <Button
              ref={exitRef}
              type="button"
              variant="outline"
              size="sm"
              className="room-fullscreen-toggle"
              aria-keyshortcuts="Escape"
              onClick={toggle}
            >
              <Minimize size={16} aria-hidden="true" />
              <span>Thoát toàn màn hình</span>
            </Button>
          ) : undefined
        }
        controllerProps={{
          fen,
          canMove: active && !pendingUci && myColor !== Color.UNSPECIFIED,
          onMove: makeMove,
          lastUci,
        }}
      />
      <aside aria-label="Điều khiển phòng đấu" className="room-side min-w-0 space-y-4">
        {expanded ? null : (
          <Button
            ref={enterRef}
            type="button"
            variant="outline"
            size="sm"
            className="room-fullscreen-toggle w-full"
            onClick={toggle}
          >
            <Maximize size={16} aria-hidden="true" />
            <span>Toàn màn hình</span>
          </Button>
        )}
        <Card className="room-ledger">
          {waiting ? (
            <WaitingPanel game={game} myColor={myColor} />
          ) : (
            <MoveList moves={game.moves} current={ply} onSelect={over ? setReplayPly : undefined} />
          )}
        </Card>
        <GameChat game={game} spectator={spectator} />
        {over ? (
          <div className="space-y-3">
            <ReplayControls ply={ply} total={total} onChange={setReplayPly} />
            {spectator ? (
              <SpectatorPanel game={game} />
            ) : !dialogOpen ? (
              <p className="text-center text-sm text-muted-foreground">
                {resultHeadline(game, myColor)} · {terminationLabel(game.termination)}
              </p>
            ) : null}
            {me ? (
              <Button
                className="w-full"
                variant="outline"
                onClick={() => void navigate({ to: "/" })}
              >
                Về sảnh
              </Button>
            ) : null}
          </div>
        ) : !waiting ? (
          spectator ? (
            <SpectatorPanel game={game} />
          ) : myColor !== Color.UNSPECIFIED ? (
            <GameActions game={game} myColor={myColor} />
          ) : null
        ) : null}
      </aside>
      {over && dialogOpen && myColor !== Color.UNSPECIFIED ? (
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
