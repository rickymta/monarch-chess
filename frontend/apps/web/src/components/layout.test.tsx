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
import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
    .map((a) => a.textContent?.trim());

it("navigation order: desktop links, phone bottom bar, avatar menu", async () => {
  renderApp("/", transport());
  const desktop = await screen.findByRole("navigation", { name: "Điều hướng chính" });
  expect(labels(desktop)).toEqual([
    "Sảnh",
    "Xem live",
    "Xếp hạng",
    "Cửa hàng",
    "Bộ sưu tập",
    "Lịch sử",
  ]);
  const bottom = screen.getByRole("navigation", { name: "Thanh tab" });
  expect(labels(bottom)).toEqual(["Sảnh", "Xem live", "Xếp hạng", "Cửa hàng", "Lịch sử"]);
  fireEvent.click(await screen.findByRole("button", { name: "Tài khoản" }));
  expect(screen.getByRole("link", { name: "Hồ sơ" })).toBeInTheDocument();
  const menuLink = screen
    .getAllByRole("link", { name: "Bộ sưu tập" })
    .find((a) => !desktop.contains(a));
  expect(menuLink).toHaveAttribute("href", "/bo-suu-tap");
});
