import { create, fromJson, type JsonValue } from "@bufbuild/protobuf";
import { timestampMs, type Timestamp } from "@bufbuild/protobuf/wkt";
import { createClient, type Transport } from "@connectrpc/connect";
import { createConnectQueryKey, useTransport } from "@connectrpc/connect-query";
import {
  AccountService,
  type Color,
  GameService,
  GetGameResponseSchema,
  type GetGameResponse,
  GetMeResponseSchema,
  MeSchema,
  RealtimeService,
  ServerEventSchema,
  type ServerEvent,
} from "@monarch/api";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useToast } from "@/components/toast";
import { useMe } from "@/lib/auth";
import { applyGameEvent } from "./apply-event";
import { recordServerTime } from "./clock-offset";
import { postGameStore } from "./post-game-store";

const BACKOFF_MS = [1000, 2000, 5000, 10_000, 15_000];

type RealtimeState = {
  presence: ReadonlyMap<string, boolean>;
  announcement: string | undefined;
};

const RealtimeContext = createContext<RealtimeState>({
  presence: new Map(),
  announcement: undefined,
});

/** Whether the opponent is online in `gameId`; undefined until the server says. */
export function useOpponentPresence(gameId: string, opponentColor: Color): boolean | undefined {
  return useContext(RealtimeContext).presence.get(presenceKey(gameId, opponentColor));
}

/** The current site-wide announcement, if any. */
export function useAnnouncement(): string | undefined {
  return useContext(RealtimeContext).announcement;
}

function presenceKey(gameId: string, color: Color): string {
  return `${gameId}:${color}`;
}

function gameKey(transport: Transport, gameId?: string) {
  return gameId === undefined
    ? createConnectQueryKey({
        schema: GameService.method.getGame,
        transport,
        cardinality: undefined,
      })
    : createConnectQueryKey({
        schema: GameService.method.getGame,
        input: { gameId },
        transport,
        cardinality: "finite",
      });
}

function meKey(transport: Transport) {
  return createConnectQueryKey({
    schema: AccountService.method.getMe,
    input: {},
    transport,
    cardinality: "finite",
  });
}

function wsUrl(ticket: string): string {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  return `${scheme}://${location.host}/ws?ticket=${encodeURIComponent(ticket)}`;
}

function parseFrame(data: unknown): ServerEvent | undefined {
  if (typeof data !== "string") return undefined;
  try {
    return fromJson(ServerEventSchema, JSON.parse(data) as JsonValue, {
      ignoreUnknownFields: true,
    });
  } catch {
    return undefined;
  }
}

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { me } = useMe();
  const connected = !!me;
  const queryClient = useQueryClient();
  const transport = useTransport();
  const toast = useToast();
  const [state, setState] = useState<RealtimeState>({
    presence: new Map(),
    announcement: undefined,
  });

  // Every GetGame response carries the server time; keep the clock offset fresh.
  useEffect(
    () =>
      queryClient.getQueryCache().subscribe((e) => {
        if (e.type !== "updated" || e.action.type !== "success" || e.action.manual) return;
        const key = e.query.queryKey[1] as { methodName?: string } | undefined;
        if (key?.methodName !== GameService.method.getGame.name) return;
        const at = (e.action.data as { serverTime?: Timestamp } | undefined)?.serverTime;
        if (at) recordServerTime(timestampMs(at));
      }),
    [queryClient],
  );

  useEffect(() => {
    if (!connected) return;
    let stopped = false;
    let ws: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    const client = createClient(RealtimeService, transport);

    const invalidateGames = () =>
      void queryClient.invalidateQueries({ queryKey: gameKey(transport) });

    const scheduleReconnect = () => {
      if (stopped || timer) return;
      const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)];
      attempt++;
      timer = setTimeout(() => {
        timer = undefined;
        void connect();
      }, delay);
    };

    const connect = async () => {
      let ticket: string;
      try {
        ticket = (await client.issueTicket({})).ticket;
      } catch {
        scheduleReconnect();
        return;
      }
      if (stopped) return;
      const lastSeq = new Map<string, bigint>();
      const socket = new WebSocket(wsUrl(ticket));
      ws = socket;
      socket.onmessage = (msg: MessageEvent) => {
        const ev = parseFrame(msg.data);
        if (!ev) return;
        try {
          const last = lastSeq.get(ev.topic);
          if (last !== undefined && ev.seq > last + 1n) invalidateGames();
          lastSeq.set(ev.topic, ev.seq);
          if (ev.payload.case === "hello") {
            attempt = 0;
            if (ev.payload.value.serverTime)
              recordServerTime(timestampMs(ev.payload.value.serverTime));
            // Topics are subscribed only after Hello, so any GetGame that raced
            // the handshake (or a previous connection) may have missed events.
            invalidateGames();
            return;
          }
          handleEvent(ev, queryClient, transport, toast.show, setState);
        } catch {
          // A malformed event must never break the socket.
        }
      };
      socket.onclose = () => {
        if (ws === socket) ws = undefined;
        scheduleReconnect();
      };
    };

    void connect();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (ws) {
        ws.onclose = null;
        ws.onmessage = null;
        ws.close();
      }
    };
  }, [connected, queryClient, transport, toast.show]);

  const value = useMemo(() => state, [state]);
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

