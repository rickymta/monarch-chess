import { Code, ConnectError } from "@connectrpc/connect";
import type { Transport } from "@connectrpc/connect";
import { createQueryOptions, useQuery } from "@connectrpc/connect-query";
import { AccountService } from "@monarch/api";
import type { QueryClient } from "@tanstack/react-query";
import { redirect } from "@tanstack/react-router";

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
  try {
    await ctx.queryClient.ensureQueryData({
      ...createQueryOptions(AccountService.method.getMe, {}, { transport: ctx.transport }),
      retry: false,
    });
  } catch (err) {
    if (err instanceof ConnectError && err.code === Code.Unauthenticated) {
      throw redirect({ to: "/dang-nhap", search: { next: location.href } });
    }
    throw err;
  }
}
