import { create } from "@bufbuild/protobuf";
import { useQuery } from "@connectrpc/connect-query";
import {
  LeaderboardKind,
  LeaderboardService,
  RatingCategory,
  SeasonRankSchema,
  type LeaderboardEntry,
} from "@monarch/api";
import { Link } from "@tanstack/react-router";
import { Avatar } from "@/components/avatar";
import { RankBadge } from "@/components/rank-badge";
import { Card } from "@/components/ui/card";
import { Tabs } from "@/components/ui/tabs";
import { useMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { usePodiumBoard, type PodiumControl, type PodiumKind } from "../hall/podium-board";

type Control = PodiumControl;
type Kind = PodiumKind;

const CONTROLS = [
  { value: "bullet", label: "Bullet" },
  { value: "blitz", label: "Blitz" },
  { value: "rapid", label: "Rapid" },
] as const;
const KINDS = [
  { value: "elo", label: "Elo" },
  { value: "mua", label: "Rank mùa" },
] as const;
const CATEGORY = {
  bullet: RatingCategory.BULLET,
  blitz: RatingCategory.BLITZ,
  rapid: RatingCategory.RAPID,
} as const;

function Row({ entry, kind, own }: { entry: LeaderboardEntry; kind: Kind; own: boolean }) {
  return (
    <li
      aria-current={own ? "true" : undefined}
      className={cn("flex items-center gap-2 rounded px-1 text-sm", own && "bg-primary/10")}
    >
      <span className="w-6 text-center font-semibold">{entry.rank}</span>
      <Avatar value={entry.user?.avatar ?? ""} size={22} />
      <span className="flex-1 truncate">{entry.user?.displayName}</span>
      {kind === "elo" ? (
        <strong>{entry.rating}</strong>
      ) : (
        <RankBadge
          rank={create(SeasonRankSchema, {
            tier: entry.tier,
            division: entry.division,
            points: entry.rankPoints,
          })}
        />
      )}
    </li>
  );
}

/** Top 10 by Elo or season rank for one time control. */
export function LeaderboardPanel() {
  const { me } = useMe();
  // Shared with the 3D hall's podium, which shows the board selected here.
  const [{ control, kind }, setBoard] = usePodiumBoard();
  const setControl = (c: Control) => setBoard({ control: c });
  const setKind = (k: Kind) => setBoard({ kind: k });
  const q = useQuery(LeaderboardService.method.getLeaderboard, {
    category: CATEGORY[control],
    kind: kind === "elo" ? LeaderboardKind.ELO : LeaderboardKind.SEASON_RANK,
    page: { page: 1, pageSize: 10 },
  });
  const entries = q.data?.entries ?? [];
  return (
    <Card>
      <Tabs label="Loại bảng xếp hạng" value={kind} options={[...KINDS]} onChange={setKind}>
        <Tabs label="Thể thức" value={control} options={[...CONTROLS]} onChange={setControl}>
          {q.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(q.error)}
            </p>
          ) : q.isLoading ? (
            <p role="status" className="text-sm text-muted-foreground">
              Đang tải
            </p>
          ) : entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {kind === "elo" ? "Chưa có ai đủ điều kiện." : "Mùa này chưa có ván xếp hạng nào."}
            </p>
          ) : (
            <ol className="space-y-1">
              {entries.map((e) => (
                <Row key={e.rank} entry={e} kind={kind} own={!!me && e.user?.id === me.user?.id} />
              ))}
            </ol>
          )}
        </Tabs>
      </Tabs>
      <Link
        to="/bang-xep-hang"
        search={{
          ...(kind !== "elo" ? { loai: kind } : {}),
          ...(control !== "blitz" ? { the_thuc: control } : {}),
        }}
        className="mt-3 inline-block text-sm text-primary"
      >
        Xem bảng xếp hạng đầy đủ
      </Link>
    </Card>
  );
}
