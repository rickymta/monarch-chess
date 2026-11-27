import { createConnectQueryKey, useMutation, useQuery } from "@connectrpc/connect-query";
import { AdminProgressionService, OutboxFilter, type OutboxRow } from "@monarch/api";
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
import { useClampPage } from "@/lib/use-clamp-page";

const PAGE_SIZE = 20;
/** Mirrors progression.maxAttempts: an unprocessed row at this count is "failed". */
const MAX_ATTEMPTS = 10;

const TABS = [
  { value: "failed", label: "Lỗi" },
  { value: "pending", label: "Đang chờ" },
  { value: "all", label: "Tất cả" },
] as const;

const FILTER_BY_TAB: Record<string, OutboxFilter> = {
  failed: OutboxFilter.FAILED,
  pending: OutboxFilter.PENDING,
  all: OutboxFilter.ALL,
};

const isFailed = (r: OutboxRow) => !r.processedAt && r.attempts >= MAX_ATTEMPTS;

export function ProgressionPage() {
  const [tab, setTab] = useState<string>("failed");
  const [page, setPage] = useState(1);
  const [retrying, setRetrying] = useState<OutboxRow>();
  const toast = useToast();
  const queryClient = useQueryClient();
  const retry = useMutation(AdminProgressionService.method.retryOutbox);

  const list = useQuery(AdminProgressionService.method.listOutbox, {
    page: { page, pageSize: PAGE_SIZE },
    filter: FILTER_BY_TAB[tab] ?? OutboxFilter.FAILED,
  });

  useClampPage(list.data?.rows.length, list.data?.page?.total, PAGE_SIZE, page, setPage);

  const confirm = async (reason: string) => {
    if (!retrying) return;
    await retry.mutateAsync({ gameId: retrying.gameId, kind: retrying.kind, reason });
    await queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({
        schema: AdminProgressionService.method.listOutbox,
        cardinality: undefined,
      }),
    });
    toast.show("Đã đưa dòng vào hàng đợi thử lại", "success");
  };

  const columns: ColumnDef<OutboxRow>[] = [
    {
      header: "Ván",
      cell: ({ row }) => (
        <Link
          to="/games/$id"
          params={{ id: row.original.gameId }}
          className="text-primary underline"
        >
          {row.original.gameId}
        </Link>
      ),
    },
    { header: "Loại", accessorKey: "kind" },
    { header: "Số lần thử", cell: ({ row }) => row.original.attempts },
    { header: "Lỗi cuối", cell: ({ row }) => row.original.lastError || "—" },
    { header: "Lần thử tới", cell: ({ row }) => formatDateTime(row.original.nextAttemptAt) },
    {
      header: "Thao tác",
      cell: ({ row }) =>
        isFailed(row.original) ? (
          <Button size="sm" variant="outline" onClick={() => setRetrying(row.original)}>
            Thử lại
          </Button>
        ) : null,
    },
  ];

  return (
    <div>
      <PageHeader title="Outbox tiến trình" />
      <Tabs
        tabs={TABS}
        value={tab}
        onValueChange={(v) => {
          setTab(v);
          setPage(1);
        }}
        aria-label="Lọc outbox"
      >
        {list.error && (
          <p role="alert" className="mb-3 text-sm text-destructive">
            {errorMessage(list.error)}
          </p>
        )}
        <DataTable
          columns={columns}
          data={list.data?.rows ?? []}
          page={page}
          pageSize={PAGE_SIZE}
          total={list.data?.page?.total ?? 0}
          onPageChange={setPage}
          loading={list.isLoading}
          empty="Không có dòng nào"
        />
      </Tabs>
      <ReasonDialog
        open={!!retrying}
        title="Thử lại dòng outbox"
        description={retrying ? `Ván ${retrying.gameId} — ${retrying.kind}` : undefined}
        confirmLabel="Xác nhận thử lại"
        requireReason={false}
        onClose={() => setRetrying(undefined)}
        onConfirm={confirm}
      />
    </div>
  );
}
