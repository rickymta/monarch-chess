import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  AdminCatalogService,
  CatalogItemSchema,
  CatalogKind,
  ItemSalesSchema,
  type UpdateItemRequest,
} from "@monarch/api";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { createTestTransport, renderAdmin } from "@/test/render";

const items = [
  create(CatalogItemSchema, {
    id: "p1",
    kind: CatalogKind.PIECES_3D,
    name: "Quân vàng",
    price: 500n,
    enabled: true,
    sortOrder: 2,
    isDefault: true,
  }),
  create(CatalogItemSchema, {
    id: "p2",
    kind: CatalogKind.PIECES_3D,
    name: "Quân thưởng",
    price: 0n,
    enabled: true,
    sortOrder: 3,
    rewardOnly: true,
  }),
  create(CatalogItemSchema, {
    id: "b1",
    kind: CatalogKind.BOARD,
    name: "Bàn gỗ",
    price: 200n,
    enabled: false,
    sortOrder: 1,
  }),
];

function setup(opts: { onUpdate?: (r: UpdateItemRequest) => void; updateError?: string } = {}) {
  return createTestTransport({
    routes: ({ service }) => {
      service(AdminCatalogService, {
        listItems: () => ({ items }),
        updateItem: (req) => {
          opts.onUpdate?.(req);
          if (opts.updateError) throw new ConnectError(opts.updateError, Code.FailedPrecondition);
          return { item: items[0] };
        },
        getSalesStats: () => ({
          items: [
            create(ItemSalesSchema, {
              itemId: "p1",
              name: "Quân vàng",
              purchases: 3,
              pointsSpent: 1500n,
            }),
          ],
        }),
      });
    },
  });
}

describe("admin shop", () => {
  it("groups items by kind with badges and a sales chart", async () => {
    renderAdmin("/admin/shop", setup());
    expect(await screen.findByRole("heading", { name: "Quân 3D" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Bàn cờ" })).toBeInTheDocument();
    expect(screen.getByText("Mặc định")).toBeInTheDocument();
    expect(screen.getByText("Chỉ phần thưởng")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Doanh số theo điểm" })).toBeInTheDocument();
  });

  it("saves one row through updateItem", async () => {
    const calls: UpdateItemRequest[] = [];
    renderAdmin("/admin/shop", setup({ onUpdate: (r) => calls.push(r) }));
    const row = (await screen.findByDisplayValue("Bàn gỗ")).closest("tr")!;
    expect(within(row).getByRole("button", { name: "Lưu" })).toBeDisabled();
    fireEvent.change(within(row).getByLabelText("Giá"), { target: { value: "250" } });
    fireEvent.click(within(row).getByLabelText("Bật bán"));
    fireEvent.change(within(row).getByLabelText("Lý do (không bắt buộc)"), {
      target: { value: "Giảm giá" },
    });
    fireEvent.click(within(row).getByRole("button", { name: "Lưu" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({
      itemId: "b1",
      name: "Bàn gỗ",
      price: 250n,
      enabled: true,
      sortOrder: 1,
      reason: "Giảm giá",
    });
  });

  it("blocks invalid values client-side", async () => {
    renderAdmin("/admin/shop", setup());
    const row = (await screen.findByDisplayValue("Bàn gỗ")).closest("tr")!;
    fireEvent.change(within(row).getByLabelText("Tên"), { target: { value: "  " } });
    expect(within(row).getByRole("button", { name: "Lưu" })).toBeDisabled();
    fireEvent.change(within(row).getByLabelText("Tên"), { target: { value: "Bàn" } });
    fireEvent.change(within(row).getByLabelText("Giá"), { target: { value: "1000001" } });
    expect(within(row).getByRole("button", { name: "Lưu" })).toBeDisabled();
  });

  it("does not let the default item be disabled", async () => {
    renderAdmin("/admin/shop", setup());
    const row = (await screen.findByDisplayValue("Quân vàng")).closest("tr")!;
    expect(within(row).getByLabelText("Bật bán")).toBeDisabled();
  });

  it("shows an empty state when there are no items", async () => {
    renderAdmin(
      "/admin/shop",
      createTestTransport({
        routes: ({ service }) =>
          service(AdminCatalogService, {
            listItems: () => ({ items: [] }),
            getSalesStats: () => ({ items: [] }),
          }),
      }),
    );
    expect(await screen.findByText("Chưa có vật phẩm nào")).toBeInTheDocument();
  });

  it("shows the backend error on the row", async () => {
    renderAdmin("/admin/shop", setup({ updateError: "Không thể sửa vật phẩm này." }));
    const row = (await screen.findByDisplayValue("Quân vàng")).closest("tr")!;
    fireEvent.change(within(row).getByLabelText("Giá"), { target: { value: "600" } });
    fireEvent.click(within(row).getByRole("button", { name: "Lưu" }));
    expect(await screen.findByText("Không thể sửa vật phẩm này.")).toBeInTheDocument();
  });
});