function handleEvent(
  ev: ServerEvent,
  queryClient: QueryClient,
  transport: Transport,
  toast: (text: string, tone?: "info" | "error" | "success") => void,
  setState: (fn: (s: RealtimeState) => RealtimeState) => void,
) {
  const p = ev.payload;
  const refetchGame = (gameId: string) =>
    void queryClient.invalidateQueries({ queryKey: gameKey(transport, gameId) });
  const refetchMe = () => void queryClient.invalidateQueries({ queryKey: meKey(transport) });

  switch (p.case) {
    case "moveMade":
    case "drawOffered":
    case "drawDeclined":
    case "gameEnded":
    case "gameStarted": {
      const gameId = p.case === "gameStarted" ? p.value.game?.id : p.value.gameId;
      if (!gameId) return;
      if (p.case === "moveMade" && p.value.serverTime) {
        recordServerTime(timestampMs(p.value.serverTime));
      }
      if (p.case === "gameEnded") {
        postGameStore.put(gameId, {
          whiteRatingDelta: p.value.whiteRatingDelta,
          blackRatingDelta: p.value.blackRatingDelta,
          pointsAwarded: p.value.pointsAwarded,
        });
        refetchMe();
      }
      const key = gameKey(transport, gameId);
      const cached = queryClient.getQueryData<GetGameResponse>(key);
      if (!cached?.game) {
        // Nothing to patch; an active observer (if any) will refetch.
        refetchGame(gameId);
        return;
      }
      const res = applyGameEvent(cached.game, ev);
      if ("refetch" in res) {
        refetchGame(gameId);
        return;
      }
      if (res.game !== cached.game) {
        queryClient.setQueryData(key, create(GetGameResponseSchema, { ...cached, game: res.game }));
        // An in-flight fetch started before this event would rewind the patch when it lands;
        // invalidating restarts it so the response reflects the event.
        if (queryClient.getQueryState(key)?.fetchStatus === "fetching") refetchGame(gameId);
      }
      return;
    }
    case "progressionUpdated":
      postGameStore.put(p.value.gameId, {
        xpGained: p.value.xpGained,
        level: p.value.level,
        levelUp: p.value.levelUp,
        rankDelta: p.value.rankDelta,
        tier: p.value.tier,
        division: p.value.division,
        grantedItemIds: p.value.grantedItemIds,
      });
      refetchMe();
      return;
    case "pointsChanged": {
      const { delta, balance } = p.value;
      queryClient.setQueryData(meKey(transport), (old) =>
        old?.me
          ? create(GetMeResponseSchema, {
              ...old,
              me: create(MeSchema, { ...old.me, points: balance }),
            })
          : old,
      );
      if (delta > 0n) toast(`+${delta} điểm`, "success");
      return;
    }
    case "rewardGranted":
      toast("Bạn nhận được vật phẩm mới", "success");
      return;
    case "rewardRevoked":
      toast("Một vật phẩm đã bị thu hồi", "info");
      return;
    case "opponentPresence": {
      const { gameId, online, color } = p.value;
      setState((s) => ({
        ...s,
        presence: new Map(s.presence).set(presenceKey(gameId, color), online),
      }));
      return;
    }
    case "announcement": {
      const message = p.value.message || undefined;
      setState((s) => ({ ...s, announcement: message }));
      return;
    }
    default:
  }
}
