import { create } from "@bufbuild/protobuf";
import { useQuery, useTransport } from "@connectrpc/connect-query";
import { AdminStatsSchema, AdminStatsService, type AdminStats } from "@monarch/api";
import { useEffect, useState } from "react";
import { connectAdminSocket } from "./admin-socket";

/**
 * Live dashboard numbers: loaded once through GetDashboard, then replaced by every
 * AdminStats frame. `live` is false while the socket is down (numbers may be stale).
 */
export function useAdminStats(): {
  stats: AdminStats | undefined;
  live: boolean;
  error: Error | null;
} {
  const transport = useTransport();
  const query = useQuery(AdminStatsService.method.getDashboard, {});
  const [pushed, setPushed] = useState<AdminStats>();
  const [live, setLive] = useState(false);

  useEffect(() => connectAdminSocket(transport, setPushed, setLive), [transport]);

  const stats =
    pushed ??
    (query.data
      ? create(AdminStatsSchema, {
          onlineUsers: query.data.onlineUsers,
          activeGames: query.data.activeGames,
          queueLength: query.data.queueLength,
        })
      : undefined);
  return { stats, live, error: stats ? null : query.error };
}
