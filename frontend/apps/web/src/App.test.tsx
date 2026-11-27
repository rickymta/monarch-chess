import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { AccountService, MeSchema, ProgressSchema, UserSummarySchema } from "@monarch/api";
import { screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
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
  const nav = await screen.findByRole("navigation", { name: "Bảng điều khiển sảnh" });
  for (const label of ["Ghép trận", "Cửa hàng", "Khán đài"]) {
    expect(within(nav).getByRole("link", { name: label })).toBeInTheDocument();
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

afterEach(() => vi.unstubAllGlobals());

it("publishes the banner stack height so the board can leave room for it", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private cb: () => void) {}
      observe() {
        this.cb();
      }
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    height: 49,
  } as DOMRect);
  const me = create(MeSchema, {
    user: create(UserSummarySchema, { id: "u1", displayName: "An" }),
    emailVerified: false,
  });
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, { getMe: () => ({ me }) });
  });
  renderApp("/ho-so", transport);
  await screen.findByText("Email chưa xác minh — kiểm tra hộp thư để xác minh địa chỉ email.");
  const root = screen.getByRole("banner").parentElement!;
  expect(root.style.getPropertyValue("--mk-banner-h")).toBe("49px");
  vi.restoreAllMocks();
});
