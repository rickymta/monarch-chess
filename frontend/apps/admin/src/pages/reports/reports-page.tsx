import { useMutation, useQuery, createConnectQueryKey } from "@connectrpc/connect-query";
import { AdminReportService, ReportReason, ReportStatus, type Report } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { useState } from "react";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { ReasonDialog } from "@/components/reason-dialog";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Tabs } from "@/components/ui/tabs";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { useClampPage } from "@/lib/use-clamp-page";
import { BanDialog } from "@/pages/users/ban-dialog";
import { canActOn } from "@/lib/role";

const PAGE_SIZE = 20;
const MAX_NOTE = 1000;

const TABS = [
  { value: "open", label: "Đang mở" },
  { value: "resolved", label: "Đã xử lý" },
  { value: "dismissed", label: "Đã bỏ qua" },
] as const;

const STATUS_BY_TAB: Record<string, ReportStatus> = {
  open: ReportStatus.OPEN,
  resolved: ReportStatus.RESOLVED,
  dismissed: ReportStatus.DISMISSED,
};

const REASON_LABEL: Record<number, string> = {
  [ReportReason.CHEATING]: "Gian lận",
  [ReportReason.ABUSE]: "Lăng mạ",
  [ReportReason.STALLING]: "Câu giờ",
  [ReportReason.OTHER]: "Khác",
};

type Action = { kind: "resolve" | "dismiss"; report: Report };

export function ReportsPage() {
  const [tab, setTab] = useState<string>("open");
  const [page, setPage] = useState(1);
  const [action, setAction] = useState<Action>();
  const [banning, setBanning] = useState<Report>();
  const { role, me } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const resolve = useMutation(AdminReportService.method.resolveReport);
  const dismiss = useMutation(AdminReportService.method.dismissReport);

  const list = useQuery(AdminReportService.method.listReports, {
    page: { page, pageSize: PAGE_SIZE },
    status: STATUS_BY_TAB[tab] ?? ReportStatus.OPEN,
  });

  useClampPage(list.data?.reports.length, list.data?.page?.total, PAGE_SIZE, page, setPage);

  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({
        schema: AdminReportService.method.listReports,
        cardinality: undefined,
      }),
    });

  const confirm = async (note: string) => {
    if (!action) return;
    const reportId = action.report.id;
    if (action.kind === "resolve") await resolve.mutateAsync({ reportId, note });
    else await dismiss.mutateAsync({ reportId, note });
    await refresh();
    toast.show(action.kind === "resolve" ? "Đã đánh dấu đã xử lý" : "Đã bỏ qua báo cáo", "success");
  };

  const columns: ColumnDef<Report>[] = [
    { header: "Người báo cáo", cell: ({ row }) => row.original.reporter?.displayName ?? "—" },
    {
      header: "Người bị báo cáo",
      cell: ({ row }) =>
        row.original.target ? (
          <Link
            to="/users/$id"
            params={{ id: row.original.target.id }}
            className="text-primary underline"
          >
            {row.original.target.displayName || row.original.target.id}
          </Link>
        ) : (
          "—"
        ),
    },
    { header: "Lý do", cell: ({ row }) => REASON_LABEL[row.original.reason] ?? "—" },
    {
      header: "Chi tiết",
      cell: ({ row }) =>
        row.original.chatBody ? (
          <>
            {row.original.details || "—"}
            <blockquote className="mt-1 whitespace-pre-wrap break-words border-l-2 pl-2 text-xs text-muted-foreground">
              Tin nhắn bị báo cáo: “{row.original.chatBody}”
            </blockquote>
          </>
        ) : (
          row.original.details || "—"
        ),
    },
    {
      header: "Ván",
      cell: ({ row }) =>
        row.original.gameId ? (
          <Link
            to="/games/$id"
            params={{ id: row.original.gameId }}
            className="text-primary underline"
          >
            Xem ván
          </Link>
        ) : (
          "—"
        ),
    },
    { header: "Thời điểm", cell: ({ row }) => formatDateTime(row.original.createdAt) },
    ...(tab === "open"
      ? [
          {
            header: "Thao tác",
            cell: ({ row }) => (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  onClick={() => setAction({ kind: "resolve", report: row.original })}
                >
                  Đã xử lý
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setAction({ kind: "dismiss", report: row.original })}
                >
                  Bỏ qua
                </Button>
                {row.original.target &&
                  canActOn(role, me?.user?.id, {
                    id: row.original.target.id,
                    role: row.original.target.role,
                  }) && (
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => setBanning(row.original)}
                    >
                      Khoá người này
                    </Button>
                  )}
              </div>
            ),
          } satisfies ColumnDef<Report>,
        ]
      : [
          {
            header: "Ghi chú",
            cell: ({ row }) => row.original.note || "—",
          } satisfies ColumnDef<Report>,
          {
            header: "Xử lý bởi",
            cell: ({ row }) => row.original.handledBy?.displayName ?? "—",
          } satisfies ColumnDef<Report>,
        ]),
  ];

  const resolving = action?.kind === "resolve";

  return (
    <div>
      <PageHeader title="Báo cáo" />
      <Tabs
        tabs={TABS}
        value={tab}
        onValueChange={(v) => {
          setTab(v);
          setPage(1);
        }}
        aria-label="Trạng thái báo cáo"
      >
        {list.error && (
          <p role="alert" className="mb-3 text-sm text-destructive">
            {errorMessage(list.error)}
          </p>
        )}
        <DataTable
          columns={columns}
          data={list.data?.reports ?? []}
          page={page}
          pageSize={PAGE_SIZE}
          total={list.data?.page?.total ?? 0}
          onPageChange={setPage}
          loading={list.isLoading}
          empty="Không có báo cáo nào"
        />
      </Tabs>
      <ReasonDialog
        open={!!action}
        title={resolving ? "Đánh dấu đã xử lý" : "Bỏ qua báo cáo"}
        description={
          action ? `Báo cáo về ${action.report.target?.displayName ?? "người chơi"}` : undefined
        }
        confirmLabel={resolving ? "Xác nhận đã xử lý" : "Xác nhận bỏ qua"}
        requireReason={false}
        label="Ghi chú"
        maxLength={MAX_NOTE}
        onClose={() => setAction(undefined)}
        onConfirm={confirm}
      />
      {banning?.target && (
        <BanDialog
          user={banning.target}
          open
          onOpenChange={(o) => {
            if (!o) setBanning(undefined);
          }}
          onBanned={() => void refresh()}
        />
      )}
    </div>
  );
}
