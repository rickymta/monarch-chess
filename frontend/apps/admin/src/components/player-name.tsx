import type { UserSummary } from "@monarch/api";
import { Badge } from "@/components/ui/badge";

/** A player's real name, labelled when the account is soft-deleted. */
export function PlayerName({ user }: { user?: UserSummary }) {
  if (!user) return <>—</>;
  return (
    <>
      {user.displayName}
      {user.deleted && (
        <>
          {" "}
          <Badge tone="danger">Đã xoá</Badge>
        </>
      )}
    </>
  );
}
