import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  type RouterHistory,
} from "@tanstack/react-router";
import { Layout } from "@/components/layout";
import { DashboardPage } from "@/pages/dashboard";
import { LoginPage } from "@/pages/login";
import { PlaceholderPage } from "@/pages/placeholder";

const rootRoute = createRootRoute({ component: Outlet });

const layoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "layout",
  component: Layout,
});
const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  component: LoginPage,
});

const page = (path: string, title: string) =>
  createRoute({
    getParentRoute: () => layoutRoute,
    path,
    component: () => <PlaceholderPage title={title} />,
  });

const routeTree = rootRoute.addChildren([
  loginRoute,
  layoutRoute.addChildren([
    createRoute({ getParentRoute: () => layoutRoute, path: "/", component: DashboardPage }),
    page("/users", "Người dùng"),
    page("/games", "Ván đấu"),
    page("/reports", "Báo cáo"),
    page("/shop", "Cửa hàng"),
    page("/settings", "Cài đặt"),
    page("/audit", "Audit log"),
  ]),
]);

export function createAppRouter(history?: RouterHistory) {
  return createRouter({ routeTree, basepath: "/admin", history });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
