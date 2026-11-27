import { useQuery } from "@connectrpc/connect-query";
import { AdminUserService, RatingCategory, type AdminUser } from "@monarch/api";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { useEffect, useState } from "react";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { errorMessage } from "@/lib/errors";
import { formatDate, formatNumber } from "@/lib/format";
import { Role, ROLE_LABEL } from "@/lib/role";
import { BanBadge } from "./ban-badge";

const PAGE_SIZE = 20;
const DEBOUNCE_MS = 300;

export const blitzRating = (u: AdminUser) =>
  u.ratings.find((r) => r.category === RatingCategory.BLITZ)?.rating;

const columns: ColumnDef<AdminUser>[] = [
  { header: "Tên", cell: ({ row }) => row.original.user?.displayName },
  { header: "Email", cell: ({ row }) => row.original.email },
  { header: "Vai trò", cell: ({ row }) => ROLE_LABEL[row.original.user?.role ?? 0] },
  { header: "Điểm", cell: ({ row }) => formatNumber(row.original.points) },
  { header: "Elo blitz", cell: ({ row }) => formatNumber(blitzRating(row.original)) },
  { header: "Trạng thái", cell: ({ row }) => <BanBadge user={row.original} /> },
  { header: "Ngày tạo", cell: ({ row }) => formatDate(row.original.createdAt) },
];

export function UsersPage() {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<Role>(Role.UNSPECIFIED);
  const [bannedOnly, setBannedOnly] = useState(false);
  const [deletedOnly, setDeletedOnly] = useState(false);
  const [page, setPage] = useState(1);

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(text.trim());
      setPage(1);
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [text]);

  const list = useQuery(AdminUserService.method.listUsers, {
    page: { page, pageSize: PAGE_SIZE },
    query,
    role,
    bannedOnly,
    deletedOnly,
  });

  return (
    <div>
      <PageHeader title="Người dùng" />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Input
          aria-label="Tìm người dùng"
          placeholder="Tìm theo tên hoặc email"
          className="max-w-xs"
          maxLength={64}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Select
          aria-label="Lọc vai trò"
          className="w-48"
          value={role}
          onChange={(e) => {
            setRole(Number(e.target.value) as Role);
            setPage(1);
          }}
        >
          <option value={Role.UNSPECIFIED}>Mọi vai trò</option>
          <option value={Role.PLAYER}>{ROLE_LABEL[Role.PLAYER]}</option>
          <option value={Role.MODERATOR}>{ROLE_LABEL[Role.MODERATOR]}</option>
          <option value={Role.ADMIN}>{ROLE_LABEL[Role.ADMIN]}</option>
        </Select>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={bannedOnly}
            onChange={(e) => {
              setBannedOnly(e.target.checked);
              setPage(1);
            }}
          />
          Chỉ người bị khoá
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={deletedOnly}
            onChange={(e) => {
              setDeletedOnly(e.target.checked);
              setPage(1);
            }}
          />
          Chỉ tài khoản đã xoá
        </label>
      </div>
      {list.data?.page && (
        <p className="mb-3 text-sm text-muted-foreground" aria-live="polite">
          {formatNumber(list.data.page.total)} tài khoản phù hợp
        </p>
      )}
      {list.error && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {errorMessage(list.error)}
        </p>
      )}
      <DataTable
        columns={columns}
        data={list.data?.users ?? []}
        page={page}
        pageSize={PAGE_SIZE}
        total={list.data?.page?.total ?? 0}
        onPageChange={setPage}
        loading={list.isLoading}
        empty="Không tìm thấy người dùng"
        onRowClick={(u) => void navigate({ to: "/users/$id", params: { id: u.user?.id ?? "" } })}
      />
    </div>
  );
}
