import { Code, ConnectError } from "@connectrpc/connect";
import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { isGetMeKey } from "./auth";
import { isUnauthenticated } from "./errors";

const TRANSIENT = [Code.Unavailable, Code.Unknown, Code.DeadlineExceeded];

/** Retry at most twice, and only for transport-level failures. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  return failureCount < 2 && error instanceof ConnectError && TRANSIENT.includes(error.code);
}

/**
 * Query client for the app. A request that fails as unauthenticated (revoked or expired
 * session) refreshes getMe so the route guard redirects to /login promptly.
 */
export function createQueryClient(): QueryClient {
  let client: QueryClient;
  const onUnauth = (error: unknown) => {
    if (isUnauthenticated(error)) void client.invalidateQueries({ predicate: (q) => isGetMeKey(q.queryKey) });
  };
  client = new QueryClient({
    defaultOptions: { queries: { retry: shouldRetry } },
    queryCache: new QueryCache({
      // getMe failing as unauthenticated is the expected guest state, not a trigger.
      onError: (error, query) => {
        if (!query?.queryKey || !isGetMeKey(query.queryKey)) onUnauth(error);
      },
    }),
    mutationCache: new MutationCache({ onError: onUnauth }),
  });
  return client;
}
