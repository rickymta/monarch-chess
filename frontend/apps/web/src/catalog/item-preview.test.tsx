import { CatalogKind, type CatalogItem } from "@monarch/api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ItemPreview } from "./item-preview";

const mocks = vi.hoisted(() => ({
  thumb: { status: "unsupported" } as { url?: string; status: string },
}));

vi.mock("@/shop/thumbs/use-thumbnail", () => ({ useThumbnail: () => mocks.thumb }));

const ROYAL = { light: "#d0ae79", dark: "#6f3841", frame: "#472221", trim: "#b57c36" };
const MANIFEST = { royal: { kind: "board", version: 1, files: { theme: "/royal.json" } } };

const item = (id: string, kind: CatalogKind, name = id) =>
  ({ id, kind, name }) as unknown as CatalogItem;

function view(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  mocks.thumb = { status: "unsupported" };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: string) =>
      u.endsWith("manifest.json")
        ? new Response(JSON.stringify(MANIFEST))
        : new Response(JSON.stringify(ROYAL)),
    ),
  );
});

afterEach(() => vi.unstubAllGlobals());

it("shows the crown icon for a 3D set without a thumbnail", () => {
  const { container } = view(
    <ItemPreview item={item("classic", CatalogKind.PIECES_3D, "Cổ điển")} />,
  );
  expect(screen.queryByRole("img")).toBeNull();
  expect(container.querySelector("svg[aria-hidden='true']")).not.toBeNull();
});

it("shows a pulsing frame while the thumbnail loads", () => {
  mocks.thumb = { status: "loading" };
  const { container } = view(<ItemPreview item={item("classic", CatalogKind.PIECES_3D)} />);
  expect(container.querySelector(".animate-pulse")).not.toBeNull();
});

it("shows the rendered image for a 3D set", () => {
  mocks.thumb = { status: "ready", url: "blob:x" };
  view(<ItemPreview item={item("classic", CatalogKind.PIECES_3D, "Cổ điển")} />);
  const img = screen.getByAltText("Cổ điển: xem trước 3D");
  expect(img.getAttribute("src")).toBe("blob:x");
});

it("falls back to the swatch for a board without a thumbnail", async () => {
  view(<ItemPreview item={item("royal", CatalogKind.BOARD)} />);
  await waitFor(() => expect(screen.getByTestId("board-swatch")).toBeTruthy());
});

it("shows the rendered image for a board", () => {
  mocks.thumb = { status: "ready", url: "blob:b" };
  view(<ItemPreview item={item("royal", CatalogKind.BOARD, "Hoàng gia")} />);
  expect(screen.getByAltText("Hoàng gia: xem trước 3D")).toBeTruthy();
  expect(screen.queryByTestId("board-swatch")).toBeNull();
});

it("renders no div, so it is valid inside a button", async () => {
  mocks.thumb = { status: "ready", url: "blob:x" };
  const a = view(<ItemPreview item={item("classic", CatalogKind.PIECES_3D)} />);
  expect(a.container.querySelector("div div")).toBeNull();
  expect(a.container.querySelector("div > div")).toBeNull();
  a.unmount();
  mocks.thumb = { status: "unsupported" };
  const b = view(<ItemPreview item={item("royal", CatalogKind.BOARD)} />);
  await waitFor(() => expect(screen.getByTestId("board-swatch")).toBeTruthy());
  expect(b.container.querySelector("div div")).toBeNull();
});
