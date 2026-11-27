import { timestampMs } from "@bufbuild/protobuf/wkt";
import { useTransport } from "@connectrpc/connect-query";
import { type GetMeResponse } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useToast } from "@/components/toast";
import { useMe } from "@/lib/auth";
import { queryKeys } from "@/lib/query-keys";
import { serverNow } from "@/realtime/clock-offset";
import { useConnectionId, useServerEvent } from "@/realtime/realtime-provider";
import { useMaintenance } from "@/system/system-status";
import { setMeQueue, setPoolSize } from "./use-queue";

/** Renders nothing; keeps `me.queue` in step with queue events and enters a found match. */
export function MatchWatcher() {
  const queryClient = useQueryClient();
  const transport = useTransport();
  const navigate = useNavigate();
  const toast = useToast();
  const maintenance = useMaintenance();
  const handled = useRef(new Set<string>());
  const { me } = useMe();
  const userId = me?.user?.id;
  const connectionId = useConnectionId();
  const enterGame = (gameId: string) => {
    // Every tab waiting in the queue gets the event; each enters the game once.
    if (handled.current.has(gameId)) return;
    handled.current.add(gameId);
    toast.show("Đã tìm được đối thủ!", "success");
    void navigate({ to: "/van/$id", params: { id: gameId } });
  };

  // Pool size is per user; do not carry it across sign-out or user switch.
  useEffect(() => setPoolSize(undefined), [userId]);

  // Events sent while the socket was down are lost: read the queue state again on reconnect.
  const lastConnection = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!connectionId) return;
    if (lastConnection.current && lastConnection.current !== connectionId) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.me(transport) });
    }
    lastConnection.current = connectionId;
  }, [connectionId, queryClient, transport]);

  // A refetched Me that shows a new active game while we were queued means a match was made
  // during a gap in the socket.
  const seen = useRef<{ user?: string; queued: boolean; active: string } | undefined>(undefined);
  useEffect(() => {
    if (!me) return;
    const now = { user: userId, queued: me.queue !== undefined, active: me.activeGameId };
    const prev = seen.current;
    seen.current = now;
    // A different user (session switched in another tab) is not a match for this one.
    if (prev && prev.user === userId && prev.queued && now.active && now.active !== prev.active) {
      setPoolSize(undefined);
      enterGame(now.active);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  useServerEvent((ev) => {
    const p = ev.payload;
    const cachedQueue = () =>
      queryClient.getQueryData<GetMeResponse>(queryKeys.me(transport))?.me?.queue;
    const enter = (gameId: string) => {
      setPoolSize(undefined);
      setMeQueue(queryClient, transport, undefined);
      void queryClient.invalidateQueries({ queryKey: queryKeys.me(transport) });
      enterGame(gameId);
    };
    switch (p.case) {
      case "queueStatus": {
        const s = p.value;
        if (s.inQueue) {
          if (!s.timeControl) return;
          setPoolSize(s.playersInPool);
          const cached = cachedQueue();
          let joinedAtMs = serverNow() - s.waitedSeconds * 1000;
          // waitedSeconds is truncated; keep the known join time so the clock never steps back.
          if (
            cached?.joinedAt &&
            cached.rated === s.rated &&
            cached.timeControl?.initialSeconds === s.timeControl.initialSeconds &&
            cached.timeControl.incrementSeconds === s.timeControl.incrementSeconds &&
            Math.abs(timestampMs(cached.joinedAt) - joinedAtMs) < 1500
          ) {
            joinedAtMs = timestampMs(cached.joinedAt);
          }
          setMeQueue(queryClient, transport, {
            timeControl: s.timeControl,
            rated: s.rated,
            joinedAtMs,
          });
        } else {
          const wasQueued = cachedQueue() !== undefined;
          setPoolSize(undefined);
          setMeQueue(queryClient, transport, undefined);
          void queryClient.invalidateQueries({ queryKey: queryKeys.me(transport) });
          if (wasQueued && maintenance) {
            toast.show("Hàng đợi đã bị huỷ vì hệ thống bảo trì.", "info");
          }
        }
        return;
      }
      case "matchFound":
        if (p.value.gameId) enter(p.value.gameId);
        return;
      case "gameStarted": {
        // A room creator also gets gameStarted when a friend joins; only a queued player matched.
        const id = p.value.game?.id;
        if (id && cachedQueue()) enter(id);
        return;
      }
      default:
    }
  });
  return null;
}
