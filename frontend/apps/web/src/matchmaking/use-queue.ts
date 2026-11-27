import { create } from "@bufbuild/protobuf";
import { timestampFromMs, timestampMs } from "@bufbuild/protobuf/wkt";
import type { Transport } from "@connectrpc/connect";
import { useMutation, useTransport } from "@connectrpc/connect-query";
import {
  GetMeResponseSchema,
  MatchmakingService,
  MeSchema,
  QueueStateSchema,
  TimeControlSchema,
  type TimeControl,
} from "@monarch/api";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "@/components/toast";
import { useMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";
import { serverNow } from "@/realtime/clock-offset";

export type QueueInfo = { timeControl: TimeControl; rated: boolean; joinedAtMs: number };

/** Writes (or clears) `me.queue` in the shared GetMe cache. */
export function setMeQueue(
  queryClient: QueryClient,
  transport: Transport,
  queue: { timeControl: TimeControl; rated: boolean; joinedAtMs: number } | undefined,
): void {
  queryClient.setQueryData(queryKeys.me(transport), (old) =>
    old?.me
      ? create(GetMeResponseSchema, {
          ...old,
          me: create(MeSchema, {
            ...old.me,
            queue: queue
              ? create(QueueStateSchema, {
                  timeControl: queue.timeControl,
                  rated: queue.rated,
                  joinedAt: timestampFromMs(queue.joinedAtMs),
                })
              : undefined,
          }),
        })
      : old,
  );
}

// `players_in_pool` comes only from QueueStatus events, not from Me.queue.
let poolSize: number | undefined;
const poolListeners = new Set<() => void>();

export function setPoolSize(n: number | undefined): void {
  if (poolSize === n) return;
  poolSize = n;
  poolListeners.forEach((l) => l());
}

/** Players in the queue per the latest QueueStatus; undefined until one arrives. */
export function usePoolSize(): number | undefined {
  return useSyncExternalStore(
    (l) => {
      poolListeners.add(l);
      return () => void poolListeners.delete(l);
    },
    () => poolSize,
  );
}

/** Seconds waited as `m:ss`, ticking every second on the server's clock. */
export function useWaitedLabel(joinedAtMs: number | undefined): string {
  const [, tick] = useState(0);
  useEffect(() => {
    if (joinedAtMs === undefined) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [joinedAtMs]);
  const secs =
    joinedAtMs === undefined ? 0 : Math.max(0, Math.floor((serverNow() - joinedAtMs) / 1000));
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
}

export function useQueue() {
  const { me } = useMe();
  const queryClient = useQueryClient();
  const transport = useTransport();
  const joinMutation = useMutation(MatchmakingService.method.joinQueue);
  const leaveMutation = useMutation(MatchmakingService.method.leaveQueue);
  const q = me?.queue;
  const queue: QueueInfo | undefined =
    q?.timeControl && q.joinedAt
      ? { timeControl: q.timeControl, rated: q.rated, joinedAtMs: timestampMs(q.joinedAt) }
      : undefined;
  const join = async (tc: { initialSeconds: number; incrementSeconds: number }, rated: boolean) => {
    const timeControl = create(TimeControlSchema, {
      initialSeconds: tc.initialSeconds,
      incrementSeconds: tc.incrementSeconds,
    });
    setPoolSize(undefined);
    try {
      await joinMutation.mutateAsync({ timeControl, rated });
    } catch (err) {
      toast.error(errorMessage(err));
      // The failure shows as a toast; the server state (e.g. an active game) may differ.
      void queryClient.invalidateQueries({ queryKey: queryKeys.me(transport) });
      return;
    }
    setMeQueue(queryClient, transport, { timeControl, rated, joinedAtMs: serverNow() });
    // A QueueStatus{false} may have landed before this response; the refetch settles the truth.
    void queryClient.invalidateQueries({ queryKey: queryKeys.me(transport) });
  };
  const leave = async () => {
    try {
      await leaveMutation.mutateAsync({});
    } catch (err) {
      toast.error(errorMessage(err));
      void queryClient.invalidateQueries({ queryKey: queryKeys.me(transport) });
      return;
    }
    setPoolSize(undefined);
    setMeQueue(queryClient, transport, undefined);
    // Cancels a GetMe still in flight from before the leave, which would write the queue back.
    void queryClient.invalidateQueries({ queryKey: queryKeys.me(transport) });
  };
  const failure = joinMutation.error ?? leaveMutation.error;
  return {
    queue,
    join,
    leave,
    pending: joinMutation.isPending || leaveMutation.isPending,
    // Kept for compatibility; failures are shown as toasts.
    error: failure ? errorMessage(failure) : undefined,
  };
}
