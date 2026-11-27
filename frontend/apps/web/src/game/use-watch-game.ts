import { createClient, type Transport } from "@connectrpc/connect";
import { useTransport } from "@connectrpc/connect-query";
import { GameService } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { queryKeys } from "@/lib/query-keys";
import { useConnectionId, useGuestRealtime } from "@/realtime/realtime-provider";

/**
 * Per (game, connection) state. `tail` chains every Watch/Unwatch RPC for that key, so the
 * server always sees them in the order they were decided; `unwatchTimer` defers an unwatch so
 * an immediate re-watch (an effect re-run) can cancel it instead of sending both.
 */
type Entry = {
  tail: Promise<void>;
  watching: boolean;
  unwatchTimer?: ReturnType<typeof setTimeout>;
};

// Keyed by transport so separate apps (and tests) never share state.
const registries = new WeakMap<Transport, Map<string, Entry>>();

function registry(transport: Transport): Map<string, Entry> {
  let reg = registries.get(transport);
  if (!reg) registries.set(transport, (reg = new Map()));
  return reg;
}

/**
 * Registers this socket as a spectator of `gameId` while `enabled` (the viewer is not
 * seated and the game is ACTIVE). A reconnect brings a new connection id, so the game is
 * watched again, and `GetGame` is refreshed once registered to cover events missed before.
 * Failures are not surfaced: the next connection retries.
 *
 * An effect re-run for the same game and connection (StrictMode, Fast Refresh, `enabled`
 * flipping) must not leave the server unwatched: cleanup only schedules the unwatch, a re-run
 * cancels it, and any later watch is ordered after the previous unwatch.
 */
export function useWatchGame(gameId: string, enabled: boolean): void {
  useGuestRealtime(enabled);
  const transport = useTransport();
  const queryClient = useQueryClient();
  const connectionId = useConnectionId();
  useEffect(() => {
    if (!enabled || !connectionId) return;
    const client = createClient(GameService, transport);
    const reg = registry(transport);
    const key = `${gameId}:${connectionId}`;
    let entry = reg.get(key);
    if (!entry) reg.set(key, (entry = { tail: Promise.resolve(), watching: false }));
    const current = entry;
    if (current.unwatchTimer !== undefined) {
      clearTimeout(current.unwatchTimer);
      current.unwatchTimer = undefined;
    } else if (!current.watching) {
      current.watching = true;
      current.tail = current.tail.then(() =>
        client.watchGame({ gameId, connectionId }).then(
          () => {},
          () => {},
        ),
      );
    }
    let cancelled = false;
    void current.tail.then(() => {
      if (!cancelled) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.game(transport, gameId) });
      }
    });
    return () => {
      cancelled = true;
      current.unwatchTimer = setTimeout(() => {
        current.unwatchTimer = undefined;
        current.watching = false;
        const done = (current.tail = current.tail.then(() =>
          client.unwatchGame({ gameId, connectionId }).then(
            () => {},
            () => {},
          ),
        ));
        void done.then(() => {
          if (!current.watching && current.tail === done) reg.delete(key);
        });
      }, 0);
    };
  }, [enabled, connectionId, gameId, transport, queryClient]);
}
