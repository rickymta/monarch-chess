import { toJson } from "@bufbuild/protobuf";
import { timestampFromDate, ValueSchema } from "@bufbuild/protobuf/wkt";
import { useQuery } from "@connectrpc/connect-query";
import { AdminAuditService, type AuditEntry } from "@monarch/api";
import { useSearch } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { useEffect, useState } from "react";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";

const PAGE_SIZE = 20;
const DEBOUNCE_MS = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Mirrors the audit.Action* constants of the backend.
const ACTIONS = [
  "user.ban",
  "user.unban",
  "user.revoke_sessions",
  "user.adjust_points",
  "user.reset_rating",
  "user.verify_email",
  "user.set_role",
  "game.abort",
  "game.annul",
  "report.resolve",
  "report.dismiss",
  "catalog.update",
  "settings.update",
  "system.maintenance",
  "system.banner",
  "progression.retry",
] as const;

/** Date inputs are read as Vietnam time; `to` covers the whole picked day. */
const startOfDayVn = (v: string) => (v ? new Date(`${v}T00:00:00+07:00`) : undefined);
const endOfDayVn = (v: string) => (v ? new Date(`${v}T23:59:59.999+07:00`) : undefined);
const valid = (d: Date | undefined) => (d && !Number.isNaN(d.getTime()) ? d : undefined);

const pretty = (v: AuditEntry["before"]) =>
  v ? JSON.stringify(toJson(ValueSchema, v), null, 2) : "—";

const makeColumns = (filterActor: (id: string) => void): ColumnDef<AuditEntry>[] => [
  { header: "Thời điểm", cell: ({ row }) => formatDateTime(row.original.createdAt) },
  {
    header: "Người làm",
    cell: ({ row }) => {
      const actor = row.original.actor;
      return actor ? (
        <button
          type="button"
          className="text-primary underline"
          onClick={() => filterActor(actor.id)}
        >
          {actor.displayName || actor.id}
        </button>
      ) : (
        "Hệ thống"
      );
    },
  },
  { header: "Action", cell: ({ row }) => row.original.action },
  {
    header: "Đối tượng",
    cell: ({ row }) => `${row.original.targetType} ${row.original.targetId}`.trim(),
  },
  { header: "Lý do", cell: ({ row }) => row.original.reason || "—" },
  { header: "IP", cell: ({ row }) => row.original.ip || "—" },
];

export function AuditPage() {
  const { actor: actorParam = "" } = useSearch({ strict: false }) as { actor?: string };
  const [text, setText] = useState({ actor: actorParam, targetType: "", targetId: "" });
  const [debounced, setDebounced] = useState(text);
  const [action, setAction] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<AuditEntry>();

  // Arriving from a profile link while already on the page changes the param, not the mount.
  useEffect(() => {
    if (actorParam) setText((t) => ({ ...t, actor: actorParam }));
  }, [actorParam]);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(text);
      setPage(1);
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [text]);

  const actorText = debounced.actor.trim();
  const actorBad = actorText !== "" && !UUID.test(actorText);
  const fromDate = valid(startOfDayVn(from));
  const toDate = valid(endOfDayVn(to));
  const rangeBad = !!fromDate && !!toDate && fromDate > toDate;

  const list = useQuery(
    AdminAuditService.method.listAuditLog,
    {
      page: { page, pageSize: PAGE_SIZE },
      actorId: actorBad ? "" : actorText,
      action,
      targetType: debounced.targetType.trim(),
      targetId: debounced.targetId.trim(),
      from: fromDate && timestampFromDate(fromDate),
      to: toDate && timestampFromDate(toDate),
    },
    { enabled: !rangeBad },
  );

  const columns = makeColumns((id) => setText((t) => ({ ...t, actor: id })));
  const set = (k: keyof typeof text) => (e: { target: { value: string } }) =>
    setText((t) => ({ ...t, [k]: e.target.value }));

  return (
    <div>
      <PageHeader title="Audit log" />
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <div>
          <Input
            aria-label="Id người làm"
            placeholder="Id người làm (UUID)"
            className="w-80"
            maxLength={36}
            value={text.actor}
            onChange={set("actor")}
          />
          {actorBad && <p className="mt-1 text-xs text-destructive">Id người làm phải là UUID</p>}
        </div>
        <Select
          aria-label="Lọc action"
          className="w-52"
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            setPage(1);
          }}
        >
          <option value="">Mọi action</option>
          {ACTIONS.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </Select>
        <Input
          aria-label="Loại đối tượng"
          placeholder="Loại đối tượng"
          className="w-40"
          maxLength={64}
          value={text.targetType}
          onChange={set("targetType")}
        />
        <Input
          aria-label="Id đối tượng"
          placeholder="Id đối tượng"
          className="w-56"
          maxLength={128}
          value={text.targetId}
          onChange={set("targetId")}
        />
        <label className="flex items-center gap-2 text-sm">
          Từ ngày (giờ Việt Nam)
          <Input
            type="date"
            className="w-40"
            aria-label="Từ ngày (giờ Việt Nam)"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          Đến ngày (giờ Việt Nam)
          <Input
            type="date"
            className="w-40"
            aria-label="Đến ngày (giờ Việt Nam)"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setPage(1);
            }}
          />
        </label>
      </div>
      {rangeBad && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          Ngày bắt đầu phải trước ngày kết thúc
        </p>
      )}
      {list.error && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {errorMessage(list.error)}
        </p>
      )}
      <DataTable
        columns={columns}
        data={list.data?.entries ?? []}
        page={page}
        pageSize={PAGE_SIZE}
        total={list.data?.page?.total ?? 0}
        onPageChange={setPage}
        loading={list.isLoading}
        empty="Không có bản ghi nào"
        onRowClick={setSelected}
      />
      <Dialog
        open={!!selected}
        size="lg"
        title="Chi tiết thay đổi"
        onClose={() => setSelected(undefined)}
      >
        {selected && (
          <div>
            <p className="mb-2 text-sm text-muted-foreground">
              {selected.action} — {selected.targetType} {selected.targetId}
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              <section>
                <h3 className="mb-1 text-sm font-medium">Trước</h3>
                <pre className="max-h-80 overflow-auto rounded bg-black/30 p-2 text-xs">
                  {pretty(selected.before)}
                </pre>
              </section>
              <section>
                <h3 className="mb-1 text-sm font-medium">Sau</h3>
                <pre className="max-h-80 overflow-auto rounded bg-black/30 p-2 text-xs">
                  {pretty(selected.after)}
                </pre>
              </section>
            </div>
            <div className="mt-4 flex justify-end">
              <Button variant="ghost" onClick={() => setSelected(undefined)}>
                Đóng
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
