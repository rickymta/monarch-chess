import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { useQuery } from "@connectrpc/connect-query";
import { AdminStatsService, StatsMetric, type TimePoint } from "@monarch/api";
import { Link } from "@tanstack/react-router";
import { Activity, Flag, Settings2, Swords, UsersRound } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { hasRole, Role } from "@/lib/role";
import { useMemo, useState, type ReactElement } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { barCursor, chartTooltipProps } from "@/components/chart-tooltip";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { errorMessage } from "@/lib/errors";
import { formatDate, formatNumber } from "@/lib/format";
import { useAdminStats } from "@/realtime/use-admin-stats";
import { OperationsOverview } from "./operations-overview";

const RANGES = [7, 30, 90] as const;
const DAY_MS = 24 * 3600 * 1000;
const GOLD = "#e1be7a";
const MUTED = "#c2b3a5";
const TEAL = "#6fb7a8";

const VN_OFFSET_MS = 7 * 3600 * 1000;

/** Start (UTC instant) of the Vietnam calendar day containing `t`; Vietnam has no DST. */
export function vnDayStart(t: number): number {
  return Math.floor((t + VN_OFFSET_MS) / DAY_MS) * DAY_MS - VN_OFFSET_MS;
}

/**
 * Request window covering the last `days` Vietnam days, today included. Built from VN day
 * starts so it only changes at VN midnight (stable query keys; today's bucket appears then).
 */
function useRange(days: number) {
  const today = vnDayStart(Date.now());
  return useMemo(
    () => ({
      from: timestampFromDate(new Date(today - (days - 1) * DAY_MS)),
      to: timestampFromDate(new Date(today)),
    }),
    [days, today],
  );
}

function useSeries(metric: StatsMetric, range: ReturnType<typeof useRange>) {
  return useQuery(AdminStatsService.method.getTimeSeries, { metric, ...range });
}

export const toRows = (points: TimePoint[] | undefined) =>
  (points ?? []).map((p) => ({ day: formatDate(p.day), value: Number(p.value) }));

/** Joins two daily series by day (not by index); a day missing from one side counts as 0. */
export function mergeSeries(issued: TimePoint[] | undefined, spent: TimePoint[] | undefined) {
  const key = (p: TimePoint) => String(p.day?.seconds ?? 0n);
  const spentByDay = new Map((spent ?? []).map((p) => [key(p), Number(p.value)]));
  return (issued ?? []).map((p) => ({
    day: formatDate(p.day),
    issued: Number(p.value),
    spent: spentByDay.get(key(p)) ?? 0,
  }));
}

function StatCard({
  id,
  label,
  value,
  live,
  error,
}: {
  id: string;
  label: string;
  value?: number;
  live?: boolean;
  error?: string;
}) {
  return (
    <Card data-testid={id}>
      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>{label}</span>
        {live && (
          <span className="flex items-center gap-1 text-xs text-primary">
            <span className="size-2 rounded-full bg-primary" aria-hidden />
            Live
          </span>
        )}
      </div>
      {error ? (
        <p className="mt-2 text-sm text-destructive">{error}</p>
      ) : (
        <div className="mt-2 font-heading text-3xl text-primary">{formatNumber(value)}</div>
      )}
    </Card>
  );
}

