import { create } from "@bufbuild/protobuf";
import { CatalogItemSchema, CatalogKind, LoadoutSchema } from "@monarch/api";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, expect, it, vi } from "vitest";

vi.mock("@/shop/showcase-3d", () => ({
  default: ({ setId, autoRotate }: { setId: string; autoRotate: boolean }) => (
    <canvas data-testid="showcase" data-set={setId} data-rotate={String(autoRotate)} />
  ),
}));
vi.mock("@/catalog/loadout-preview", () => ({
  LoadoutPreview: () => <div data-testid="board-preview" />,
}));

import { ShowroomStage } from "./showroom-stage";

beforeAll(() => {
  // Pretend WebGL exists so the 3D controls render (hasWebGL probes once per module load).
  vi.stubGlobal("WebGLRenderingContext", class {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);
});

const items = [
  create(CatalogItemSchema, {
    id: "p1",
    kind: CatalogKind.PIECES_3D,
    name: "Quân Gốc",
    isDefault: true,
  }),
  create(CatalogItemSchema, { id: "b1", kind: CatalogKind.BOARD, name: "Bàn Gỗ", isDefault: true }),
];
const loadout = create(LoadoutSchema, { pieces3d: "p1", board: "b1" });

it("shows a rotating showcase for a 3D set, with stop and zoom controls", async () => {
  render(
    <ShowroomStage
      item={items[0]!}
      allItems={items}
      loadout={loadout}
      actions={<span>act</span>}
    />,
  );
  expect(screen.getByRole("heading", { name: "Quân Gốc" })).toBeInTheDocument();
  const canvas = await screen.findByTestId("showcase");
  expect(canvas).toHaveAttribute("data-rotate", "true");
  const rotate = screen.getByRole("button", { name: "Tự xoay" });
  expect(rotate).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(rotate);
  expect(rotate).toHaveAttribute("aria-pressed", "false");
  expect(canvas).toHaveAttribute("data-rotate", "false");
  const seen: WheelEvent[] = [];
  canvas.addEventListener("wheel", (e) => seen.push(e));
  fireEvent.click(screen.getByRole("button", { name: "Phóng to" }));
  expect(seen[0]?.ctrlKey).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Trên bàn" }));
  expect(screen.getByTestId("board-preview")).toBeInTheDocument();
});

it("shows the board view for other kinds", () => {
  render(
    <ShowroomStage
      item={items[1]!}
      allItems={items}
      loadout={loadout}
      actions={<span>act</span>}
    />,
  );
  expect(screen.getByTestId("board-preview")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Trưng bày" })).toBeNull();
});
