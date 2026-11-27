import { create } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import {
  createConnectQueryKey,
  useMutation,
  useQuery,
  useTransport,
} from "@connectrpc/connect-query";
import {
  AccountService,
  AuthService,
  GetMeResponseSchema,
  SeasonService,
  ShopService,
  type Me,
} from "@monarch/api";
import { keepPreviousData, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AVATARS, Avatar } from "@/components/avatar";
import { Pager, PAGE_SIZE } from "@/components/pager";
import { RankBadge } from "@/components/rank-badge";
import { RatingsList, categoryLabel } from "@/components/ratings-list";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

const REASONS: Record<string, string> = {
  game_win: "Thắng ván",
  purchase: "Mua vật phẩm",
  admin_adjust: "Quản trị viên điều chỉnh",
  annul: "Thu hồi do ván bị hủy",
};

const pad = (n: number) => String(n).padStart(2, "0");
const dayMonth = (d: Date) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
const fullDate = (d: Date) => `${dayMonth(d)}/${d.getFullYear()}`;

function EditCard({ me }: { me: Me }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const transport = useTransport();
  const [name, setName] = useState(me.user?.displayName ?? "");
  const [avatar, setAvatar] = useState(me.user?.avatar || "pawn");
  const save = useMutation(AccountService.method.updateProfile, {
    onSuccess: (res) => {
      if (res.me) {
        queryClient.setQueryData(
          createConnectQueryKey({
            schema: AccountService.method.getMe,
            input: {},
            transport,
            cardinality: "finite",
          }),
          create(GetMeResponseSchema, { me: res.me }),
        );
      }
      toast.show("Đã lưu hồ sơ", "success");
    },
    onError: (e) => toast.show(errorMessage(e), "error"),
  });
  const valid = name.trim().length > 0;
  return (
    <Card>
      <CardTitle>Hồ sơ</CardTitle>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) save.mutate({ displayName: name.trim(), avatar });
        }}
      >
        <div>
          <label htmlFor="display-name" className="mb-1 block text-sm text-muted-foreground">
            Tên hiển thị
          </label>
          <Input
            id="display-name"
            value={name}
            maxLength={64}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div>
          <div className="mb-1 text-sm text-muted-foreground">Ảnh đại diện</div>
          <div role="radiogroup" aria-label="Ảnh đại diện" className="flex flex-wrap gap-2">
            {AVATARS.map((a) => (
              <button
                key={a.value}
                type="button"
                role="radio"
                aria-checked={avatar === a.value}
                aria-label={a.label}
                title={a.label}
                onClick={() => setAvatar(a.value)}
                className={cn(
                  "rounded-full border-2 p-0.5",
                  avatar === a.value ? "border-primary" : "border-transparent",
                )}
              >
                <Avatar value={a.value} size={44} />
              </button>
            ))}
          </div>
        </div>
        <Button type="submit" disabled={!valid || save.isPending}>
          Lưu hồ sơ
        </Button>
      </form>
      <p className="mt-4 text-sm">
        <span className="text-muted-foreground">Email: </span>
        <span>{me.email}</span>{" "}
        <span className={me.emailVerified ? "text-primary" : "text-destructive"}>
          {me.emailVerified ? "(đã xác minh)" : "(chưa xác minh)"}
        </span>
      </p>
    </Card>
  );
}

function ProgressCard({ me }: { me: Me }) {
  const p = me.progress;
  const into = Number(p?.xpIntoLevel ?? 0n);
  const need = Number(p?.xpForNextLevel ?? 0n);
  const pct = need > 0 ? Math.min(100, Math.round((into / need) * 100)) : 0;
  return (
    <Card>
      <CardTitle>Cấp độ và điểm</CardTitle>
      <div className="flex items-baseline justify-between">
        <span className="text-lg font-semibold">Cấp độ {p?.level ?? 1}</span>
        <span className="text-sm text-muted-foreground">Điểm: {me.points.toString()}</span>
      </div>
      <div
        role="progressbar"
        aria-label="Kinh nghiệm"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="mt-2 h-2 overflow-hidden rounded-full bg-background"
      >
        <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {into}/{need} XP
      </p>
    </Card>
  );
}

