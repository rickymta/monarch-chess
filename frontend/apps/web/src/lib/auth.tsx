import type { Transport } from "@connectrpc/connect";
import { createQueryOptions, useQuery, useTransport } from "@connectrpc/connect-query";
import { AccountService } from "@monarch/api";
import { isCancelledError, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { redirect } from "@tanstack/react-router";
import { useCallback } from "react";
import { isUnauthenticated } from "./session";

export function useMe() {
  // retryOnMount: false — a failed getMe is refetched by invalidation, not by every new
  // observer (a page re-mounting its player bars would otherwise refetch without end).
  const query = useQuery(AccountService.method.getMe, {}, { retry: false, retryOnMount: false });
  const isGuest = isUnauthenticated(query.error);
  // React Query keeps the last data after an error: an expired session must not look signed in.
  return { me: isGuest ? undefined : query.data?.me, isLoading: query.isLoading, isGuest };
}

/** Route guard: resolves `me` through the shared query cache, redirecting guests to login. */
export async function requireAuth(
  ctx: { queryClient: QueryClient; transport: Transport },
  location: { href: string },
) {
  const options = {
    ...createQueryOptions(AccountService.method.getMe, {}, { transport: ctx.transport }),
    retry: false,
  };
  const toLogin = () => redirect({ to: "/dang-nhap", search: { next: location.href } });
  const cached = ctx.queryClient.getQueryState(options.queryKey);
  // A failed getMe keeps its old data; an Unauthenticated failure means a guest.
  if (cached?.status === "error" && !cached.isInvalidated && isUnauthenticated(cached.error)) {
    throw toLogin();
  }
  // A cached player is trusted (invalidation refreshes it); a cached failure is retried.
  const staleTime = cached?.status === "error" ? 0 : Infinity;
  try {
    // StrictMode's simulated unmount can drop the last observer of this in-flight fetch,
    // which cancels it; the data is still wanted, so try again.
    for (let attempt = 0; ; attempt++) {
      try {
        await ctx.queryClient.fetchQuery({ ...options, staleTime });
        return;
      } catch (err) {
        if (!isCancelledError(err) || attempt >= 3) throw err;
      }
    }
  } catch (err) {
    if (isUnauthenticated(err)) throw toLogin();
    throw err;
  }
}

/** Forces a fresh `getMe` (updating the shared cache) and returns it. */
export function useRefetchMe() {
  const queryClient = useQueryClient();
  const transport = useTransport();
  return useCallback(
    () =>
      queryClient.fetchQuery({
        ...createQueryOptions(AccountService.method.getMe, {}, { transport }),
        staleTime: 0,
      }),
    [queryClient, transport],
  );
}
