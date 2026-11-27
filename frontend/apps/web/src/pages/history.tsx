import { useQuery } from "@connectrpc/connect-query";
import { GameService } from "@monarch/api";
import { keepPreviousData } from "@tanstack/react-query";
import { useState } from "react";
import { Pager, PAGE_SIZE } from "@/components/pager";
import { Card } from "@/components/ui/card";
import { GameRow } from "@/game/game-row";
import { useMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";

export function HistoryPage() {
  const { me } = useMe();
  const [page, setPage] = useState(1);
  const q = useQuery(
    GameService.method.listMyGames,
    { page: { page, pageSize: PAGE_SIZE } },
    { placeholderData: keepPreviousData },
  );
  const games = q.data?.games ?? [];
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <h1 className="font-heading text-xl text-primary">Lịch sử</h1>
      {q.error ? (
        <Card role="alert">{errorMessage(q.error)}</Card>
      ) : q.isPending ? (
        <p className="text-muted-foreground">Đang tải…</p>
      ) : games.length === 0 ? (
        <Card className="text-center text-muted-foreground">Bạn chưa chơi ván nào.</Card>
      ) : (
        <ul className="space-y-2">
          {games.map((g) => (
            <GameRow key={g.id} game={g} myId={me?.user?.id ?? ""} />
          ))}
        </ul>
      )}
      <Pager page={page} total={q.data?.page?.total ?? 0} onChange={setPage} />
    </div>
  );
}
