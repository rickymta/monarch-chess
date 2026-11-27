import { useQuery } from "@connectrpc/connect-query";
import { GameService, type Game } from "@monarch/api";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/avatar";
import { Pager } from "@/components/pager";
import { timeControlLabel } from "@/game/game-row";
import { errorMessage } from "@/lib/errors";

export const LIVE_PAGE_SIZE = 20;
export const LIVE_REFRESH_MS = 15_000;

function Player({ user }: { user: Game["white"] }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Avatar value={user?.avatar ?? ""} size={24} />
      <span className="truncate">{user?.displayName ?? "—"}</span>
    </span>
  );
}

/** One live game: both players, time control and rating mode; the whole row opens the game. */
export function LiveGameRow({ game }: { game: Game }) {
  return (
    <li>
      <Link
        to="/van/$id"
        params={{ id: game.id }}
        className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border bg-card p-3 hover:border-primary"
      >
        <Player user={game.white} />
        <span className="text-xs text-muted-foreground">vs</span>
        <Player user={game.black} />
        <span className="ml-auto text-sm">{timeControlLabel(game.timeControl)}</span>
        <span className="text-xs text-muted-foreground">
          {game.rated ? "Tính Elo" : "Giao hữu"}
        </span>
      </Link>
    </li>
  );
}

export function EmptyLive() {
  return (
    <p className="text-sm text-muted-foreground">
      Hiện chưa có ván nào đang diễn ra.{" "}
      <Link to="/" className="text-primary">
        Tìm trận
      </Link>
    </p>
  );
}

export function LivePage() {
  const [page, setPage] = useState(1);
  const q = useQuery(
    GameService.method.listLiveGames,
    { page: { page, pageSize: LIVE_PAGE_SIZE } },
    { refetchInterval: LIVE_REFRESH_MS },
  );
  const games = q.data?.games ?? [];
  const pages = Math.max(1, Math.ceil((q.data?.page?.total ?? 0) / LIVE_PAGE_SIZE));
  // The list can shrink while we sit on a later page; step back instead of showing a false empty page.
  const pastEnd = q.data !== undefined && page > pages;
  useEffect(() => {
    if (pastEnd) setPage(pages);
  }, [pastEnd, pages]);
  return (
    <div className="space-y-4">
      <h1 className="font-heading text-xl text-primary">Ván đang diễn ra</h1>
      {q.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(q.error)}
        </p>
      ) : q.isLoading || pastEnd ? (
        <p role="status" className="text-sm text-muted-foreground">
          Đang tải
        </p>
      ) : games.length === 0 ? (
        <EmptyLive />
      ) : (
        <ul className="space-y-2">
          {games.map((g) => (
            <LiveGameRow key={g.id} game={g} />
          ))}
        </ul>
      )}
      <Pager
        page={page}
        total={q.data?.page?.total ?? 0}
        pageSize={LIVE_PAGE_SIZE}
        onChange={setPage}
      />
    </div>
  );
}
