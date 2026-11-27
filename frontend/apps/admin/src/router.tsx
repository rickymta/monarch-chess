import type { Transport } from "@connectrpc/connect";
import { createMonarchTransport } from "@monarch/api";
import { QueryClient } from "@tanstack/react-query";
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
import { LoginPage } from "@/pages/login";
import { PlaceholderPage } from "@/pages/placeholder";

export type RouterContext = { queryClient: QueryClient; transport: Transport };

const rootRoute = createRootRouteWithContext<RouterContext>()({ component: Outlet, errorComponent: RouteError });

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
const page = (path: string, title: string, min: Role) =>
  createRoute({
    getParentRoute: () => layoutRoute,
    path,
    component: () => (
      <RoleGate min={min}>
        <PlaceholderPage title={title} />
      </RoleGate>
    ),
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
    page("/users", "Người dùng", Role.MODERATOR),
    page("/users/$id", "Chi tiết người dùng", Role.MODERATOR),
    page("/games", "Ván đấu", Role.MODERATOR),
    page("/games/$id", "Chi tiết ván đấu", Role.MODERATOR),
    page("/reports", "Báo cáo", Role.MODERATOR),
    page("/shop", "Cửa hàng", Role.ADMIN),
    page("/settings", "Cài đặt", Role.ADMIN),
    page("/audit", "Audit log", Role.ADMIN),
    page("/progression", "Outbox tiến trình", Role.ADMIN),
  ]),
]);

/** The router owns the query client and transport so guards and hooks share one cache. */
export function createAppRouter(
  history?: RouterHistory,
  deps: Partial<RouterContext> = {},
) {
  return createRouter({
    routeTree,
    basepath: "/admin",
    history,
    context: {
      queryClient: deps.queryClient ?? new QueryClient(),
      transport: deps.transport ?? createMonarchTransport(),
    },
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
