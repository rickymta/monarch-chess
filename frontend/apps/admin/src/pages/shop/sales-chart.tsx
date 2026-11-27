import { useQuery } from "@connectrpc/connect-query";
import { AdminCatalogService } from "@monarch/api";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { barCursor, chartTooltipProps } from "@/components/chart-tooltip";
import { Card, CardTitle } from "@/components/ui/card";
import { errorMessage } from "@/lib/errors";
import { formatNumber } from "@/lib/format";

const GOLD = "#e1be7a";
const MUTED = "#c2b3a5";
const axis = { stroke: MUTED, fontSize: 12 };

/** Points spent per item (bar chart). */
export function SalesChart() {
  const stats = useQuery(AdminCatalogService.method.getSalesStats, {});
  const data = (stats.data?.items ?? []).map((i) => ({
    name: i.name || i.itemId,
    points: Number(i.pointsSpent),
    purchases: i.purchases,
  }));
  return (
    <Card className="self-start">
      <CardTitle>Doanh số theo điểm</CardTitle>
      {stats.error ? (
        <p className="py-16 text-center text-sm text-destructive">{errorMessage(stats.error)}</p>
      ) : stats.isPending ? (
        <p className="py-16 text-center text-sm text-muted-foreground">Đang tải…</p>
      ) : data.length === 0 ? (
        <p className="py-16 text-center text-sm text-muted-foreground">Chưa có giao dịch</p>
      ) : (
        <div style={{ width: "100%", height: 260 }}>
          <ResponsiveContainer>
            <BarChart data={data}>
              <CartesianGrid stroke="#ffffff14" vertical={false} />
              <XAxis dataKey="name" {...axis} />
              <YAxis
                allowDecimals={false}
                tickFormatter={(v: number) => formatNumber(v)}
                {...axis}
              />
              <Tooltip
                cursor={barCursor}
                {...chartTooltipProps}
                formatter={(
                  v: unknown,
                  _n: unknown,
                  item: { payload?: { purchases?: number } },
                ) => [
                  `${formatNumber(Number(v))} (${formatNumber(item.payload?.purchases ?? 0)} lượt mua)`,
                  "Điểm đã tiêu",
                ]}
              />
              <Bar dataKey="points" name="Điểm đã tiêu" fill={GOLD} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}
