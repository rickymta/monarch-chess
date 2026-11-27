import type { Transport } from "@connectrpc/connect";
import { createMonarchTransport } from "@monarch/api";
import type { ReactNode } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { createQueryClient } from "@/lib/query-client";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  type RouterHistory,
} from "@tanstack/react-router";
import { Layout } from "@/components/layout";
import { RouteError } from "@/components/route-error";
import { RoleGate } from "@/components/role-gate";
import { requireAuth } from "@/lib/auth";
import { Role } from "@/lib/role";
import { DashboardPage } from "@/pages/dashboard";
import { GameDetailPage } from "@/pages/games/game-detail";
import { GamesPage } from "@/pages/games/games-page";
import { ChatPage } from "@/pages/chat/chat-page";
import { AuditPage } from "@/pages/audit/audit-page";
import { LoginPage } from "@/pages/login";
import { ProgressionPage } from "@/pages/progression/progression-page";
import { ReportsPage } from "@/pages/reports/reports-page";
import { SettingsPage } from "@/pages/settings/settings-page";
import { ShopPage } from "@/pages/shop/shop-page";
import { isUuid } from "@/lib/uuid";
import { UserDetailPage } from "@/pages/users/user-detail";
import { UsersPage } from "@/pages/users/users-page";

export type RouterContext = { queryClient: QueryClient; transport: Transport };

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Outlet,
  errorComponent: RouteError,
});

const layoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "layout",
  beforeLoad: ({ context }) => requireAuth(context),
  component: Layout,
  errorComponent: RouteError,
});
const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  component: LoginPage,
});

// Each page is gated again at the route (direct URL) with the same role as its nav entry.
const page = (path: string, min: Role, element: ReactNode) =>
  createRoute({
    getParentRoute: () => layoutRoute,
    path,
    component: () => <RoleGate min={min}>{element}</RoleGate>,
  });

const routeTree = rootRoute.addChildren([
  loginRoute,
  layoutRoute.addChildren([
    createRoute({
      getParentRoute: () => layoutRoute,
      path: "/",
      component: () => (
        <RoleGate min={Role.MODERATOR}>
          <DashboardPage />
        </RoleGate>
      ),
    }),
    page("/users", Role.MODERATOR, <UsersPage />),
    page("/users/$id", Role.MODERATOR, <UserDetailPage />),
    page("/games", Role.MODERATOR, <GamesPage />),
    page("/games/$id", Role.MODERATOR, <GameDetailPage />),
    page("/reports", Role.MODERATOR, <ReportsPage />),
    createRoute({
      getParentRoute: () => layoutRoute,
      path: "/chat",
      validateSearch: (s: Record<string, unknown>): { user?: string } =>
        isUuid(s.user) ? { user: s.user } : {},
      component: () => (
        <RoleGate min={Role.MODERATOR}>
          <ChatPage />
        </RoleGate>
      ),
    }),
    page("/shop", Role.ADMIN, <ShopPage />),
    page("/settings", Role.ADMIN, <SettingsPage />),
    createRoute({
      getParentRoute: () => layoutRoute,
      path: "/audit",
      validateSearch: (s: Record<string, unknown>): { actor?: string } =>
        typeof s.actor === "string" && s.actor ? { actor: s.actor } : {},
      component: () => (
        <RoleGate min={Role.ADMIN}>
          <AuditPage />
        </RoleGate>
      ),
    }),
    page("/progression", Role.ADMIN, <ProgressionPage />),
  ]),
]);

/** The router owns the query client and transport so guards and hooks share one cache. */
export function createAppRouter(history?: RouterHistory, deps: Partial<RouterContext> = {}) {
  return createRouter({
    routeTree,
    basepath: "/admin",
    history,
    context: {
      queryClient: deps.queryClient ?? createQueryClient(),
      transport: deps.transport ?? createMonarchTransport({ scope: "admin" }),
    },
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
