import { create } from "@bufbuild/protobuf";
import { createQueryOptions, useMutation, useQuery, useTransport } from "@connectrpc/connect-query";
import { GameService, GetGameResponseSchema, type Game, type Move } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { Chess } from "chess.js";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/toast";
import { errorMessage } from "@/lib/errors";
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
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setNow(serverNow()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, enabled]);
  return enabled ? now : serverNow();
}

/** Writes a server-provided game into the shared `getGame` cache (the server is authoritative). */
export function useGameCache(id: string) {
  const queryClient = useQueryClient();
  const transport = useTransport();
  const key = createQueryOptions(
    GameService.method.getGame,
    { gameId: id },
    { transport },
  ).queryKey;
  const setGame = useCallback(
    (game: Game | undefined) => {
      if (!game) return;
      const cached = queryClient.getQueryData<{ serverTime?: unknown }>(key);
      queryClient.setQueryData(key, create(GetGameResponseSchema, { ...(cached as object), game }));
    },
    [queryClient, key],
  );
  const invalidate = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: key }),
    [queryClient, key],
  );
  return { setGame, invalidate };
}

export function useGame(id: string) {
  const toast = useToast();
  const { setGame, invalidate } = useGameCache(id);
  const query = useQuery(GameService.method.getGame, { gameId: id });
  const game = query.data?.game;
  const [pending, setPending] = useState<{ uci: string; ply: number }>();
  const move = useMutation(GameService.method.makeMove, {
    onSuccess: (res) => {
      setPending(undefined);
      setGame(res.game);
    },
    onError: (err) => {
      setPending(undefined);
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
