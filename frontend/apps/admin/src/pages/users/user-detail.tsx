import { useQuery } from "@connectrpc/connect-query";
import {
  AdminGameService,
  AdminUserService,
  RatingCategory,
  ReportReason,
  ReportStatus,
  type AdminUser,
  type GetUserResponse,
} from "@monarch/api";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { useState, type ReactNode } from "react";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Tabs } from "@/components/ui/tabs";
import { errorMessage } from "@/lib/errors";
import { formatDateTime, formatNumber } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { hasRole, RATING_CATEGORIES, Role, ROLE_LABEL } from "@/lib/role";
import { BanBadge } from "./ban-badge";
import { UserActions } from "./user-actions";

const TABS = [
  { value: "overview", label: "Tổng quan" },
  { value: "transactions", label: "Giao dịch điểm" },
  { value: "sessions", label: "Phiên đăng nhập" },
  { value: "reports", label: "Báo cáo" },
  { value: "bans", label: "Lịch sử khoá" },
  { value: "games", label: "Ván gần đây" },
] as const;

const REASON_LABEL: Record<number, string> = {
  [ReportReason.CHEATING]: "Gian lận",
  [ReportReason.ABUSE]: "Lăng mạ",
  [ReportReason.STALLING]: "Câu giờ",
  [ReportReason.OTHER]: "Khác",
};
const STATUS_LABEL: Record<number, string> = {
  [ReportStatus.OPEN]: "Đang chờ",
  [ReportStatus.RESOLVED]: "Đã xử lý",
  [ReportStatus.DISMISSED]: "Bỏ qua",
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Overview({ user }: { user: AdminUser }) {
  const rating = (c: RatingCategory) => user.ratings.find((r) => r.category === c);
  return (
    <Card>
      <dl className="grid grid-cols-2 gap-4 md:grid-cols-3">
        {RATING_CATEGORIES.map(([c, label]) => (
          <Field key={c} label={`Elo ${label}`}>
            {formatNumber(rating(c)?.rating)} ({rating(c)?.games ?? 0} ván)
          </Field>
        ))}
        <Field label="Cấp độ / XP">
          {user.level} / {formatNumber(user.xp)}
        </Field>
        <Field label="Điểm">{formatNumber(user.points)}</Field>
        <Field label="Email">
          {user.email} ({user.emailVerified ? "đã xác minh" : "chưa xác minh"})
        </Field>
        <Field label="Hoạt động lần cuối">{formatDateTime(user.lastSeenAt)}</Field>
        <Field label="Ngày tạo">{formatDateTime(user.createdAt)}</Field>
        {user.deletedAt && <Field label="Đã xoá lúc">{formatDateTime(user.deletedAt)}</Field>}
        {user.bannedUntil && <Field label="Lý do khoá">{user.banReason || "—"}</Field>}
      </dl>
    </Card>
  );
}

/** Simple non-paged list table for the (already bounded) profile sections. */
function Rows<T>({ columns, data, empty }: { columns: ColumnDef<T>[]; data: T[]; empty: string }) {
  return (
    <DataTable
      columns={columns}
      data={data}
      page={1}
      pageSize={Math.max(1, data.length)}
      total={data.length}
      onPageChange={() => {}}
      empty={empty}
      hidePager
    />
  );
}

function Games({ userId }: { userId: string }) {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const games = useQuery(AdminGameService.method.listGames, {
    userId,
    page: { page, pageSize: 10 },
  });
  const columns: ColumnDef<NonNullable<typeof games.data>["games"][number]>[] = [
    {
      header: "Mã phòng",
      cell: ({ row }) => (
        <Link to="/games/$id" params={{ id: row.original.id }} className="text-primary underline">
          {row.original.code || row.original.id.slice(0, 8)}
        </Link>
      ),
    },
    { header: "Trắng", cell: ({ row }) => row.original.white?.displayName },
    { header: "Đen", cell: ({ row }) => row.original.black?.displayName },
    { header: "Tạo lúc", cell: ({ row }) => formatDateTime(row.original.createdAt) },
  ];
  return (
    <>
      {games.error && (
        <p role="alert" className="mb-3 text-destructive">
          {errorMessage(games.error)}
        </p>
      )}
      <DataTable
        columns={columns}
        data={games.data?.games ?? []}
        page={page}
        pageSize={10}
        total={games.data?.page?.total ?? 0}
        onPageChange={setPage}
        loading={games.isLoading}
        empty="Chưa có ván nào"
        onRowClick={(g) => void navigate({ to: "/games/$id", params: { id: g.id } })}
      />
    </>
  );
}

function Panel({ tab, data }: { tab: string; data: GetUserResponse }) {
  const user = data.user!;
  switch (tab) {
    case "transactions":
      return (
        <Rows
          empty="Chưa có giao dịch"
          data={data.transactions}
          columns={[
            { header: "Thời điểm", cell: ({ row }) => formatDateTime(row.original.createdAt) },
            { header: "Thay đổi", cell: ({ row }) => formatNumber(row.original.delta) },
            { header: "Lý do", cell: ({ row }) => row.original.reason },
            { header: "Tham chiếu", cell: ({ row }) => row.original.ref || "—" },
          ]}
        />
      );
    case "sessions":
      return (
        <Rows
          empty="Chưa có phiên"
          data={data.sessions}
          columns={[
            { header: "IP", cell: ({ row }) => row.original.ip },
            { header: "Trình duyệt", cell: ({ row }) => row.original.userAgent },
            { header: "Bắt đầu", cell: ({ row }) => formatDateTime(row.original.createdAt) },
            {
              header: "Hoạt động cuối",
              cell: ({ row }) => formatDateTime(row.original.lastSeenAt),
            },
            {
              header: "Trạng thái",
              cell: ({ row }) => (row.original.revokedAt ? "Đã thu hồi" : "Còn hiệu lực"),
            },
          ]}
        />
      );
    case "reports":
      return (
        <Rows
          empty="Chưa bị báo cáo"
          data={data.reportsAgainst}
          columns={[
            { header: "Thời điểm", cell: ({ row }) => formatDateTime(row.original.createdAt) },
            { header: "Người báo cáo", cell: ({ row }) => row.original.reporter?.displayName },
            { header: "Lý do", cell: ({ row }) => REASON_LABEL[row.original.reason] },
            { header: "Chi tiết", cell: ({ row }) => row.original.details || "—" },
            { header: "Trạng thái", cell: ({ row }) => STATUS_LABEL[row.original.status] },
          ]}
        />
      );
    case "bans":
      return (
        <Rows
          empty="Chưa từng bị khoá"
          data={data.bans}
          columns={[
            { header: "Thời điểm", cell: ({ row }) => formatDateTime(row.original.createdAt) },
            { header: "Người khoá", cell: ({ row }) => row.original.bannedBy?.displayName },
            { header: "Lý do", cell: ({ row }) => row.original.reason },
            {
              header: "Đến",
              cell: ({ row }) =>
                row.original.permanent ? "Vĩnh viễn" : formatDateTime(row.original.until),
            },
            {
              header: "Mở khoá",
              cell: ({ row }) =>
                row.original.liftedAt
                  ? `${formatDateTime(row.original.liftedAt)} bởi ${row.original.liftedBy?.displayName ?? "—"}: ${row.original.liftReason}`
                  : "—",
            },
          ]}
        />
      );
    case "games":
      return <Games userId={user.user?.id ?? ""} />;
    default:
      return <Overview user={user} />;
  }
}

export function UserDetailPage() {
  const { role } = useAuth();
  const { id } = useParams({ strict: false }) as { id: string };
  const [tab, setTab] = useState<string>("overview");
  const query = useQuery(AdminUserService.method.getUser, { userId: id });
  const user = query.data?.user;

  if (query.error) {
    return (
      <p role="alert" className="text-destructive">
        {errorMessage(query.error)}
      </p>
    );
  }
  if (!user || !query.data) return <p className="text-muted-foreground">Đang tải…</p>;
  return (
    <div>
      <PageHeader
        title={user.user?.displayName ?? "Người dùng"}
        actions={<BanBadge user={user} />}
      />
      <p className="mb-4 text-sm text-muted-foreground">
        {user.email} · {ROLE_LABEL[user.user?.role ?? 0]}
      </p>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <UserActions user={user} />
        {hasRole(role, Role.ADMIN) && (
          <Link
            to="/audit"
            search={{ actor: user.user?.id }}
            className="text-sm text-primary underline"
          >
            Xem audit log
          </Link>
        )}
      </div>
      <Tabs tabs={TABS} value={tab} onValueChange={setTab} aria-label="Hồ sơ người dùng">
        <Panel tab={tab} data={query.data} />
      </Tabs>
    </div>
  );
}
