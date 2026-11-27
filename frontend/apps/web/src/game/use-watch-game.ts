import { createClient } from "@connectrpc/connect";
import { useTransport } from "@connectrpc/connect-query";
import { GameService } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { queryKeys } from "@/lib/query-keys";
import { useConnectionId, useGuestRealtime } from "@/realtime/realtime-provider";

/** One registration per (game, connection); the unwatch is deferred so a re-run can cancel it. */
type Session = { ready: Promise<void>; unwatchTimer?: ReturnType<typeof setTimeout> };
const sessions = new Map<string, Session>();

/**
 * Registers this socket as a spectator of `gameId` while `enabled` (the viewer is not
 * seated and the game is ACTIVE). A reconnect brings a new connection id, so the game is
 * watched again, and `GetGame` is refreshed once registered to cover events missed before.
 * Failures are not surfaced: the next connection retries.
 *
 * An effect re-run for the same game and connection (StrictMode, Fast Refresh, `enabled`
 * flipping) must not leave the server unwatched, so cleanup only schedules the unwatch
 * and a re-run for the same key cancels it instead of watching twice.
 */
export function useWatchGame(gameId: string, enabled: boolean): void {
  useGuestRealtime(enabled);
  const transport = useTransport();
  const queryClient = useQueryClient();
  const connectionId = useConnectionId();
  useEffect(() => {
    if (!enabled || !connectionId) return;
    const client = createClient(GameService, transport);
    const key = `${gameId}:${connectionId}`;
    let session = sessions.get(key);
    if (session?.unwatchTimer !== undefined) {
      clearTimeout(session.unwatchTimer);
      session.unwatchTimer = undefined;
    } else if (!session) {
      session = {
        ready: client.watchGame({ gameId, connectionId }).then(
          () => {},
          () => {},
        ),
      };
      sessions.set(key, session);
    }
    const current = session;
    let cancelled = false;
    void current.ready.then(() => {
      if (!cancelled) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.game(transport, gameId) });
      }
    });
    return () => {
      cancelled = true;
      current.unwatchTimer = setTimeout(() => {
        sessions.delete(key);
        void current.ready.then(() => client.unwatchGame({ gameId, connectionId }).catch(() => {}));
      }, 0);
    };
  }, [enabled, connectionId, gameId, transport, queryClient]);
}
