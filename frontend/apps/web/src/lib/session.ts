import { Code, ConnectError, type Transport } from "@connectrpc/connect";
import { AccountService, type GetMeResponse } from "@monarch/api";
import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { postGameStore } from "@/realtime/post-game-store";
import { isMethodKey, queryKeys } from "./query-keys";

/** Pages that work without a session; an Unauthenticated error there is expected. */
export const AUTH_PATHS: readonly string[] = [
  "/dang-nhap",
  "/dang-ky",
  "/quen-mat-khau",
  "/dat-lai-mat-khau",
  "/xac-minh-email",
];

export function isUnauthenticated(err: unknown): boolean {
  return err instanceof ConnectError && err.code === Code.Unauthenticated;
}

const PERMANENT = [
  Code.Unauthenticated,
  Code.PermissionDenied,
  Code.NotFound,
  Code.InvalidArgument,
];

/** Errors a retry cannot fix. */
export function isPermanentError(err: unknown): boolean {
  return err instanceof ConnectError && PERMANENT.includes(err.code);
}

/**
 * Forgets the signed-in player: every player-specific query goes, `getMe` is reset so its
 * observers (header, realtime provider) see a guest, and the post-game store is cleared.
 * The realtime provider drops presence and announcements once `me` is gone.
 */
export function signOut(queryClient: QueryClient, transport: Transport): void {
  queryClient.removeQueries({
    predicate: (q) =>
      q.queryKey[0] === "connect-query" && !isMethodKey(q.queryKey, AccountService.method.getMe),
  });
  void queryClient.resetQueries({ queryKey: queryKeys.me(transport) });
  postGameStore.reset();
}

/**
 * The app's query client. Any query or mutation failing with Unauthenticated calls
 * `onAuthLost`, except a guest's `getMe` (it fails by design when nobody is signed in).
 * Permanent errors (Unauthenticated among them) are never retried.
 */
export function createAppQueryClient(onAuthLost: () => void): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: (err, query) => {
        if (!isUnauthenticated(err)) return;
        const isMe = isMethodKey(query.queryKey, AccountService.method.getMe);
        // Only a getMe that held a player means a session expired.
        if (isMe && !(query.state.data as GetMeResponse | undefined)?.me) return;
        onAuthLost();
      },
    }),
    mutationCache: new MutationCache({
      onError: (err) => {
        if (isUnauthenticated(err)) onAuthLost();
      },
    }),
    defaultOptions: {
      queries: { retry: (count, err) => !isPermanentError(err) && count < 3 },
    },
  });
}
