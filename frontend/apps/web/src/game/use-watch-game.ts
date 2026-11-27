import { createClient } from "@connectrpc/connect";
import { useTransport } from "@connectrpc/connect-query";
import { GameService } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { queryKeys } from "@/lib/query-keys";
import { useConnectionId, useGuestRealtime } from "@/realtime/realtime-provider";

/**
 * Registers this socket as a spectator of `gameId` while `enabled` (the viewer is not
 * seated and the game is ACTIVE). A reconnect brings a new connection id, so the game is
 * watched again, and `GetGame` is refreshed once registered to cover events missed before.
 * Failures are not surfaced: the next connection retries.
 */
export function useWatchGame(gameId: string, enabled: boolean): void {
  useGuestRealtime(enabled);
  const transport = useTransport();
  const queryClient = useQueryClient();
  const connectionId = useConnectionId();
  useEffect(() => {
    if (!enabled || !connectionId) return;
    const client = createClient(GameService, transport);
    let cancelled = false;
    const watched = client.watchGame({ gameId, connectionId }).then(
      () => {
        if (!cancelled) {
          void queryClient.invalidateQueries({ queryKey: queryKeys.game(transport, gameId) });
        }
      },
      () => {},
    );
    return () => {
      cancelled = true;
      // Sent after the watch settles so the server never sees them out of order.
      void watched.then(() => client.unwatchGame({ gameId, connectionId }).catch(() => {}));
    };
  }, [enabled, connectionId, gameId, transport, queryClient]);
}
