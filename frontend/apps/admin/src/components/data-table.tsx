import { flexRender, getCoreRowModel, useReactTable, type ColumnDef } from "@tanstack/react-table";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type Props<T> = {
  columns: ColumnDef<T, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  data: T[];
  /** 1-based current page. */
  page: number;
  pageSize: number;
  /** Total rows on the server, across all pages. */
  total: number;
  onPageChange: (page: number) => void;
  loading?: boolean;
  empty?: string;
  /** Makes each row clickable when set. */
  onRowClick?: (row: T) => void;
  /** Hides the pager, for lists that are already bounded. */
  hidePager?: boolean;
};

const INTERACTIVE = "a,button,input,select,textarea,label";

/** Table with server-side pagination ("Trang x / y"); the caller fetches each page. */
export function DataTable<T>({
  columns,
  data,
  page,
  pageSize,
  total,
  onPageChange,
  loading,
  empty = "Không có dữ liệu",
  onRowClick,
  hidePager,
}: Props<T>) {
  const table = useReactTable({ columns, data, getCoreRowModel: getCoreRowModel() });
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div>
      <Table>
        <TableHeader>
          {table.getHeaderGroups().map((g) => (
            <TableRow key={g.id}>
              {g.headers.map((h) => (
                <TableHead key={h.id}>
                  {h.isPlaceholder ? null : flexRender(h.column.columnDef.header, h.getContext())}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows.map((row) => (
            <TableRow
              key={row.id}
              className={
                onRowClick ? "cursor-pointer hover:bg-white/5 focus-visible:bg-white/5" : undefined
              }
              tabIndex={onRowClick ? 0 : undefined}
              onClick={
                onRowClick
                  ? (e) => {
                      if (!(e.target as HTMLElement).closest(INTERACTIVE)) onRowClick(row.original);
                    }
                  : undefined
              }
              onKeyDown={
                onRowClick
                  ? (e) => {
                      if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) {
                        e.preventDefault();
                        onRowClick(row.original);
                      }
                    }
                  : undefined
              }
            >
              {row.getVisibleCells().map((c) => (
                <TableCell key={c.id}>
                  {flexRender(c.column.columnDef.cell, c.getContext())}
                </TableCell>
              ))}
            </TableRow>
          ))}
          {data.length === 0 && (
            <TableRow>
              <TableCell
                colSpan={columns.length}
                className="py-8 text-center text-muted-foreground"
              >
                {loading ? "Đang tải…" : empty}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      {!hidePager && (
        <div className="mt-3 flex items-center justify-end gap-3 text-sm">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
          >
            Trang trước
          </Button>
          <span>
            Trang {page} / {pages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= pages}
            onClick={() => onPageChange(page + 1)}
          >
            Trang sau
          </Button>
        </div>
      )}
    </div>
  );
}
