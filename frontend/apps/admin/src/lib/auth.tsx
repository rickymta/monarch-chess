import type { Transport } from "@connectrpc/connect";
import { createQueryOptions, useMutation, useQuery } from "@connectrpc/connect-query";
import { AccountService, AuthService, type Me } from "@monarch/api";
import { isCancelledError, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { redirect, useRouter } from "@tanstack/react-router";
import { createContext, useCallback, useEffect, useContext, useMemo, type ReactNode } from "react";
import { useToast } from "@/components/toast";
import { errorMessage, isUnauthenticated } from "./errors";
import { Role } from "./role";

export type AuthApi = {
  /** The signed-in account; undefined for guests and while loading. */
  me: Me | undefined;
  /** Role of `me`; Role.UNSPECIFIED when nobody is signed in. */
  role: Role;
  loading: boolean;
  /** Rejects with the server error (use errorMessage) on bad credentials. */
  login(email: string, password: string): Promise<void>;
  logout(): Promise<void>;
};

const AuthContext = createContext<AuthApi | undefined>(undefined);

/** Auth state for the admin app; must sit inside TransportProvider and QueryClientProvider. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const query = useQuery(AccountService.method.getMe, {}, { retry: false });
  const toast = useToast();
  const loginRpc = useMutation(AuthService.method.login);
  const logoutRpc = useMutation(AuthService.method.logout);
  // A failed getMe keeps its last data: an expired session must not look signed in.
  const me = isUnauthenticated(query.error) ? undefined : query.data?.me;

  const refreshMe = useCallback(async () => {
    // Everything cached belonged to the previous account.
    queryClient.removeQueries({
      predicate: (q) => !isGetMeKey(q.queryKey),
    });
    await queryClient.resetQueries({ predicate: (q) => isGetMeKey(q.queryKey) });
  }, [queryClient]);

  const login = useCallback(
    async (email: string, password: string) => {
      await loginRpc.mutateAsync({ email: email.trim(), password });
      await refreshMe();
      await router.navigate({ to: "/" });
    },
    [loginRpc, refreshMe, router],
  );
  const logout = useCallback(async () => {
    try {
      await logoutRpc.mutateAsync({});
    } catch (err) {
      // The session is still alive: stay put and say so.
      toast.show(errorMessage(err), "error");
      return;
    }
    await refreshMe();
    await router.navigate({ to: "/login" });
  }, [logoutRpc, refreshMe, router, toast]);

  // An expired session (any getMe answering Unauthenticated) goes back to the login page.
  const expired = isUnauthenticated(query.error);
  useEffect(() => {
    if (expired && router.state.location.pathname !== "/login") {
      void router.navigate({ to: "/login" });
    }
  }, [expired, router]);

  const value = useMemo<AuthApi>(
    () => ({
      me,
      role: me?.user?.role ?? Role.UNSPECIFIED,
      loading: query.isLoading,
      login,
      logout,
    }),
    [me, query.isLoading, login, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthApi {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

export function isGetMeKey(key: readonly unknown[]): boolean {
  const head = key[1] as { serviceName?: string; methodName?: string } | undefined;
  return (
    key[0] === "connect-query" &&
    head?.serviceName === AccountService.typeName &&
    head?.methodName === AccountService.method.getMe.name
  );
}

/** Route guard: sends guests to /login. Role checks happen in the layout and RoleGate. */
export async function requireAuth(ctx: { queryClient: QueryClient; transport: Transport }) {
  const options = {
    ...createQueryOptions(AccountService.method.getMe, {}, { transport: ctx.transport }),
    retry: false,
  };
  const toLogin = () => redirect({ to: "/login" });
  const cached = ctx.queryClient.getQueryState(options.queryKey);
  if (cached?.status === "error" && isUnauthenticated(cached.error)) throw toLogin();
  try {
    // The AuthProvider observer shares this query; when it unsubscribes (remount on first
    // render) react-query cancels the in-flight fetch, so a cancellation means "try again".
    for (let attempt = 0; ; attempt++) {
      try {
        // A cached success is trusted (login/logout reset it); anything else is fetched.
        await ctx.queryClient.fetchQuery({
          ...options,
          staleTime: cached?.status === "success" ? Infinity : 0,
        });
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
