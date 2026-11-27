import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { useMutation, useQuery, useTransport } from "@connectrpc/connect-query";
import {
  GameService,
  GetGameResponseSchema,
  type Game,
  type GetGameResponse,
  type Move,
} from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { Chess } from "chess.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/toast";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";
import { serverNow } from "@/realtime/clock-offset";

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

function play(chess: Chess, uci: string) {
  chess.move({
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    promotion: uci.length > 4 ? uci.slice(4, 5) : undefined,
  });
}

/** Display-only: the FEN after `uci`, or undefined when it does not apply. */
export function applyUci(fen: string, uci: string): string | undefined {
  try {
    const chess = new Chess(fen);
    play(chess, uci);
    return chess.fen();
  } catch {
    return undefined;
  }
}

/** FEN after the first `ply` moves of the game, replayed from the start position. */
export function fenAtPly(moves: Move[], ply: number): string {
  const chess = new Chess();
  try {
    for (const m of moves.slice(0, ply)) play(chess, m.uci);
  } catch {
    // A move that cannot be replayed ends the replay at the last good position.
  }
  return chess.fen();
}

/** Server-clock "now", re-rendering every `intervalMs` while `enabled`. */
export function useNow(intervalMs: number, enabled: boolean): number {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setTick((t) => t + 1), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, enabled]);
  // Read at render time so a freshly enabled clock is never stale.
  return serverNow();
}

/** Writes a server-provided game into the shared `getGame` cache (the server is authoritative). */
export function useGameCache(id: string) {
  const queryClient = useQueryClient();
  const transport = useTransport();
  // Memoised so the callbacks below keep their identity across clock-tick re-renders.
  const key = useMemo(() => queryKeys.game(transport, id), [transport, id]);
  const setGame = useCallback(
    (game: Game | undefined) => {
      if (!game) return;
      const cached = queryClient.getQueryData<GetGameResponse>(key);
      // A newer snapshot (e.g. an event applied while this RPC was in flight) must not be rewound.
      if (cached?.game && cached.game.version > game.version) return;
      queryClient.setQueryData(key, create(GetGameResponseSchema, { ...cached, game }));
      // A fetch that started before this write would land older data; restart it.
      if (queryClient.getQueryState(key)?.fetchStatus === "fetching") {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    },
    [queryClient, key],
  );
  const invalidate = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: key }),
    [queryClient, key],
  );
  return { setGame, invalidate };
}

const PERMANENT = [
  Code.NotFound,
  Code.PermissionDenied,
  Code.InvalidArgument,
  Code.Unauthenticated,
];
const isPermanent = (err: unknown) => err instanceof ConnectError && PERMANENT.includes(err.code);

export function useGame(id: string) {
  const toast = useToast();
  const { setGame, invalidate } = useGameCache(id);
  const query = useQuery(
    GameService.method.getGame,
    { gameId: id },
    { retry: (count, err) => !isPermanent(err) && count < 3 },
  );
  const game = query.data?.game;
  const [pending, setPending] = useState<{ uci: string; ply: number }>();
  // A late response for an older move must not clear a newer optimistic move.
  const clearPending = (ply: number) => setPending((p) => (p && p.ply === ply ? undefined : p));
  const move = useMutation(GameService.method.makeMove, {
    onSuccess: (res, vars) => {
      clearPending(vars.expectedPly ?? -1);
      setGame(res.game);
    },
    onError: (err, vars) => {
      clearPending(vars.expectedPly ?? -1);
      invalidate();
      toast.show(errorMessage(err), "error");
    },
  });
  const makeMove = useCallback(
    (uci: string) => {
      if (!game) return;
      const ply = game.moves.length;
      setPending({ uci, ply });
      move.mutate({ gameId: id, uci, expectedPly: ply });
    },
    [game, id, move],
  );
  // Once the game moves on (response or event), the optimistic move is moot.
  const pendingUci = pending && game && pending.ply === game.moves.length ? pending.uci : undefined;
  return {
    game,
    isLoading: query.isLoading,
    error: query.error ?? undefined,
    makeMove,
    pendingUci,
  };
}
