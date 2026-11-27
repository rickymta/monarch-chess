import { create } from "@bufbuild/protobuf";
import { timestampMs, type Timestamp } from "@bufbuild/protobuf/wkt";
import { type Transport } from "@connectrpc/connect";
import { useTransport } from "@connectrpc/connect-query";
import {
  type Color,
  GameService,
  GetGameResponseSchema,
  type GetGameResponse,
  GetMeResponseSchema,
  MeSchema,
  type ServerEvent,
} from "@monarch/api";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useToast } from "@/components/toast";
import { useMe } from "@/lib/auth";
import { isMethodKey, queryKeys } from "@/lib/query-keys";
import { applyGameEvent } from "./apply-event";
import { recordServerTime } from "./clock-offset";
import { postGameStore } from "./post-game-store";
import { startRealtimeSocket } from "./socket";

type RealtimeState = {
  presence: ReadonlyMap<string, boolean>;
  announcement: string | undefined;
  /** `Hello.connection_id` of the open socket; undefined before Hello and after close. */
  connectionId: string | undefined;
};

const EMPTY: RealtimeState = {
  presence: new Map(),
  announcement: undefined,
  connectionId: undefined,
};

const RealtimeContext = createContext<RealtimeState>(EMPTY);

type ServerEventListener = (ev: ServerEvent) => void;

/** Stable handles pages use to ask for a guest socket and to listen to events. */
type RealtimeControl = {
  needGuest: () => () => void;
  listen: (listener: ServerEventListener) => () => void;
};

const NOOP_CONTROL: RealtimeControl = { needGuest: () => () => {}, listen: () => () => {} };

const RealtimeControlContext = createContext<RealtimeControl>(NOOP_CONTROL);

/** Realtime state belongs to one connection owner: a user id, or "guest". */
type OwnedState = RealtimeState & { owner: string | undefined };

/** Whether the opponent is online in `gameId`; undefined until the server says. */
export function useOpponentPresence(gameId: string, opponentColor: Color): boolean | undefined {
  return useContext(RealtimeContext).presence.get(presenceKey(gameId, opponentColor));
}

/** The current site-wide announcement, if any. */
export function useAnnouncement(): string | undefined {
  return useContext(RealtimeContext).announcement;
}

/** The id of the open socket's connection; changes on every reconnect. */
export function useConnectionId(): string | undefined {
  return useContext(RealtimeContext).connectionId;
}

/**
 * Pages call this while they need live events even for a guest. The provider opens a
 * guest socket while at least one page asks (logged-in players always have a socket).
 */
export function useGuestRealtime(enabled: boolean): void {
  const { needGuest } = useContext(RealtimeControlContext);
  useEffect(() => (enabled ? needGuest() : undefined), [enabled, needGuest]);
}

/** Listens to every parsed server event, after the provider has applied it. */
export function useServerEvent(handler: (ev: ServerEvent) => void): void {
  const { listen } = useContext(RealtimeControlContext);
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => listen((ev) => latest.current(ev)), [listen]);
}

function presenceKey(gameId: string, color: Color): string {
  return `${gameId}:${color}`;
}

function withoutGame(presence: ReadonlyMap<string, boolean>, gameId: string) {
  const next = new Map(presence);
  for (const k of presence.keys()) if (k.startsWith(`${gameId}:`)) next.delete(k);
  return next;
}

