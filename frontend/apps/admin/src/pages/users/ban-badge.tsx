import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { AdminUser } from "@monarch/api";
import { Badge } from "@/components/ui/badge";
import { formatDateTime } from "@/lib/format";

/** The server reports a permanent ban as a deadline in year 9999. */
const PERMANENT_YEAR = 9999;

export const isBanned = (u: AdminUser) => u.bannedUntil !== undefined;

export const isDeleted = (u: AdminUser) => u.deletedAt !== undefined;

/** Account status: soft-deleted wins over ban state. */
export function BanBadge({ user }: { user: AdminUser }) {
  if (user.deletedAt) return <Badge tone="danger">Đã xoá</Badge>;
  if (!user.bannedUntil) return <Badge>Bình thường</Badge>;
  if (timestampDate(user.bannedUntil).getUTCFullYear() >= PERMANENT_YEAR) {
    return <Badge tone="danger">Vĩnh viễn</Badge>;
  }
  return <Badge tone="danger">Bị khoá đến {formatDateTime(user.bannedUntil)}</Badge>;
}
