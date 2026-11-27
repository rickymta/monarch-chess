import { createMonarchTransport } from "@monarch/api";
import type { Transport } from "@connectrpc/connect";
import type { ReactNode } from "react";
import { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  useParams,
  type RouterHistory,
} from "@tanstack/react-router";
import { Layout } from "@/components/layout";
import { RouteError } from "@/components/route-error";
import { requireAuth } from "@/lib/auth";
import { ForgotPasswordPage } from "@/pages/auth/forgot-password";
import { LoginPage } from "@/pages/auth/login";
import { RegisterPage } from "@/pages/auth/register";
import { ResetPasswordPage } from "@/pages/auth/reset-password";
import { VerifyEmailPage } from "@/pages/auth/verify-email";
import { GamePage } from "@/game/game-page";
import { JoinRoomPage } from "@/pages/join-room";
import { HistoryPage } from "@/pages/history";
import { LobbyPage } from "@/pages/lobby";
import { ProfilePage } from "@/pages/profile";
import { PublicProfilePage } from "@/pages/public-profile";
import { PlaceholderPage } from "@/pages/placeholder";

export type RouterContext = { queryClient: QueryClient; transport: Transport };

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

const page = <P extends string>(
  parent: typeof layoutRoute | typeof authedRoute,
  path: P,
  title: string,
) =>
  createRoute({
    getParentRoute: () => parent,
    path,
    component: () => <PlaceholderPage title={title} />,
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

function PublicProfileRoute() {
  const { id } = useParams({ strict: false }) as { id: string };
  return <PublicProfilePage key={id} id={id} />;
}

const routeTree = rootRoute.addChildren([
  authPage("/dang-nhap", LoginPage),
  authPage("/dang-ky", RegisterPage),
  authPage("/quen-mat-khau", ForgotPasswordPage),
  authPage("/dat-lai-mat-khau", ResetPasswordPage, tokenSearch),
  authPage("/xac-minh-email", VerifyEmailPage, tokenSearch),
  layoutRoute.addChildren([
    page(layoutRoute, "/cua-hang", "Cửa hàng"),
    authedRoute.addChildren([
      route(authedRoute, "/", LobbyPage),
      route(authedRoute, "/phong/$code", JoinRoomPage),
      route(authedRoute, "/van/$id", GameRoute),
      route(authedRoute, "/lich-su", HistoryPage),
      route(authedRoute, "/ho-so", ProfilePage),
      route(authedRoute, "/nguoi-choi/$id", PublicProfileRoute),
      page(authedRoute, "/bo-suu-tap", "Bộ sưu tập"),
    ]),
  ]),
]);

export function createAppRouter(history?: RouterHistory, deps: Partial<RouterContext> = {}) {
  return createRouter({
    routeTree,
    history,
    context: {
      queryClient: deps.queryClient ?? new QueryClient(),
      transport: deps.transport ?? createMonarchTransport(),
    },
    defaultErrorComponent: ({ error }) => <RouteError error={error} />,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
