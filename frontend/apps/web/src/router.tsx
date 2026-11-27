import { createMonarchTransport } from "@monarch/api";
import type { Transport } from "@connectrpc/connect";
import type { ReactNode } from "react";
import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  useNavigate,
  useParams,
  type RouterHistory,
} from "@tanstack/react-router";
import { Layout } from "@/components/layout";
import { RouteError } from "@/components/route-error";
import { requireAuth } from "@/lib/auth";
import { AUTH_PATHS, createAppQueryClient, signOut } from "@/lib/session";
import { ForgotPasswordPage } from "@/pages/auth/forgot-password";
import { LoginPage } from "@/pages/auth/login";
import { RegisterPage } from "@/pages/auth/register";
import { ResetPasswordPage } from "@/pages/auth/reset-password";
import { VerifyEmailPage } from "@/pages/auth/verify-email";
import { GamePage } from "@/game/game-page";
import { JoinRoomPage } from "@/pages/join-room";
import { HistoryPage } from "@/pages/history";
import { validateLobbySearch } from "@/lobby/zones";
import { LobbyPage } from "@/pages/lobby";
import { ProfilePage } from "@/pages/profile";
import { PublicProfilePage } from "@/pages/public-profile";
import { LivePage } from "@/pages/live";
import { LeaderboardPage, validateLeaderboardSearch } from "@/pages/leaderboard";
import { CollectionPage } from "@/pages/collection";
import { ShopPage } from "@/pages/shop";

export type RouterContext = {
  queryClient: QueryClient;
  transport: Transport;
  /** The session is gone (any RPC said Unauthenticated): go to login, then sign out. */
  onAuthLost: () => void;
};

const rootRoute = createRootRouteWithContext<RouterContext>()({ component: Outlet });
const layoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "layout",
  component: Layout,
});
// Pathless guard: every child needs a signed-in player.
const authedRoute = createRoute({
  getParentRoute: () => layoutRoute,
  id: "authed",
  beforeLoad: ({ context, location }) => requireAuth(context, location),
});

const nextSearch = (s: Record<string, unknown>): { next?: string } =>
  typeof s.next === "string" ? { next: s.next } : {};
const tokenSearch = (s: Record<string, unknown>): { token?: string } =>
  typeof s.token === "string" ? { token: s.token } : {};

// Auth pages: no layout, no login required.
const authPage = <P extends string>(
  path: P,
  component: () => ReactNode,
  validateSearch: (s: Record<string, unknown>) => Record<string, string | undefined> = nextSearch,
) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path,
    validateSearch,
    component,
  });

const route = <P extends string>(
  parent: typeof layoutRoute | typeof authedRoute,
  path: P,
  component: () => ReactNode,
) => createRoute({ getParentRoute: () => parent, path, component });

function GameRoute() {
  const { id } = useParams({ strict: false }) as { id: string };
  return <GamePage key={id} id={id} />;
}

function JoinRoomRoute() {
  const { code } = useParams({ strict: false }) as { code: string };
  return <JoinRoomPage key={code} code={code} />;
}

function PublicProfileRoute() {
  const { id } = useParams({ strict: false }) as { id: string };
  return <PublicProfilePage key={id} id={id} />;
}

const leaderboardRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/bang-xep-hang",
  validateSearch: validateLeaderboardSearch,
  component: function LeaderboardRoute() {
    const search = leaderboardRoute.useSearch();
    const navigate = useNavigate();
    return (
      <LeaderboardPage
        search={search}
        onSearch={(next) => void navigate({ to: "/bang-xep-hang", search: next })}
      />
    );
  },
});

const lobbyRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: "/",
  validateSearch: validateLobbySearch,
  component: LobbyPage,
});

const routeTree = rootRoute.addChildren([
  authPage("/dang-nhap", LoginPage),
  authPage("/dang-ky", RegisterPage),
  authPage("/quen-mat-khau", ForgotPasswordPage),
  authPage("/dat-lai-mat-khau", ResetPasswordPage, tokenSearch),
  authPage("/xac-minh-email", VerifyEmailPage, tokenSearch),
  layoutRoute.addChildren([
    route(layoutRoute, "/cua-hang", ShopPage),
    // Anyone may watch a game; seated players are recognised by `GetMe`, not by a guard.
    route(layoutRoute, "/van/$id", GameRoute),
    route(layoutRoute, "/xem", LivePage),
    leaderboardRoute,
    route(layoutRoute, "/nguoi-choi/$id", PublicProfileRoute),
    authedRoute.addChildren([
      lobbyRoute,
      route(authedRoute, "/phong/$code", JoinRoomRoute),
      route(authedRoute, "/lich-su", HistoryPage),
      route(authedRoute, "/ho-so", ProfilePage),
      route(authedRoute, "/bo-suu-tap", CollectionPage),
    ]),
  ]),
]);

export function createAppRouter(
  history?: RouterHistory,
  deps: Partial<Pick<RouterContext, "transport">> = {},
) {
  const transport = deps.transport ?? createMonarchTransport();
  let leaving = false;
  const onAuthLost = () => {
    const here = router.latestLocation;
    if (leaving || AUTH_PATHS.includes(here.pathname)) return;
    leaving = true;
    // Leave the page first so its queries go inactive instead of refetching into more errors.
    void router.navigate({ to: "/dang-nhap", search: { next: here.href } }).finally(() => {
      leaving = false;
      signOut(queryClient, transport);
    });
  };
  const queryClient = createAppQueryClient(onAuthLost);
  const router = createRouter({
    routeTree,
    history,
    context: { queryClient, transport, onAuthLost },
    defaultErrorComponent: ({ error }) => <RouteError error={error} />,
  });
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
