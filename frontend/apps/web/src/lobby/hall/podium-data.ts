import { create } from "@bufbuild/protobuf";
import { useQuery } from "@connectrpc/connect-query";
import {
  LeaderboardKind,
  LeaderboardService,
  RatingCategory,
  SeasonRankSchema,
  type LeaderboardEntry,
} from "@monarch/api";
import { useMemo } from "react";
import { rankText } from "@/components/rank-badge";
import { DEFAULT_LOOK, lookFromProto } from "../avatar";
import type { PodiumFigure } from "./podium";
import { usePodiumBoard, type PodiumControl, type PodiumKind } from "./podium-board";

export type { PodiumFigure };

/** The top three entries as podium figures, ordered by rank. */
export function pickPodium(entries: LeaderboardEntry[], kind: PodiumKind): PodiumFigure[] {
  const figures: PodiumFigure[] = [];
  for (const e of entries) {
    if (e.rank < 1 || e.rank > 3 || !e.user?.id || e.user.deleted) continue;
    figures.push({
      userId: e.user.id,
      name: e.user.displayName,
      rank: e.rank as 1 | 2 | 3,
      look: lookFromProto(e.appearance) ?? DEFAULT_LOOK,
      score:
        kind === "elo"
          ? `${e.rating} Elo`
          : rankText(
              create(SeasonRankSchema, {
                tier: e.tier,
                division: e.division,
                points: e.rankPoints,
              }),
            ),
    });
  }
  return figures.sort((a, b) => a.rank - b.rank);
}

const CATEGORY: Record<PodiumControl, RatingCategory> = {
  bullet: RatingCategory.BULLET,
  blitz: RatingCategory.BLITZ,
  rapid: RatingCategory.RAPID,
};

/** Podium figures for the board selected in the leaderboard panel (shares its query cache). */
export function usePodiumFigures(): PodiumFigure[] {
  const [{ kind, control }] = usePodiumBoard();
  const q = useQuery(LeaderboardService.method.getLeaderboard, {
    category: CATEGORY[control],
    kind: kind === "elo" ? LeaderboardKind.ELO : LeaderboardKind.SEASON_RANK,
    page: { page: 1, pageSize: 10 },
  });
  const entries = q.data?.entries;
  return useMemo(() => pickPodium(entries ?? [], kind), [entries, kind]);
}
