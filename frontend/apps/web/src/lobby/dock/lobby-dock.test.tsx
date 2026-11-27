import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import {
  AccountService,
  AuthService,
  GameService,
  LeaderboardService,
  MeSchema,
  ProgressSchema,
  RealtimeService,
  UserSummarySchema,
} from "@monarch/api";
import { TransportProvider } from "@connectrpc/connect-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ToastProvider } from "@/components/toast";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderApp } from "@/test/render";
import { LobbyDock } from "./lobby-dock";
import { LOBBY_ZONES } from "../zones";

class FakeWebSocket {
  onmessage = null;
  onclose = null;
  send = vi.fn();
  close = vi.fn();
}
beforeEach(() => {
  vi.stubGlobal("WebSocket", FakeWebSocket);
  window.localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

const makeMe = (emailVerified = true) =>
  create(MeSchema, {
    user: create(UserSummarySchema, { id: "u1", displayName: "An" }),
    emailVerified,
    points: 250n,
    progress: create(ProgressSchema, { level: 4 }),
  });

const member = (me = makeMe(), extra: Record<string, unknown> = {}) =>
  createRouterTransport(({ service }) => {
    service(AccountService, { getMe: () => ({ me }) });
    service(AuthService, { logout: () => ({}), ...extra } as never);
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(LeaderboardService, { getLeaderboard: () => ({ entries: [] }) } as never);
    service(GameService, { listLiveGames: () => ({ games: [] }) } as never);
  });

const dock = () => screen.findByRole("navigation", { name: "Bảng điều khiển sảnh" });

it("replaces the header, banner strip and phone tab bar on the lobby", async () => {
  const { container } = renderApp("/", member(makeMe(false)));
  await dock();
  expect(screen.queryByRole("banner")).toBeNull();
  expect(container.querySelector("header")).toBeNull();
  expect(screen.queryByRole("navigation", { name: "Điều hướng chính" })).toBeNull();
  expect(screen.queryByRole("navigation", { name: "Thanh tab" })).toBeNull();
  expect(screen.queryByText(/kiểm tra hộp thư/)).toBeNull();
  // The page title stays for assistive tech only.
  expect(screen.getByRole("heading", { level: 1, name: "Sảnh chờ" })).toHaveClass("sr-only");
  expect(container.querySelector(".app-shell")?.contains(await dock())).toBe(true);
});

it("keeps the header on other pages and has no dock there", async () => {
  renderApp("/ho-so", member());
  expect(await screen.findByRole("banner")).toBeInTheDocument();
  expect(screen.queryByRole("navigation", { name: "Bảng điều khiển sảnh" })).toBeNull();
});

it("has one button per LOBBY_ZONES entry, and marks the open zone with aria-current", async () => {
  renderApp("/?khu=khan-dai", member());
  const nav = await dock();
  const zones = within(nav).getByRole("group", { name: "Các khu" });
  const links = within(zones).getAllByRole("link");
  expect(links.map((a) => a.getAttribute("aria-label"))).toEqual(LOBBY_ZONES.map((z) => z.title));
  expect(links.map((a) => a.getAttribute("href"))).toEqual(LOBBY_ZONES.map((z) => `/?khu=${z.id}`));
  for (const z of LOBBY_ZONES) {
    const link = within(zones).getByRole("link", { name: z.title });
    expect(within(link).getAllByText(z.shortTitle).length).toBeGreaterThan(0);
    if (z.id === "khan-dai") expect(link).toHaveAttribute("aria-current", "page");
    else expect(link).not.toHaveAttribute("aria-current");
  }
});

it("shows points, level, and the brand link back to the hall", async () => {
  renderApp("/?khu=khan-dai", member());
  const nav = await dock();
  expect(await within(nav).findByText("250")).toBeInTheDocument();
  expect(within(nav).getByText("Cấp 4")).toBeInTheDocument();
  expect(within(nav).getByRole("link", { name: /Monarch/ })).toHaveAttribute("href", "/");
});

it("the account menu opens upwards with the account pages, Esc closes it and refocuses", async () => {
  renderApp("/", member());
  const nav = await dock();
  const button = await within(nav).findByRole("button", { name: "Tài khoản" });
  fireEvent.click(button);
  expect(within(nav).getByRole("link", { name: "Hồ sơ" })).toHaveAttribute("href", "/ho-so");
  expect(within(nav).getByRole("link", { name: "Lịch sử" })).toHaveAttribute("href", "/lich-su");
  expect(within(nav).getByRole("link", { name: "Bộ sưu tập" })).toHaveAttribute(
    "href",
    "/bo-suu-tap",
  );
  expect(within(nav).getByRole("button", { name: "Đăng xuất" }).parentElement).toHaveClass(
    "bottom-full",
  );
  fireEvent.keyDown(document, { key: "Escape" });
  expect(within(nav).queryByRole("link", { name: "Hồ sơ" })).toBeNull();
  expect(button).toHaveFocus();
});

it("logout from the dock leaves for the login page", async () => {
  const logout = vi.fn(() => ({}));
  const { router } = renderApp("/", member(makeMe(), { logout }));
  fireEvent.click(await screen.findByRole("button", { name: "Tài khoản" }));
  fireEvent.click(screen.getByRole("button", { name: "Đăng xuất" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/dang-nhap"));
  expect(logout).toHaveBeenCalled();
});

it("guests get Đăng nhập and Đăng ký in the dock (rendered alone: the route guard keeps them off the lobby)", async () => {
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => {
        throw new ConnectError("", Code.Unauthenticated);
      },
    });
  });
  const root = createRootRoute({ component: LobbyDock });
  const router = createRouter({
    routeTree: root.addChildren([createRoute({ getParentRoute: () => root, path: "/" })]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <TransportProvider transport={transport}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </QueryClientProvider>
    </TransportProvider>,
  );
  const nav = await dock();
  expect(await within(nav).findByRole("link", { name: "Đăng nhập" })).toHaveAttribute(
    "href",
    "/dang-nhap",
  );
  expect(within(nav).getByRole("link", { name: "Đăng ký" })).toHaveAttribute("href", "/dang-ky");
  expect(within(nav).queryByRole("button", { name: "Tài khoản" })).toBeNull();
});

it("an unverified email is a warning button; its popover resends, Esc closes it", async () => {
  const resend = vi.fn(() => ({}));
  renderApp("/", member(makeMe(false), { resendVerificationEmail: resend }));
  const nav = await dock();
  const warn = await within(nav).findByRole("button", { name: "Email chưa xác minh" });
  expect(warn).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(warn);
  expect(warn).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(within(nav).getByRole("button", { name: "Gửi lại" }));
  await waitFor(() => expect(resend).toHaveBeenCalledTimes(1));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(within(nav).queryByRole("button", { name: "Gửi lại" })).toBeNull();
  expect(warn).toHaveFocus();
});

it("has no warning for a verified email", async () => {
  renderApp("/", member());
  const nav = await dock();
  await within(nav).findByText("250");
  expect(within(nav).queryByRole("button", { name: "Email chưa xác minh" })).toBeNull();
});

it("tabs through brand, zones, then status, in that order", async () => {
  renderApp("/", member());
  const nav = await dock();
  await within(nav).findByRole("button", { name: "Tài khoản" });
  const order = Array.from(nav.querySelectorAll<HTMLElement>("a, button")).map(
    (el) => el.getAttribute("aria-label") ?? el.textContent,
  );
  expect(order[0]).toMatch(/Monarch/);
  expect(order.slice(1, 1 + LOBBY_ZONES.length)).toEqual(LOBBY_ZONES.map((z) => z.title));
  expect(order[order.length - 1]).toBe("Tài khoản");
});

it("the chat is a sibling outside the dock, so it cannot cover it", async () => {
  renderApp("/", member());
  const nav = await dock();
  const chat = await screen.findByRole("region", { name: "Chat sảnh" });
  expect(nav.contains(chat)).toBe(false);
  expect(chat.contains(nav)).toBe(false);
});

it("while a zone is open the chat is marked so phones can hide it above the dock", async () => {
  renderApp("/?khu=ghep-tran", member());
  const chat = await screen.findByRole("region", { name: "Chat sảnh" });
  expect(chat).toHaveClass("lobby-chat--in-zone");
});
