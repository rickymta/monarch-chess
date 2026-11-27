import { useQuery } from "@connectrpc/connect-query";
import { create } from "@bufbuild/protobuf";
import {
  LeaderboardKind,
  LeaderboardService,
  RatingCategory,
  SeasonRankSchema,
  type LeaderboardEntry,
} from "@monarch/api";
import { Link } from "@tanstack/react-router";
import { Avatar } from "@/components/avatar";
import { Pager } from "@/components/pager";
import { RankBadge } from "@/components/rank-badge";
import { Card } from "@/components/ui/card";
import { Tabs } from "@/components/ui/tabs";
import { useMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

export const LEADERBOARD_PAGE_SIZE = 50;
/** Only the top 100 are ranked. */
export const LEADERBOARD_MAX = 100;
const LAST_PAGE = Math.ceil(LEADERBOARD_MAX / LEADERBOARD_PAGE_SIZE);

export type LeaderboardSearch = {
  loai?: "elo" | "mua";
  the_thuc?: "bullet" | "blitz" | "rapid";
  trang?: number;
};

const KINDS = ["elo", "mua"] as const;
const CONTROLS = ["bullet", "blitz", "rapid"] as const;
const KIND_OPTIONS = [
  { value: "elo", label: "Elo" },
  { value: "mua", label: "Rank mùa" },
] as const;
const CONTROL_OPTIONS = [
  { value: "bullet", label: "Bullet" },
  { value: "blitz", label: "Blitz" },
  { value: "rapid", label: "Rapid" },
] as const;
const CATEGORY = {
  bullet: RatingCategory.BULLET,
  blitz: RatingCategory.BLITZ,
  rapid: RatingCategory.RAPID,
} as const;

/** Keeps only valid, non-default values so the URL stays short. */
export function validateLeaderboardSearch(s: Record<string, unknown>): LeaderboardSearch {
  const out: LeaderboardSearch = {};
  const kind = KINDS.find((k) => k === s.loai);
  if (kind && kind !== "elo") out.loai = kind;
  const control = CONTROLS.find((c) => c === s.the_thuc);
  if (control && control !== "blitz") out.the_thuc = control;
  const page = Number(s.trang);
  if (Number.isInteger(page) && page > 1) out.trang = Math.min(page, LAST_PAGE);
  return out;
}

function Row({ entry, kind, own }: { entry: LeaderboardEntry; kind: "elo" | "mua"; own: boolean }) {
  const user = entry.user;
  return (
    <tr aria-current={own ? "true" : undefined} className={cn("border-t", own && "bg-primary/10")}>
      <td className="w-12 py-2 pr-2 text-center font-semibold">{entry.rank}</td>
      <td className="py-2">
        <Link
          to="/nguoi-choi/$id"
          params={{ id: user?.id ?? "" }}
          className="flex items-center gap-2 hover:text-primary"
        >
          <Avatar value={user?.avatar ?? ""} size={28} />
          <span className="truncate">{user?.displayName}</span>
        </Link>
      </td>
      <td className="py-2 text-right">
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
      </td>
      <td className="py-2 pl-3 text-right text-sm text-muted-foreground">{entry.games} ván</td>
    </tr>
  );
}

export function LeaderboardPage({
  search,
  onSearch,
}: {
  search: LeaderboardSearch;
  onSearch: (next: LeaderboardSearch) => void;
}) {
  const { me } = useMe();
  const kind = search.loai ?? "elo";
  const control = search.the_thuc ?? "blitz";
  const page = search.trang ?? 1;
  const q = useQuery(LeaderboardService.method.getLeaderboard, {
    category: CATEGORY[control],
    kind: kind === "elo" ? LeaderboardKind.ELO : LeaderboardKind.SEASON_RANK,
    page: { page, pageSize: LEADERBOARD_PAGE_SIZE },
  });
  const entries = q.data?.entries ?? [];
  // Whatever the server counts, only the top 100 are ranked.
  const total = Math.min(q.data?.page?.total ?? 0, LEADERBOARD_MAX);
  return (
    <div className="space-y-4">
      <h1 className="font-heading text-xl text-primary">Bảng xếp hạng</h1>
      <Tabs
        label="Loại bảng xếp hạng"
        value={kind}
        options={[...KIND_OPTIONS]}
        onChange={(loai) => onSearch({ ...search, loai, trang: undefined })}
      >
        <Tabs
          label="Thể thức"
          value={control}
          options={[...CONTROL_OPTIONS]}
          onChange={(the_thuc) => onSearch({ ...search, the_thuc, trang: undefined })}
        >
          {q.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(q.error)}
            </p>
          ) : q.isLoading ? (
            <p role="status" className="text-sm text-muted-foreground">
              Đang tải bảng xếp hạng
            </p>
          ) : entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {kind === "elo"
                ? "Chưa có ai đủ điều kiện. Cần ít nhất 10 ván tính Elo trong 30 ngày."
                : "Mùa này chưa có ván xếp hạng nào."}
            </p>
          ) : (
            <Card className="p-3">
              <table className="w-full">
                <caption className="sr-only">Bảng xếp hạng</caption>
                <thead className="sr-only">
                  <tr>
                    <th>Hạng</th>
                    <th>Người chơi</th>
                    <th>{kind === "elo" ? "Elo" : "Rank"}</th>
                    <th>Số ván</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e) => (
                    <Row
                      key={e.rank}
                      entry={e}
                      kind={kind}
                      own={!!me && e.user?.id === me.user?.id}
                    />
                  ))}
                </tbody>
              </table>
            </Card>
          )}
          <Pager
            page={page}
            total={total}
            pageSize={LEADERBOARD_PAGE_SIZE}
            onChange={(trang) => onSearch({ ...search, trang: trang > 1 ? trang : undefined })}
          />
        </Tabs>
      </Tabs>
    </div>
  );
}
