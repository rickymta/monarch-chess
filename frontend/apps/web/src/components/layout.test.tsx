import { create } from "@bufbuild/protobuf";
import { createRouterTransport } from "@connectrpc/connect";
import {
  AccountService,
  GameService,
  LeaderboardService,
  MeSchema,
  RealtimeService,
  UserSummarySchema,
} from "@monarch/api";
import { Code, ConnectError } from "@connectrpc/connect";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LOBBY_ZONES } from "@/lobby/zones";
import { renderApp } from "@/test/render";

class FakeWebSocket {
  onmessage = null;
  onclose = null;
  send = vi.fn();
  close = vi.fn();
}
beforeEach(() => vi.stubGlobal("WebSocket", FakeWebSocket));
afterEach(() => vi.unstubAllGlobals());

const transport = () =>
  createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => ({
        me: create(MeSchema, {
          user: create(UserSummarySchema, { id: "u1", displayName: "An" }),
          emailVerified: true,
        }),
      }),
    } as never);
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(LeaderboardService, { getLeaderboard: () => ({ entries: [] }) } as never);
    service(GameService, { listLiveGames: () => ({ games: [] }) } as never);
  });

const labels = (nav: HTMLElement) =>
  within(nav)
    .getAllByRole("link")
    .map((a) => a.getAttribute("aria-label"));

const titles = LOBBY_ZONES.map((z) => z.title);

it("navigation: on other pages the header bar and phone tabs list the zones, avatar menu the account pages", async () => {
  renderApp("/ho-so", transport());
  const desktop = await screen.findByRole("navigation", { name: "Điều hướng chính" });
  expect(labels(desktop)).toEqual(titles);
  const hrefs = within(desktop)
    .getAllByRole("link")
    .map((a) => a.getAttribute("href"));
  expect(hrefs).toEqual(LOBBY_ZONES.map((z) => `/?khu=${z.id}`));
  const bottom = screen.getByRole("navigation", { name: "Thanh tab" });
  expect(labels(bottom)).toEqual(titles);
  expect(screen.queryByRole("navigation", { name: "Bảng điều khiển sảnh" })).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "Tài khoản" }));
  expect(screen.getByRole("link", { name: "Hồ sơ" })).toHaveAttribute("href", "/ho-so");
  expect(screen.getByRole("link", { name: "Lịch sử" })).toHaveAttribute("href", "/lich-su");
  expect(screen.getByRole("link", { name: "Bộ sưu tập" })).toHaveAttribute("href", "/bo-suu-tap");
});

it("highlights a zone's item on the zone's own page", async () => {
  renderApp("/bang-xep-hang", transport());
  const desktop = await screen.findByRole("navigation", { name: "Điều hướng chính" });
  const item = within(desktop).getByRole("link", { name: "Bảng xếp hạng" });
  expect(item).toHaveAttribute("aria-current", "true");
  expect(item).toHaveAttribute("data-active", "true");
  expect(within(desktop).getByRole("link", { name: "Ghép trận" })).not.toHaveAttribute(
    "aria-current",
  );
});

it("highlights the zone whose panel is open on the lobby", async () => {
  renderApp("/?khu=khan-dai", transport());
  const desktop = await screen.findByRole("navigation", { name: "Bảng điều khiển sảnh" });
  expect(within(desktop).getByRole("link", { name: "Khán đài" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

it("sends guests to the zone's own page when it has one", async () => {
  const guest = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => {
        throw new ConnectError("", Code.Unauthenticated);
      },
    });
  });
  renderApp("/cua-hang", guest);
  const desktop = await screen.findByRole("navigation", { name: "Điều hướng chính" });
  for (const z of LOBBY_ZONES) {
    await waitFor(() =>
      expect(within(desktop).getByRole("link", { name: z.title })).toHaveAttribute(
        "href",
        "page" in z ? z.page : `/?khu=${z.id}`,
      ),
    );
  }
});

it("keeps header and tab bar as direct children of the app shell (hidden in room fullscreen)", async () => {
  const { container } = renderApp("/ho-so", transport());
  const tabs = await screen.findByRole("navigation", { name: "Thanh tab" });
  const shell = container.querySelector(".app-shell");
  expect(tabs.parentElement).toBe(shell);
  expect(container.querySelector("header")?.parentElement).toBe(shell);
  expect(container.querySelector(".app-banners")?.parentElement).toBe(shell);
});