function ChartCard({
  title,
  loading,
  error,
  children,
}: {
  title: string;
  loading: boolean;
  error: Error | null;
  children: ReactElement;
}) {
  return (
    <Card>
      <CardTitle>{title}</CardTitle>
      {error ? (
        <div className="py-16 text-center text-sm text-destructive">
          <p>Không tải được biểu đồ</p>
          <p>{errorMessage(error)}</p>
        </div>
      ) : loading ? (
        <p className="py-16 text-center text-sm text-muted-foreground">Đang tải…</p>
      ) : (
        <div style={{ width: "100%", height: 220 }}>
          <ResponsiveContainer>{children}</ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

const axis = { stroke: MUTED, fontSize: 12 };
const tick = (v: number) => formatNumber(v);
const tip = (v: unknown) => formatNumber(Number(v));

function BarCard({
  title,
  label,
  query,
}: {
  title: string;
  label: string;
  query: ReturnType<typeof useSeries>;
}) {
  const data = toRows(query.data?.points);
  return (
    <ChartCard title={title} loading={query.isPending} error={query.error}>
      <BarChart data={data}>
        <CartesianGrid stroke="#ffffff14" vertical={false} />
        <XAxis dataKey="day" {...axis} />
        <YAxis allowDecimals={false} tickFormatter={tick} {...axis} />
        <Tooltip formatter={tip} cursor={barCursor} {...chartTooltipProps} />
        <Bar dataKey="value" name={label} fill={GOLD} />
      </BarChart>
    </ChartCard>
  );
}

export function DashboardPage() {
  const { role } = useAuth();
  const { stats, live, error: statsError } = useAdminStats();
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const statsMsg = statsError ? errorMessage(statsError) : undefined;
  const range = useRange(days);
  const signups = useSeries(StatsMetric.SIGNUPS, range);
  const games = useSeries(StatsMetric.GAMES, range);
  const issued = useSeries(StatsMetric.POINTS_ISSUED, range);
  const spent = useSeries(StatsMetric.POINTS_SPENT, range);

  const points = mergeSeries(issued.data?.points, spent.data?.points);

  return (
    <div className="flex flex-col gap-4">
      <section className="relative overflow-hidden rounded-xl border border-primary/30 bg-gradient-to-br from-[#28362c] via-[#19251f] to-card p-6 sm:p-8">
        <Activity
          aria-hidden="true"
          className="pointer-events-none absolute right-6 top-4 size-28 text-primary/15"
        />
        <h1 className="relative font-heading text-3xl text-primary sm:text-4xl">
          Vận hành Monarch
        </h1>
        <p className="relative mt-2 text-sm text-foreground">
          {live
            ? "Đang nhận dữ liệu trực tiếp"
            : stats
              ? "Số liệu từ lần cập nhật gần nhất"
              : "Đang kết nối dữ liệu vận hành"}
        </p>
        <nav aria-label="Quản lý game" className="relative mt-5 flex flex-wrap gap-2">
          {[
            { to: "/users", label: "Người chơi", icon: UsersRound },
            { to: "/games", label: "Ván đấu", icon: Swords },
            { to: "/reports", label: "Báo cáo", icon: Flag },
            ...(hasRole(role, Role.ADMIN)
              ? ([{ to: "/settings", label: "Mốc thưởng, mùa và rank", icon: Settings2 }] as const)
              : []),
          ].map(({ to, label, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              className="inline-flex items-center gap-2 rounded-md border border-primary/35 bg-background/60 px-3 py-2 text-sm hover:border-primary"
            >
              <Icon aria-hidden="true" size={16} />
              {label}
            </Link>
          ))}
        </nav>
      </section>
      <PageHeader
        title="Dashboard"
        actions={
          <div className="flex gap-1" role="group" aria-label="Khoảng thời gian">
            {RANGES.map((n) => (
              <Button
                key={n}
                size="sm"
                variant={n === days ? "default" : "outline"}
                aria-pressed={n === days}
                onClick={() => setDays(n)}
              >
                {n} ngày
              </Button>
            ))}
          </div>
        }
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          id="stat-online"
          label="Đang online"
          value={stats?.onlineUsers}
          live={live}
          error={statsMsg}
        />
        <StatCard
          id="stat-games"
          label="Ván đang chơi"
          value={stats?.activeGames}
          live={live}
          error={statsMsg}
        />
        <StatCard
          id="stat-queue"
          label="Đang chờ ghép"
          value={stats?.queueLength}
          live={live}
          error={statsMsg}
        />
      </div>
      <OperationsOverview admin={hasRole(role, Role.ADMIN)} />
      <div className="grid gap-4 lg:grid-cols-2">
        <BarCard title="Đăng ký mới mỗi ngày" label="Đăng ký" query={signups} />
        <BarCard title="Ván mỗi ngày" label="Ván" query={games} />
        <div className="lg:col-span-2">
          <ChartCard
            title="Điểm phát ra và tiêu đi"
            loading={issued.isPending || spent.isPending}
            error={issued.error ?? spent.error}
          >
            <LineChart data={points}>
              <CartesianGrid stroke="#ffffff14" vertical={false} />
              <XAxis dataKey="day" {...axis} />
              <YAxis allowDecimals={false} tickFormatter={tick} {...axis} />
              <Tooltip formatter={tip} {...chartTooltipProps} />
              <Legend />
              <Line
                type="monotone"
                dataKey="issued"
                name="Điểm phát ra"
                stroke={GOLD}
                dot={false}
              />
              <Line type="monotone" dataKey="spent" name="Điểm tiêu đi" stroke={TEAL} dot={false} />
            </LineChart>
          </ChartCard>
        </div>
      </div>
    </div>
  );
}
