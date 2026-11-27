import { useQuery } from "@connectrpc/connect-query";
import {
  AdminAuditService,
  AdminCatalogService,
  AdminChatService,
  AdminGameService,
  AdminProgressionService,
  AdminReportService,
  AdminSettingsService,
  AdminUserService,
  OutboxFilter,
  ReportStatus,
  SeasonService,
} from "@monarch/api";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { formatDate, formatNumber } from "@/lib/format";

const firstPage = { page: 1, pageSize: 1 };
const polling = { refetchInterval: 60_000, retry: false } as const;

function metric(query: { isError: boolean; isPending: boolean }, value: ReactNode) {
  if (query.isError) return "Lỗi tải dữ liệu";
  if (query.isPending) return "Đang tải…";
  return value ?? "—";
}

function Monitor({
  to,
  label,
  children,
}: {
  to:
    "/users" | "/games" | "/reports" | "/chat" | "/shop" | "/progression" | "/settings" | "/audit";
  label: string;
  children: ReactNode;
}) {
  return (
    <Link
      to={to}
      className="min-w-0 rounded-lg border bg-card p-4 hover:border-primary focus-visible:outline-primary"
    >
      <span className="block text-sm text-muted-foreground">{label}</span>
      <span className="mt-1 block font-semibold text-primary">{children}</span>
    </Link>
  );
}

export function OperationsOverview({ admin }: { admin: boolean }) {
  const users = useQuery(AdminUserService.method.listUsers, { page: firstPage }, polling);
  const bans = useQuery(
    AdminUserService.method.listUsers,
    { page: firstPage, bannedOnly: true },
    polling,
  );
  const games = useQuery(AdminGameService.method.listGames, { page: firstPage }, polling);
  const reports = useQuery(
    AdminReportService.method.listReports,
    { page: firstPage, status: ReportStatus.OPEN },
    polling,
  );
  const chat = useQuery(AdminChatService.method.listChatMessages, { page: firstPage }, polling);
  return (
    <section aria-labelledby="monitor-title">
      <h2 id="monitor-title" className="mb-3 font-heading text-lg text-primary">
        Giám sát và quản lý
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Monitor to="/users" label="Tài khoản người chơi">
          {metric(users, formatNumber(users.data?.page?.total))}
        </Monitor>
        <Monitor to="/games" label="Ván đấu đã ghi nhận">
          {metric(games, formatNumber(games.data?.page?.total))}
        </Monitor>
        <Monitor to="/reports" label="Báo cáo chờ xử lý">
          {metric(reports, formatNumber(reports.data?.page?.total))}
        </Monitor>
        <Monitor to="/chat" label="Tin nhắn trong nhật ký">
          {metric(chat, formatNumber(chat.data?.page?.total))}
        </Monitor>
        <Monitor to="/users" label="Tài khoản đang bị khoá">
          {metric(bans, formatNumber(bans.data?.page?.total))}
        </Monitor>
        {admin && <AdminMonitors />}
      </div>
    </section>
  );
}

function AdminMonitors() {
  const catalog = useQuery(AdminCatalogService.method.listItems, {}, polling);
  const sales = useQuery(AdminCatalogService.method.getSalesStats, {}, polling);
  const outbox = useQuery(
    AdminProgressionService.method.listOutbox,
    { page: firstPage, filter: OutboxFilter.FAILED },
    polling,
  );
  const audit = useQuery(AdminAuditService.method.listAuditLog, { page: firstPage }, polling);
  const season = useQuery(SeasonService.method.getCurrentSeason, {}, polling);
  const settings = useQuery(AdminSettingsService.method.getSettings, {}, polling);
  const active = season.data?.season;
  return (
    <>
      <Monitor to="/shop" label="Vật phẩm đang mở bán">
        {metric(catalog, formatNumber(catalog.data?.items.filter((item) => item.enabled).length))}
      </Monitor>
      <Monitor to="/shop" label="Lượt mua vật phẩm">
        {metric(
          sales,
          formatNumber(sales.data?.items.reduce((sum, item) => sum + item.purchases, 0)),
        )}
      </Monitor>
      <Monitor to="/progression" label="Tác vụ thưởng lỗi">
        {metric(outbox, formatNumber(outbox.data?.page?.total))}
      </Monitor>
      <Monitor to="/audit" label="Thao tác quản trị đã ghi nhận">
        {metric(audit, formatNumber(audit.data?.page?.total))}
      </Monitor>
      <Monitor to="/settings" label="Tham số cấu hình hệ thống">
        {metric(settings, formatNumber(settings.data?.settings.length))}
      </Monitor>
      <Monitor to="/settings" label="Mùa giải, mốc thưởng và rank">
        {metric(season, active ? `Đến ${formatDate(active.endsAt)}` : "Chưa có mùa đang diễn ra")}
      </Monitor>
    </>
  );
}
