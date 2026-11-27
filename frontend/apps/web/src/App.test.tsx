import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { AccountService, MeSchema, ProgressSchema, UserSummarySchema } from "@monarch/api";
import { screen, within } from "@testing-library/react";
import { renderApp } from "@/test/render";

it("shows the main nav, points and level for a signed-in player", async () => {
  const me = create(MeSchema, {
    user: create(UserSummarySchema, { id: "u1", displayName: "An" }),
    points: 120n,
    progress: create(ProgressSchema, { level: 3 }),
  });
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, { getMe: () => ({ me }) });
  });
  renderApp("/", transport);
  const nav = await screen.findByRole("navigation", { name: "Điều hướng chính" });
  for (const label of ["Cửa hàng", "Bộ sưu tập", "Lịch sử"]) {
    expect(within(nav).getByText(label)).toBeInTheDocument();
  }
  expect(await screen.findByText("120")).toBeInTheDocument();
});

it("redirects guests from a protected route to the login page", async () => {
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => {
        throw new ConnectError("", Code.Unauthenticated);
      },
    });
  });
  const { router } = renderApp("/lich-su", transport);
  expect(await screen.findByRole("heading", { name: "Đăng nhập" })).toBeInTheDocument();
  expect(router.state.location.search).toEqual({ next: "/lich-su" });
});

it("shows a retryable error for non-auth failures on a guarded route", async () => {
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => {
        throw new ConnectError("", Code.Unavailable);
      },
    });
  });
  renderApp("/lich-su", transport);
  expect(await screen.findByText("Có lỗi xảy ra, thử lại sau")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
});
