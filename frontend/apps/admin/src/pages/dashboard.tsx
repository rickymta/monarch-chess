import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

// PLACEHOLDER mock data — replace with AdminStatsService once implemented.
const signups = [
  { day: "T2", value: 12 },
  { day: "T3", value: 19 },
  { day: "T4", value: 8 },
  { day: "T5", value: 25 },
  { day: "T6", value: 17 },
  { day: "T7", value: 30 },
  { day: "CN", value: 22 },
];
type Row = { id: number; user: string; action: string };
const recent: Row[] = [
  { id: 1, user: "mock_user_1", action: "Đăng ký (dữ liệu giả)" },
  { id: 2, user: "mock_user_2", action: "Vào hàng đợi (dữ liệu giả)" },
];
const col = createColumnHelper<Row>();
const columns = [
  col.accessor("user", { header: "Người dùng" }),
  col.accessor("action", { header: "Hoạt động" }),
];

export function DashboardPage() {
  const table = useReactTable({ data: recent, columns, getCoreRowModel: getCoreRowModel() });
  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-heading text-2xl text-primary">Dashboard</h1>
      <p className="text-xs text-muted-foreground">Dữ liệu giả (placeholder), chưa nối API.</p>
      <Card>
        <CardTitle>Đăng ký theo ngày (giả)</CardTitle>
        <div style={{ width: "100%", height: 220 }}>
          <ResponsiveContainer>
            <BarChart data={signups}>
              <XAxis dataKey="day" stroke="#c2b3a5" />
              <YAxis stroke="#c2b3a5" />
              <Tooltip />
              <Bar dataKey="value" fill="#e1be7a" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
      <Card>
        <CardTitle>Hoạt động gần đây (giả)</CardTitle>
        <Table>
          <TableHeader>
            {table.getHeaderGroups().map((hg) => (
              <TableRow key={hg.id}>
                {hg.headers.map((h) => (
                  <TableHead key={h.id}>
                    {flexRender(h.column.columnDef.header, h.getContext())}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.map((r) => (
              <TableRow key={r.id}>
                {r.getVisibleCells().map((c) => (
                  <TableCell key={c.id}>
                    {flexRender(c.column.columnDef.cell, c.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
