import { Role } from "@monarch/api";
import { screen, within } from "@testing-library/react";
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
