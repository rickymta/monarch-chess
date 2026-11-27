import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import {
  AccountService,
  CatalogItemSchema,
  CatalogKind,
  LoadoutSchema,
  MeSchema,
  RealtimeService,
  ShopService,
  UserSummarySchema,
} from "@monarch/api";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderApp } from "@/test/render";

class FakeWebSocket {
  onmessage = null;
  onclose = null;
  send = vi.fn();
  close = vi.fn();
}

beforeEach(() => {
  vi.stubGlobal("WebSocket", FakeWebSocket);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.endsWith("manifest.json")
        ? new Response(
            JSON.stringify({
              b1: {
                kind: "board",
                version: 1,
                format: "json",
                isDefault: true,
                files: { theme: "/t.json" },
              },
            }),
          )
        : new Response(
            JSON.stringify({ light: "#eee", dark: "#555", frame: "#222", trim: "#aa8" }),
          ),
    ),
  );
});
afterEach(() => vi.unstubAllGlobals());

const item = (over: Record<string, unknown>) =>
  create(CatalogItemSchema, { kind: CatalogKind.PIECES_2D, enabled: true, ...over });

const items = [
  item({ id: "s1", name: "Bộ Mặc định", owned: true, isDefault: true }),
  item({ id: "s2", name: "Bộ Gỗ", owned: true }),
  item({ id: "s9", name: "Bộ Chưa Có", price: 10n }),
  item({ id: "p1", kind: CatalogKind.PIECES_3D, name: "Quân Gốc", owned: true, isDefault: true }),
  item({ id: "b1", kind: CatalogKind.BOARD, name: "Bàn Gỗ", owned: true, isDefault: true }),
];

const me = create(MeSchema, {
  user: create(UserSummarySchema, { id: "u1", displayName: "An" }),
  emailVerified: true,
  loadout: create(LoadoutSchema, { pieces3d: "p1", pieces2d: "s1", board: "b1" }),
});

it("lists owned items, marks the current one and changes only the clicked field", async () => {
  const setLoadout = vi.fn((req: { loadout?: { pieces2d: string } }) => ({
    me: create(MeSchema, {
      ...me,
      loadout: create(LoadoutSchema, {
        pieces3d: "p1",
        pieces2d: req.loadout?.pieces2d,
        board: "b1",
      }),
    }),
  }));
  renderApp(
    "/bo-suu-tap",
    createRouterTransport(({ service }) => {
      service(AccountService, { getMe: () => ({ me }), setLoadout } as never);
      service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
      service(ShopService, { listCatalog: () => ({ items }) } as never);
    }),
  );
  await screen.findByText("Bộ Gỗ");
  expect(screen.getByText(/mẫu mặc định của bạn/)).toBeInTheDocument();
  expect(screen.queryByText("Bộ Chưa Có")).toBeNull();
  expect(screen.getByRole("button", { name: /Bộ Mặc định/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  fireEvent.click(screen.getByRole("button", { name: /Bộ Gỗ/ }));
  await waitFor(() =>
    expect(setLoadout).toHaveBeenCalledWith(
      expect.objectContaining({
        loadout: expect.objectContaining({ pieces3d: "p1", pieces2d: "s2", board: "b1" }),
      }),
      expect.anything(),
    ),
  );
  expect(await screen.findByText("Đã đổi bộ đang dùng")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Bộ Gỗ/ })).toHaveAttribute("aria-pressed", "true");
});

it("shows a loading line, not the empty text, while the catalog loads", async () => {
  renderApp(
    "/bo-suu-tap",
    createRouterTransport(({ service }) => {
      service(AccountService, { getMe: () => ({ me }) } as never);
      service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
      service(ShopService, { listCatalog: () => new Promise(() => {}) } as never);
    }),
  );
  expect(await screen.findByText("Đang tải bộ sưu tập")).toBeInTheDocument();
  expect(screen.queryByText("Chưa có vật phẩm nào.")).toBeNull();
});

it("shows only the error, not the empty text, when the catalog fails", async () => {
  renderApp(
    "/bo-suu-tap",
    createRouterTransport(({ service }) => {
      service(AccountService, { getMe: () => ({ me }) } as never);
      service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
      service(ShopService, {
        listCatalog: () => {
          throw new ConnectError("Lỗi máy chủ", Code.InvalidArgument);
        },
      } as never);
    }),
  );
  expect(await screen.findByText("Lỗi máy chủ")).toBeInTheDocument();
  expect(screen.queryByText("Chưa có vật phẩm nào.")).toBeNull();
});

it("keeps the stored 2D/3D preference when choosing items", async () => {
  window.localStorage.removeItem("monarch.boardMode");
  renderApp(
    "/bo-suu-tap",
    createRouterTransport(({ service }) => {
      service(AccountService, { getMe: () => ({ me }), setLoadout: () => ({ me }) } as never);
      service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
      service(ShopService, { listCatalog: () => ({ items }) } as never);
    }),
  );
  fireEvent.click(await screen.findByRole("button", { name: /Bộ Gỗ/ }));
  expect(window.localStorage.getItem("monarch.boardMode")).toBeNull();
  expect(screen.getByRole("button", { name: /Quân Gốc/ })).toBeInTheDocument();
  expect(screen.getByText("Bộ Gỗ")).toHaveAttribute("title", "Bộ Gỗ");
});

it("on mobile the preview is a collapsed toggle that mounts the board only when open", async () => {
  renderApp(
    "/bo-suu-tap",
    createRouterTransport(({ service }) => {
      service(AccountService, { getMe: () => ({ me }) } as never);
      service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
      service(ShopService, { listCatalog: () => ({ items }) } as never);
    }),
  );
  const toggle = await screen.findByRole("button", { name: "Xem trước bộ đang dùng" });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("grid", { name: "Bàn cờ" })).toBeNull();
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(await screen.findByRole("grid", { name: "Bàn cờ" })).toBeInTheDocument();
  fireEvent.click(toggle);
  expect(screen.queryByRole("grid", { name: "Bàn cờ" })).toBeNull();
});

it("does not guard the wheel or show the zoom hint while the preview is 2D", async () => {
  renderApp(
    "/bo-suu-tap",
    createRouterTransport(({ service }) => {
      service(AccountService, { getMe: () => ({ me }) } as never);
      service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
      service(ShopService, { listCatalog: () => ({ items }) } as never);
    }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Xem trước bộ đang dùng" }));
  const grid = await screen.findByRole("grid", { name: "Bàn cờ" });
  const seen = vi.fn();
  grid.addEventListener("wheel", seen);
  fireEvent.wheel(grid, { deltaY: 100 });
  expect(seen).toHaveBeenCalled();
  expect(screen.queryByText(/Giữ Ctrl/)).toBeNull();
});
