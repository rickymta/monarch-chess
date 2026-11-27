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
  item({ id: "s6", name: "Bộ Đã Mua", price: 7n, owned: true, sortOrder: 6 }),
  item({ id: "s7", name: "Bộ Tặng", price: 0n, sortOrder: 7 }),
  item({ id: "p1", kind: CatalogKind.PIECES_3D, name: "Quân Gốc", owned: true, isDefault: true }),
  item({ id: "p2", kind: CatalogKind.PIECES_3D, name: "Quân Vàng", price: 30n, sortOrder: 2 }),
];

const me = create(MeSchema, {
  user: create(UserSummarySchema, { id: "u1", displayName: "An" }),
  emailVerified: true,
  points: 120n,
  loadout: create(LoadoutSchema, { pieces3d: "p1", pieces2d: "s1", board: "b1" }),
});

function transport(extra: { buy?: unknown; guest?: boolean; setLoadout?: unknown } = {}) {
  return createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => {
        if (extra.guest) throw new ConnectError("no", Code.Unauthenticated);
        return { me };
      },
      ...(extra.setLoadout ? { setLoadout: extra.setLoadout } : {}),
    } as never);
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
  expect(within(owned).getByText("Đang dùng")).toBeInTheDocument();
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

it("shows Đang dùng for the equipped item and Dùng for other owned ones", async () => {
  const setLoadout = vi.fn(() => ({
    me: create(MeSchema, {
      ...me,
      loadout: create(LoadoutSchema, { pieces3d: "p1", pieces2d: "s6", board: "b1" }),
    }),
  }));
  renderApp("/cua-hang", transport({ setLoadout }));
  fireEvent.click(await screen.findByRole("tab", { name: "Quân 2D" }));
  const equipped = (await screen.findByText("Bộ Mặc định")).closest("li") as HTMLElement;
  expect(within(equipped).getByText("Đang dùng")).toBeInTheDocument();
  const other = screen.getByText("Bộ Đã Mua").closest("li") as HTMLElement;
  fireEvent.click(within(other).getByRole("button", { name: "Dùng" }));
  await waitFor(() =>
    expect(setLoadout).toHaveBeenCalledWith(
      expect.objectContaining({
        loadout: expect.objectContaining({ pieces3d: "p1", pieces2d: "s6", board: "b1" }),
      }),
      expect.anything(),
    ),
  );
  expect(await screen.findByText("Đã đổi bộ đang dùng")).toBeInTheDocument();
  await waitFor(() => expect(within(other).getByText("Đang dùng")).toBeInTheDocument());
  expect(within(other).getByText("Đang dùng")).toHaveFocus();
});

it("shows free items as Miễn phí and confirms with Nhận", async () => {
  const buy = vi.fn(() => ({ item: items[6], balance: 120n }));
  renderApp("/cua-hang", transport({ buy }));
  fireEvent.click(await screen.findByRole("tab", { name: "Quân 2D" }));
  const card = (await screen.findByText("Bộ Tặng")).closest("li") as HTMLElement;
  expect(within(card).getByText("Miễn phí")).toBeInTheDocument();
  fireEvent.click(within(card).getByRole("button", { name: "Nhận" }));
  expect(screen.getByText("Nhận Bộ Tặng miễn phí?")).toBeInTheDocument();
  expect(screen.getByRole("dialog", { name: "Xác nhận nhận" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Xác nhận" }));
  await waitFor(() =>
    expect(buy).toHaveBeenCalledWith(expect.objectContaining({ itemId: "s7" }), expect.anything()),
  );
});

it("previews a 2D item in a dialog with its buy action", async () => {
  renderApp("/cua-hang", transport());
  fireEvent.click(await screen.findByRole("tab", { name: "Quân 2D" }));
  fireEvent.click(await screen.findByRole("button", { name: "Xem trước Bộ Gỗ" }));
  const dialog = await screen.findByRole("dialog", { name: "Xem trước Bộ Gỗ" });
  expect(await within(dialog).findByRole("grid", { name: "Bàn cờ" })).toBeInTheDocument();
  expect(within(dialog).getByRole("button", { name: "Mua" })).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Đóng" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("says 3D is unsupported when previewing a 3D item without WebGL", async () => {
  renderApp("/cua-hang", transport());
  fireEvent.click(await screen.findByRole("button", { name: "Xem trước Quân Vàng" }));
  const dialog = await screen.findByRole("dialog", { name: "Xem trước Quân Vàng" });
  expect(within(dialog).getByText("Thiết bị không hỗ trợ xem 3D")).toBeInTheDocument();
  expect(within(dialog).queryByRole("grid")).toBeNull();
});

it("buys from the preview: closes it and confirms in the buy dialog", async () => {
  const buy = vi.fn(() => ({ item: items[0], balance: 110n }));
  renderApp("/cua-hang", transport({ buy }));
  fireEvent.click(await screen.findByRole("tab", { name: "Quân 2D" }));
  fireEvent.click(await screen.findByRole("button", { name: "Xem trước Bộ Gỗ" }));
  const preview = await screen.findByRole("dialog", { name: "Xem trước Bộ Gỗ" });
  fireEvent.click(within(preview).getByRole("button", { name: "Mua" }));
  expect(screen.queryByRole("dialog", { name: "Xem trước Bộ Gỗ" })).toBeNull();
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(screen.getByRole("dialog", { name: "Xác nhận mua" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Xác nhận" }));
  await waitFor(() =>
    expect(buy).toHaveBeenCalledWith(expect.objectContaining({ itemId: "s2" }), expect.anything()),
  );
});

it("shows Mặc định, not a free grant, for default items to guests", async () => {
  renderApp("/cua-hang", transport({ guest: true }));
  fireEvent.click(await screen.findByRole("tab", { name: "Quân 2D" }));
  const card = (await screen.findByText("Bộ Mặc định")).closest("li") as HTMLElement;
  expect(within(card).getByText("Mặc định")).toBeInTheDocument();
  expect(within(card).queryByRole("button", { name: "Nhận" })).toBeNull();
});
