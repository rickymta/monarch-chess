import { screen } from "@testing-library/react";
import { createTestTransport, renderAdmin } from "@/test/render";

it("renders the admin shell with sidebar and dashboard", async () => {
  renderAdmin("/admin/", createTestTransport());
  expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeInTheDocument();
  const nav = screen.getByRole("navigation", { name: "Điều hướng admin" });
  for (const label of [
    "Người dùng",
    "Ván đấu",
    "Báo cáo",
    "Cửa hàng",
    "Cài đặt",
    "Audit log",
    "Outbox tiến trình",
  ]) {
    expect(nav).toHaveTextContent(label);
  }
});

it("never opens a real WebSocket in tests", () => {
  expect(new WebSocket("ws://x")).not.toHaveProperty("readyState");
});
