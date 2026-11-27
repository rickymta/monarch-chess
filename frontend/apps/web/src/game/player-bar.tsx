import { useQuery } from "@connectrpc/connect-query";
import { AccountService, Color, RatingCategory, type UserSummary } from "@monarch/api";
import { useState } from "react";
import { useMe } from "@/lib/auth";
import { ReportButton } from "@/report/report-button";
import { ReportDialog } from "@/report/report-dialog";
import { cn } from "@/lib/utils";
import { formatClock } from "./clock";

/** Rating of `user` in `category`: mine from `me`, others from their public profile. */
function useRating(user: UserSummary | undefined, category: RatingCategory): number | undefined {
  const { me } = useMe();
  const isMe = !!user && user.id === me?.user?.id;
  const wanted = !!user && !user.deleted && !isMe && category !== RatingCategory.UNSPECIFIED;
  const profile = useQuery(
    AccountService.method.getPublicProfile,
    { userId: user?.id ?? "" },
    { enabled: wanted },
  );
  if (!user || category === RatingCategory.UNSPECIFIED) return undefined;
  const ratings = isMe ? me?.ratings : profile.data?.profile?.ratings;
  return ratings?.find((r) => r.category === category)?.rating;
}

interface Props {
  color: Color;
  user?: UserSummary;
  category: RatingCategory;
  /** Remaining ms; undefined hides the clock (unlimited games). */
  clockMs?: number;
  running: boolean;
  offline: boolean;
  /** Seconds-left text for the first move window, when this side must open the game. */
  firstMoveMsLeft?: number;
  /** Set on the opponent's bar of a seated player: shows a report button tied to this game. */
  reportGameId?: string;
}

export function PlayerBar({
  color,
  user,
  category,
  clockMs,
  running,
  offline,
  firstMoveMsLeft,
  reportGameId,
}: Props) {
  const [reporting, setReporting] = useState(false);
  const rating = useRating(user, category);
  const low = clockMs !== undefined && clockMs < 10_000;
  return (
    <div
      className={cn(
        // Fixed height: the board size budgets exactly 3.5rem per bar (see board/board-size.ts).
        "flex h-14 items-center gap-3 rounded-md border bg-card px-3",
        running && "border-primary",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-3 w-3 shrink-0 rounded-full border",
          color === Color.WHITE ? "bg-foreground" : "bg-background",
        )}
      />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold">
          {user?.displayName || "Đang chờ đối thủ…"}
        </div>
        <div className="flex gap-x-2 overflow-hidden whitespace-nowrap text-xs text-muted-foreground">
          {rating !== undefined ? <span>Elo {rating}</span> : null}
          {offline ? <span className="text-destructive">Mất kết nối</span> : null}
          {firstMoveMsLeft !== undefined ? (
            <span>Đi nước đầu: {Math.ceil(firstMoveMsLeft / 1000)}s</span>
          ) : null}
        </div>
      </div>
      {reportGameId && user && !user.deleted ? (
        <>
          <ReportButton onClick={() => setReporting(true)} />
          <ReportDialog
            open={reporting}
            onClose={() => setReporting(false)}
            target={user}
            gameId={reportGameId}
          />
        </>
      ) : null}
      {clockMs !== undefined ? (
        <span
          className={cn(
            "rounded bg-background px-2 py-1 font-mono text-lg tabular-nums",
            running ? "text-primary" : "text-muted-foreground",
            low && running && "text-destructive",
          )}
        >
          {formatClock(clockMs)}
        </span>
      ) : null}
    </div>
  );
}
