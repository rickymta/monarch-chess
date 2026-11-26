import { render, screen } from "@testing-library/react";
import { createMemoryHistory } from "@tanstack/react-router";
import { App } from "./App";
import { createAppRouter } from "./router";

it("renders the admin shell with sidebar and dashboard", async () => {
  const router = createAppRouter(createMemoryHistory({ initialEntries: ["/admin/"] }));
  render(<App router={router} />);
  expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeInTheDocument();
  const nav = screen.getByRole("navigation", { name: "Điều hướng admin" });
  for (const label of ["Người dùng", "Ván đấu", "Báo cáo", "Cửa hàng", "Cài đặt", "Audit log"]) {
    expect(nav).toHaveTextContent(label);
  }
});
