import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import {
  AccountService,
  AdminStatsService,
  AuthService,
  GetDashboardResponseSchema,
  GetMeResponseSchema,
  MeSchema,
  RealtimeService,
  Role,
  UserSummarySchema,
} from "@monarch/api";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { createTestTransport, renderAdmin } from "@/test/render";

it("sends a guest to the login page", async () => {
  const { router } = renderAdmin("/admin/users", createTestTransport({ role: null }));
  expect(await screen.findByRole("heading", { name: "Đăng nhập" })).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/login");
});

it("tells a player they have no admin rights and offers logout", async () => {
  renderAdmin("/admin/", createTestTransport({ role: Role.PLAYER }));
  expect(
    await screen.findByRole("heading", { name: "Tài khoản này không có quyền quản trị" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Đăng xuất" })).toBeInTheDocument();
  expect(screen.queryByRole("navigation", { name: "Điều hướng admin" })).not.toBeInTheDocument();
});

it("hides admin-only links from a moderator and blocks the direct URL", async () => {
  renderAdmin("/admin/settings", createTestTransport({ role: Role.MODERATOR }));
  expect(await screen.findByText("Bạn không có quyền xem trang này")).toBeInTheDocument();
  const nav = screen.getByRole("navigation", { name: "Điều hướng admin" });
  for (const label of ["Cài đặt", "Cửa hàng", "Audit log", "Outbox tiến trình"]) {
    expect(within(nav).queryByText(label)).not.toBeInTheDocument();
  }
  for (const label of ["Dashboard", "Người dùng", "Ván đấu", "Báo cáo"]) {
    expect(within(nav).getByText(label)).toBeInTheDocument();
  }
});

it("goes to login when the session expires while signed in", async () => {
  let expired = false;
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => {
        if (expired) throw new ConnectError("Bạn cần đăng nhập", Code.Unauthenticated);
        return create(GetMeResponseSchema, {
          me: create(MeSchema, {
            user: create(UserSummarySchema, {
              id: "u1",
              displayName: "Quản trị",
              role: Role.ADMIN,
            }),
          }),
        });
      },
    });
    service(AdminStatsService, { getDashboard: () => create(GetDashboardResponseSchema, {}) });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
  });
  const { router } = renderAdmin("/admin/", transport);
  expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeInTheDocument();
  expired = true;
  await act(() => router.options.context.queryClient.invalidateQueries());
  expect(await screen.findByRole("heading", { name: "Đăng nhập" })).toBeInTheDocument();
  expect(screen.queryByText("Tài khoản này không có quyền quản trị")).not.toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/login");
});

it("sends signed-in staff away from the login page", async () => {
  const { router } = renderAdmin("/admin/login", createTestTransport({ role: Role.MODERATOR }));
  expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/");
});

it("keeps the session and toasts when logout fails", async () => {
  const transport = createTestTransport({
    routes: (r) =>
      r.service(AuthService, {
        logout: () => {
          throw new ConnectError("x", Code.Unavailable);
        },
      }),
  });
  const { router } = renderAdmin("/admin/", transport);
  fireEvent.click(await screen.findByRole("button", { name: "Đăng xuất" }));
  expect(await screen.findByText("Đã có lỗi, vui lòng thử lại.")).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/");
});
