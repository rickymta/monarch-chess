import { createMonarchTransport } from "@monarch/api";
import type { Transport } from "@connectrpc/connect";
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
import { requireAuth } from "@/lib/auth";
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

// Auth pages: no layout, no login required. Task 2 replaces the placeholders.
const authPage = <P extends string>(
  path: P,
  title: string,
  validateSearch: (s: Record<string, unknown>) => Record<string, string | undefined> = nextSearch,
) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path,
    validateSearch,
    component: () => <PlaceholderPage title={title} />,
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

const routeTree = rootRoute.addChildren([
  authPage("/dang-nhap", "Đăng nhập"),
  authPage("/dang-ky", "Đăng ký"),
  authPage("/quen-mat-khau", "Quên mật khẩu"),
  authPage("/dat-lai-mat-khau", "Đặt lại mật khẩu", tokenSearch),
  authPage("/xac-minh-email", "Xác minh email", tokenSearch),
  layoutRoute.addChildren([
    page(layoutRoute, "/cua-hang", "Cửa hàng"),
    authedRoute.addChildren([
      page(authedRoute, "/", "Sảnh"),
      page(authedRoute, "/phong/$code", "Phòng"),
      page(authedRoute, "/van/$id", "Ván đấu"),
      page(authedRoute, "/lich-su", "Lịch sử"),
      page(authedRoute, "/ho-so", "Hồ sơ"),
      page(authedRoute, "/nguoi-choi/$id", "Người chơi"),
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
