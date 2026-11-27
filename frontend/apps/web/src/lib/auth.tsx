import { Code, ConnectError } from "@connectrpc/connect";
import type { Transport } from "@connectrpc/connect";
import { createQueryOptions, useQuery, useTransport } from "@connectrpc/connect-query";
import { AccountService } from "@monarch/api";
import { isCancelledError, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { redirect } from "@tanstack/react-router";
import { useCallback } from "react";

export function useMe() {
  const query = useQuery(AccountService.method.getMe, {}, { retry: false });
  const isGuest = query.error instanceof ConnectError && query.error.code === Code.Unauthenticated;
  return { me: query.data?.me, isLoading: query.isLoading, isGuest };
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
  try {
    // StrictMode's simulated unmount can drop the last observer of this in-flight fetch,
    // which cancels it; the data is still wanted, so try again.
    for (let attempt = 0; ; attempt++) {
      try {
        await ctx.queryClient.ensureQueryData(options);
        return;
      } catch (err) {
        if (!isCancelledError(err) || attempt >= 3) throw err;
      }
    }
  } catch (err) {
    if (err instanceof ConnectError && err.code === Code.Unauthenticated) {
      throw redirect({ to: "/dang-nhap", search: { next: location.href } });
    }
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
