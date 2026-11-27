import { useQuery } from "@connectrpc/connect-query";
import { GameService } from "@monarch/api";
import { Link } from "@tanstack/react-router";
import { Card, CardTitle } from "@/components/ui/card";
import { errorMessage } from "@/lib/errors";
import { EmptyLive, LiveGameRow, LIVE_REFRESH_MS } from "@/pages/live";

/** Lobby card: the first 5 live games. */
export function LivePreview() {
  const q = useQuery(
    GameService.method.listLiveGames,
    { page: { page: 1, pageSize: 5 } },
    { refetchInterval: LIVE_REFRESH_MS },
  );
  const games = q.data?.games ?? [];
  return (
    <Card role="region" aria-label="Ván đang diễn ra">
      <CardTitle>Ván đang diễn ra</CardTitle>
      {q.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(q.error)}
        </p>
      ) : q.isLoading ? (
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
      <Link to="/xem" className="mt-3 inline-block text-sm text-primary">
        Xem tất cả
      </Link>
    </Card>
  );
}
