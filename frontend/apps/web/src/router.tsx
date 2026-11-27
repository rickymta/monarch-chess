import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  type RouterHistory,
} from "@tanstack/react-router";
import { Layout } from "@/components/layout";
import { RequireAuth } from "@/lib/auth";
import { PlaceholderPage } from "@/pages/placeholder";

const rootRoute = createRootRoute({ component: Outlet });
const layoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "layout",
  component: Layout,
});

const nextSearch = (s: Record<string, unknown>): { next?: string } =>
  typeof s.next === "string" ? { next: s.next } : {};

// Auth pages: no layout, no login required. Task 2 replaces the placeholders.
const authPage = (path: string, title: string) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path,
    validateSearch: nextSearch,
    component: () => <PlaceholderPage title={title} />,
  });

// Pages inside the layout; `public` pages skip the login requirement.
const page = (path: string, title: string, isPublic = false) =>
  createRoute({
    getParentRoute: () => layoutRoute,
    path,
    component: () => {
      const content = <PlaceholderPage title={title} />;
      return isPublic ? content : <RequireAuth>{content}</RequireAuth>;
    },
  });

const routeTree = rootRoute.addChildren([
  authPage("/dang-nhap", "Đăng nhập"),
  authPage("/dang-ky", "Đăng ký"),
  authPage("/quen-mat-khau", "Quên mật khẩu"),
  authPage("/dat-lai-mat-khau", "Đặt lại mật khẩu"),
  authPage("/xac-minh-email", "Xác minh email"),
  layoutRoute.addChildren([
    page("/", "Sảnh"),
    page("/phong/$code", "Phòng"),
    page("/van/$id", "Ván đấu"),
    page("/lich-su", "Lịch sử"),
    page("/ho-so", "Hồ sơ"),
    page("/nguoi-choi/$id", "Người chơi"),
    page("/cua-hang", "Cửa hàng", true),
    page("/bo-suu-tap", "Bộ sưu tập"),
  ]),
]);

export function createAppRouter(history?: RouterHistory) {
  return createRouter({ routeTree, history });
}