function SeasonCard({ me }: { me: Me }) {
  const q = useQuery(SeasonService.method.getCurrentSeason, {});
  const s = q.data?.season;
  return (
    <Card>
      <CardTitle>Hạng mùa</CardTitle>
      {s?.startsAt && s.endsAt && (
        <p className="mb-2 text-sm text-muted-foreground">
          Mùa {s.id}: {dayMonth(timestampDate(s.startsAt))} – {dayMonth(timestampDate(s.endsAt))}
        </p>
      )}
      {me.seasonRanks.length === 0 ? (
        <p className="text-sm text-muted-foreground">Chưa có hạng trong mùa này.</p>
      ) : (
        <ul className="space-y-1">
          {me.seasonRanks.map((r) => (
            <li key={r.category} className="flex items-center justify-between">
              <span>{categoryLabel(r.category)}</span>
              <RankBadge rank={r} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function SessionsCard() {
  const toast = useToast();
  const q = useQuery(AuthService.method.listSessions, {});
  const revoke = useMutation(AuthService.method.revokeSession, {
    onSuccess: () => void q.refetch(),
    onError: (e) => toast.show(errorMessage(e), "error"),
  });
  return (
    <Card>
      <CardTitle>Phiên đăng nhập</CardTitle>
      {q.error && <p role="alert">{errorMessage(q.error)}</p>}
      {q.isPending && <p className="text-sm text-muted-foreground">Đang tải…</p>}
      <ul className="space-y-2">
        {q.data?.sessions.map((s) => (
          <li key={s.id} className="flex items-center gap-3 rounded-md border p-2 text-sm">
            <div className="min-w-0 flex-1">
              <div className="truncate" title={s.userAgent}>
                {s.userAgent || "Không rõ thiết bị"}
              </div>
              <div className="text-xs text-muted-foreground">
                {s.ip}
                {s.lastSeenAt && ` · ${fullDate(timestampDate(s.lastSeenAt))}`}
              </div>
            </div>
            {s.current ? (
              <span className="font-semibold text-primary">Phiên này</span>
            ) : (
              <Button
                variant="outline"
                size="sm"
                disabled={revoke.isPending}
                onClick={() => revoke.mutate({ sessionId: s.id })}
              >
                Thu hồi
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function PointHistoryCard() {
  const [page, setPage] = useState(1);
  const q = useQuery(
    ShopService.method.getPointHistory,
    { page: { page, pageSize: PAGE_SIZE } },
    { placeholderData: keepPreviousData },
  );
  const rows = q.data?.transactions ?? [];
  return (
    <Card>
      <CardTitle>Lịch sử điểm</CardTitle>
      {q.error ? (
        <p role="alert">{errorMessage(q.error)}</p>
      ) : q.isPending ? (
        <p className="text-sm text-muted-foreground">Đang tải…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Chưa có giao dịch nào.</p>
      ) : (
        <ul className="divide-y">
          {rows.map((t) => (
            <li key={t.id} className="flex items-center gap-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{REASONS[t.reason] ?? t.reason}</span>
              {t.createdAt && (
                <time className="text-xs text-muted-foreground">
                  {fullDate(timestampDate(t.createdAt))}
                </time>
              )}
              <span
                className={cn(
                  "min-w-14 text-right font-semibold",
                  t.delta < 0n ? "text-destructive" : "text-primary",
                )}
              >
                {t.delta > 0n ? "+" : ""}
                {t.delta.toString()}
              </span>
            </li>
          ))}
        </ul>
      )}
      <Pager page={page} total={q.data?.page?.total ?? 0} onChange={setPage} />
    </Card>
  );
}

export function ProfilePage() {
  const { me } = useMe();
  if (!me) return <p className="text-muted-foreground">Đang tải…</p>;
  return (
    <div className="mx-auto grid max-w-3xl gap-4">
      {/* Remount on identity change so the form starts from the saved values. */}
      <EditCard key={`${me.user?.displayName}|${me.user?.avatar}`} me={me} />
      <ProgressCard me={me} />
      <Card>
        <CardTitle>Elo</CardTitle>
        <RatingsList ratings={me.ratings} />
      </Card>
      <SeasonCard me={me} />
      <SessionsCard />
      <PointHistoryCard />
    </div>
  );
}
