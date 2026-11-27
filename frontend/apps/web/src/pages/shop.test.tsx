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
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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
              s2: {
                kind: "pieces2d",
                version: 1,
                format: "png",
                isDefault: false,
                files: { wk: "/wk.png", bq: "/bq.png" },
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
  item({ id: "s2", name: "Bộ Gỗ", price: 10n, sortOrder: 2 }),
  item({ id: "s1", name: "Bộ Mặc định", price: 0n, owned: true, isDefault: true, sortOrder: 1 }),
  item({ id: "s3", name: "Bộ Vàng", rewardOnly: true, sortOrder: 3 }),
  item({ id: "s4", name: "Bộ Ẩn", price: 5n, enabled: false, sortOrder: 4 }),
  item({ id: "s5", name: "Bộ Đắt", price: 500n, sortOrder: 5 }),
];

const me = create(MeSchema, {
  user: create(UserSummarySchema, { id: "u1", displayName: "An" }),
  emailVerified: true,
  points: 120n,
  loadout: create(LoadoutSchema, { pieces3d: "p1", pieces2d: "s1", board: "b1" }),
});

function transport(extra: { buy?: unknown; guest?: boolean } = {}) {
  return createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => {
        if (extra.guest) throw new ConnectError("no", Code.Unauthenticated);
        return { me };
      },
    });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(ShopService, {
      listCatalog: () => ({ items }),
      ...(extra.buy ? { buy: extra.buy } : {}),
    } as never);
  });
}

it("shows reward-only items without a buy button and hides disabled ones", async () => {
  renderApp("/cua-hang", transport());
  fireEvent.click(await screen.findByRole("tab", { name: "Quân 2D" }));
  await screen.findByText("Bộ Vàng");
  const card = screen.getByText("Bộ Vàng").closest("li") as HTMLElement;
  expect(within(card).getByText("Chỉ nhận qua phần thưởng")).toBeInTheDocument();
  expect(within(card).queryByRole("button", { name: "Mua" })).toBeNull();
  expect(screen.queryByText("Bộ Ẩn")).toBeNull();
  const owned = screen.getByText("Bộ Mặc định").closest("li") as HTMLElement;
  expect(within(owned).getByText("Đã có")).toBeInTheDocument();
  const pricey = screen.getByText("Bộ Đắt").closest("li") as HTMLElement;
  expect(within(pricey).getByRole("button", { name: "Không đủ điểm" })).toBeDisabled();
});

it("buys an item after confirming and reports success", async () => {
  const buy = vi.fn(() => ({ item: items[0], balance: 110n }));
  renderApp("/cua-hang", transport({ buy }));
  fireEvent.click(await screen.findByRole("tab", { name: "Quân 2D" }));
  const card = (await screen.findByText("Bộ Gỗ")).closest("li") as HTMLElement;
  fireEvent.click(within(card).getByRole("button", { name: "Mua" }));
  expect(screen.getByText("Mua Bộ Gỗ với 10 điểm?")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Xác nhận" }));
  await waitFor(() =>
    expect(buy).toHaveBeenCalledWith(expect.objectContaining({ itemId: "s2" }), expect.anything()),
  );
  expect(await screen.findByText("Đã mua Bộ Gỗ")).toBeInTheDocument();
});

it("shows the server error when buying fails", async () => {
  const buy = vi.fn(() => {
    throw new ConnectError("Bạn đã sở hữu vật phẩm này.", Code.AlreadyExists);
  });
  renderApp("/cua-hang", transport({ buy }));
  fireEvent.click(await screen.findByRole("tab", { name: "Quân 2D" }));
  const card = (await screen.findByText("Bộ Gỗ")).closest("li") as HTMLElement;
  fireEvent.click(within(card).getByRole("button", { name: "Mua" }));
  fireEvent.click(screen.getByRole("button", { name: "Xác nhận" }));
  expect(await screen.findByText("Bạn đã sở hữu vật phẩm này.")).toBeInTheDocument();
});

it("sends a guest to the login page when buying", async () => {
  const { router } = renderApp("/cua-hang", transport({ guest: true }));
  fireEvent.click(await screen.findByRole("tab", { name: "Quân 2D" }));
  const card = (await screen.findByText("Bộ Gỗ")).closest("li") as HTMLElement;
  fireEvent.click(within(card).getByRole("button", { name: "Mua" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/dang-nhap"));
  expect(router.state.location.search).toEqual({ next: "/cua-hang" });
});

it("switches tabs by kind", async () => {
  renderApp("/cua-hang", transport());
  fireEvent.click(await screen.findByRole("tab", { name: "Quân 2D" }));
  await screen.findByText("Bộ Gỗ");
  fireEvent.click(screen.getByRole("tab", { name: "Bàn" }));
  expect(screen.queryByText("Bộ Gỗ")).toBeNull();
});
