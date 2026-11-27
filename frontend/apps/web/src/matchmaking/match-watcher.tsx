import { useTransport } from "@connectrpc/connect-query";
import { type GetMeResponse } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useRef } from "react";
import { useToast } from "@/components/toast";
import { queryKeys } from "@/lib/query-keys";
import { serverNow } from "@/realtime/clock-offset";
import { useServerEvent } from "@/realtime/realtime-provider";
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
  useServerEvent((ev) => {
    const p = ev.payload;
    const cachedQueue = () =>
      queryClient.getQueryData<GetMeResponse>(queryKeys.me(transport))?.me?.queue;
    const enter = (gameId: string) => {
      setPoolSize(undefined);
      setMeQueue(queryClient, transport, undefined);
      void queryClient.invalidateQueries({ queryKey: queryKeys.me(transport) });
      // Every tab waiting in the queue gets the event; each enters the game once.
      if (handled.current.has(gameId)) return;
      handled.current.add(gameId);
      toast.show("Đã tìm được đối thủ!", "success");
      void navigate({ to: "/van/$id", params: { id: gameId } });
    };
    switch (p.case) {
      case "queueStatus": {
        const s = p.value;
        if (s.inQueue) {
          if (!s.timeControl) return;
          setPoolSize(s.playersInPool);
          setMeQueue(queryClient, transport, {
            timeControl: s.timeControl,
            rated: s.rated,
            joinedAtMs: serverNow() - s.waitedSeconds * 1000,
          });
        } else {
          const wasQueued = cachedQueue() !== undefined;
          setPoolSize(undefined);
          setMeQueue(queryClient, transport, undefined);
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