export function RealtimeProvider({
  children,
  onAuthLost,
}: {
  children: ReactNode;
  /** Called when the server refuses a ticket as Unauthenticated (the session is gone). */
  onAuthLost?: () => void;
}) {
  const { me, isGuest } = useMe();
  const [guestDemand, setGuestDemand] = useState(0);
  const listeners = useRef(new Set<ServerEventListener>());
  const control = useMemo<RealtimeControl>(
    () => ({
      needGuest: () => {
        setGuestDemand((n) => n + 1);
        return () => setGuestDemand((n) => n - 1);
      },
      listen: (listener) => {
        listeners.current.add(listener);
        return () => void listeners.current.delete(listener);
      },
    }),
    [],
  );
  // Keyed on the connection owner, not a boolean: switching user (or user <-> guest)
  // reconnects and starts clean. A guest only holds a socket while a page needs one.
  const userId = me ? (me.user?.id ?? "") : isGuest && guestDemand > 0 ? "guest" : undefined;
  const loggedIn = me !== undefined;
  const queryClient = useQueryClient();
  const transport = useTransport();
  const toast = useToast();
  const [state, setState] = useState<OwnedState>({ ...EMPTY, owner: undefined });
  const lastUser = useRef(userId);

  // Every GetGame response carries the server time; keep the clock offset fresh.
  useEffect(
    () =>
      queryClient.getQueryCache().subscribe((e) => {
        if (e.type !== "updated" || e.action.type !== "success" || e.action.manual) return;
        if (!isMethodKey(e.query.queryKey, GameService.method.getGame)) return;
        const at = (e.action.data as { serverTime?: Timestamp } | undefined)?.serverTime;
        if (at) recordServerTime(timestampMs(at));
      }),
    [queryClient],
  );

  useEffect(() => {
    // Post-game results belong to the player who played; drop them when the player changes.
    if (lastUser.current !== undefined && lastUser.current !== userId) postGameStore.reset();
    lastUser.current = userId;
    if (userId === undefined) return;
    const owner = userId;
    const update = (fn: (s: RealtimeState) => RealtimeState) =>
      setState((s) => ({ ...fn(s.owner === owner ? s : EMPTY), owner }));
    const authLost =
      onAuthLost ??
      (() => void queryClient.invalidateQueries({ queryKey: queryKeys.me(transport) }));
    const invalidateGames = () =>
      void queryClient.invalidateQueries({ queryKey: queryKeys.game(transport) });
    return startRealtimeSocket({
      transport,
      loggedIn,
      onAuthLost: authLost,
      onStale: invalidateGames,
      // Presence from a previous connection is stale; the server resends it.
      onHello: (connectionId) => update((s) => ({ ...s, presence: new Map(), connectionId })),
      onDisconnected: () => update((s) => ({ ...s, connectionId: undefined })),
      onEvent: (ev) => {
        if (ev.payload.case !== "hello") {
          try {
            handleEvent(ev, queryClient, transport, toast.show, update);
          } catch {
            // A malformed event must never break the socket.
          }
        }
        for (const listener of [...listeners.current]) {
          try {
            listener(ev);
          } catch {
            // A faulty listener must not affect the others or the socket.
          }
        }
      },
    });
  }, [userId, loggedIn, queryClient, transport, toast.show, onAuthLost]);

  const value: RealtimeState = state.owner === userId ? state : EMPTY;
  return (
    <RealtimeControlContext.Provider value={control}>
      <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>
    </RealtimeControlContext.Provider>
  );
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
    void queryClient.invalidateQueries({ queryKey: queryKeys.game(transport, gameId) });
  const refetchMe = () => void queryClient.invalidateQueries({ queryKey: queryKeys.me(transport) });
  const refetchCatalog = () =>
    void queryClient.invalidateQueries({ queryKey: queryKeys.catalog(transport) });

  switch (p.case) {
    case "moveMade":
    case "drawOffered":
    case "drawDeclined":
    case "gameEnded":
    case "gameStarted": {
      const gameId = p.case === "gameStarted" ? p.value.game?.id : p.value.gameId;
      if (!gameId) return;
      if (p.case === "gameEnded") {
        setState((s) => ({ ...s, presence: withoutGame(s.presence, gameId) }));
        postGameStore.put(gameId, {
          whiteRatingDelta: p.value.whiteRatingDelta,
          blackRatingDelta: p.value.blackRatingDelta,
          pointsAwarded: p.value.pointsAwarded,
        });
        refetchMe();
      }
      const key = queryKeys.game(transport, gameId);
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
        // Only an applied move speaks for the server clock; a stale one may be old news.
        if (p.case === "moveMade" && p.value.serverTime) {
          recordServerTime(timestampMs(p.value.serverTime));
        }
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
      queryClient.setQueryData(queryKeys.me(transport), (old) =>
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
      refetchCatalog();
      refetchMe();
      toast("Bạn nhận được vật phẩm mới", "success");
      return;
    case "rewardRevoked":
      refetchCatalog();
      refetchMe();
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
