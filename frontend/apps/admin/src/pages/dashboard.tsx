import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { useQuery } from "@connectrpc/connect-query";
import { AdminStatsService, StatsMetric, type TimePoint } from "@monarch/api";
import { useMemo, useState, type ReactNode } from "react";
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
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { formatDate, formatNumber } from "@/lib/format";
import { useAdminStats } from "@/realtime/use-admin-stats";

const RANGES = [7, 30, 90] as const;
const DAY_MS = 24 * 3600 * 1000;
const GOLD = "#e1be7a";
const MUTED = "#c2b3a5";
const TEAL = "#6fb7a8";

/** Request window covering the last `days` Vietnam days, today included (the server floors to VN days). */
function useRange(days: number) {
  return useMemo(() => {
    const now = new Date();
    return {
      from: timestampFromDate(new Date(now.getTime() - (days - 1) * DAY_MS)),
      to: timestampFromDate(now),
    };
  }, [days]);
}

function useSeries(metric: StatsMetric, range: ReturnType<typeof useRange>) {
  return useQuery(AdminStatsService.method.getTimeSeries, { metric, ...range });
}

const toRows = (points: TimePoint[] | undefined) =>
  (points ?? []).map((p) => ({ day: formatDate(p.day), value: Number(p.value) }));

function StatCard({ id, label, value, live }: { id: string; label: string; value?: number; live?: boolean }) {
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
      <div className="mt-2 font-heading text-3xl text-primary">{formatNumber(value)}</div>
    </Card>
  );
}

function ChartCard({
  title,
  loading,
  failed,
  children,
}: {
  title: string;
  loading: boolean;
  failed: boolean;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardTitle>{title}</CardTitle>
      {failed ? (
        <p className="py-16 text-center text-sm text-destructive">Không tải được biểu đồ</p>
      ) : loading ? (
        <p className="py-16 text-center text-sm text-muted-foreground">Đang tải…</p>
      ) : (
        <div style={{ width: "100%", height: 220 }}>
          <ResponsiveContainer>{children as React.ReactElement}</ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

const axis = { stroke: MUTED, fontSize: 12 };

function BarCard({ title, label, query }: { title: string; label: string; query: ReturnType<typeof useSeries> }) {
  const data = toRows(query.data?.points);
  return (
    <ChartCard title={title} loading={query.isPending} failed={query.isError}>
      <BarChart data={data}>
        <CartesianGrid stroke="#ffffff14" vertical={false} />
        <XAxis dataKey="day" {...axis} />
        <YAxis allowDecimals={false} {...axis} />
        <Tooltip />
        <Bar dataKey="value" name={label} fill={GOLD} />
      </BarChart>
    </ChartCard>
  );
}

export function DashboardPage() {
  const { stats, live } = useAdminStats();
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const range = useRange(days);
  const signups = useSeries(StatsMetric.SIGNUPS, range);
  const games = useSeries(StatsMetric.GAMES, range);
  const issued = useSeries(StatsMetric.POINTS_ISSUED, range);
  const spent = useSeries(StatsMetric.POINTS_SPENT, range);

  const points = (issued.data?.points ?? []).map((p, i) => ({
    day: formatDate(p.day),
    issued: Number(p.value),
    spent: Number(spent.data?.points[i]?.value ?? 0),
  }));

  return (
    <div className="flex flex-col gap-4">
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
        <StatCard id="stat-online" label="Đang online" value={stats?.onlineUsers} live={live} />
        <StatCard id="stat-games" label="Ván đang chơi" value={stats?.activeGames} live={live} />
        <StatCard id="stat-queue" label="Đang chờ ghép" value={stats?.queueLength} live={live} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <BarCard title="Đăng ký mới mỗi ngày" label="Đăng ký" query={signups} />
        <BarCard title="Ván mỗi ngày" label="Ván" query={games} />
        <div className="lg:col-span-2">
          <ChartCard
            title="Điểm phát ra và tiêu đi"
            loading={issued.isPending || spent.isPending}
            failed={issued.isError || spent.isError}
          >
            <LineChart data={points}>
              <CartesianGrid stroke="#ffffff14" vertical={false} />
              <XAxis dataKey="day" {...axis} />
              <YAxis allowDecimals={false} {...axis} />
              <Tooltip />
              <Legend />
              <Line type="monotone" dataKey="issued" name="Điểm phát ra" stroke={GOLD} dot={false} />
              <Line type="monotone" dataKey="spent" name="Điểm tiêu đi" stroke={TEAL} dot={false} />
            </LineChart>
          </ChartCard>
        </div>
      </div>
    </div>
  );
}
