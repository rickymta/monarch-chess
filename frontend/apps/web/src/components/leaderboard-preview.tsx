import { useQuery } from "@connectrpc/connect-query";
import { LeaderboardKind, LeaderboardService, RatingCategory } from "@monarch/api";
import { Link } from "@tanstack/react-router";
import { Avatar } from "@/components/avatar";
import { Card, CardTitle } from "@/components/ui/card";
import { errorMessage } from "@/lib/errors";

/** Lobby card: the top 5 Blitz Elo players. */
export function LeaderboardPreview() {
  const q = useQuery(LeaderboardService.method.getLeaderboard, {
    category: RatingCategory.BLITZ,
    kind: LeaderboardKind.ELO,
    page: { page: 1, pageSize: 5 },
  });
  const entries = q.data?.entries ?? [];
  return (
    <Card role="region" aria-label="Bảng xếp hạng">
      <CardTitle>Bảng xếp hạng · Blitz</CardTitle>
      {q.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(q.error)}
        </p>
      ) : q.isLoading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Đang tải
        </p>
      ) : entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">Chưa có ai đủ điều kiện.</p>
      ) : (
        <ol className="space-y-1">
          {entries.map((e) => (
            <li key={e.rank} className="flex items-center gap-2 text-sm">
              <span className="w-5 text-center font-semibold">{e.rank}</span>
              <Avatar value={e.user?.avatar ?? ""} size={22} />
              <span className="flex-1 truncate">{e.user?.displayName}</span>
              <strong>{e.rating}</strong>
            </li>
          ))}
        </ol>
      )}
      <Link to="/bang-xep-hang" search={{}} className="mt-3 inline-block text-sm text-primary">
        Xem bảng xếp hạng
      </Link>
    </Card>
  );
}
