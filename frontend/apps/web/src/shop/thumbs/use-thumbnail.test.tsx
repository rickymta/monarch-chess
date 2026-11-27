import { CatalogKind, type CatalogItem } from "@monarch/api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetThumbCache } from "./thumb-cache";
import { resetThumbPending, useThumbnail } from "./use-thumbnail";

const mocks = vi.hoisted(() => ({
  webgl: true,
  renderPiecesThumb: vi.fn(async () => new Blob(["p"])),
  renderBoardThumb: vi.fn(async () => new Blob(["b"])),
}));

vi.mock("@/board/use-board-mode", () => ({ hasWebGL: () => mocks.webgl }));
vi.mock("./thumb-renderer", () => ({
  renderPiecesThumb: mocks.renderPiecesThumb,
  renderBoardThumb: mocks.renderBoardThumb,
}));

const NODES = Object.fromEntries(
  ["wp", "wn", "wb", "wr", "wq", "wk", "bp", "bn", "bb", "br", "bq", "bk"].map((c) => [c, c]),
);
const MANIFEST = {
  classic: { kind: "pieces3d", version: 1, files: { model: "/m.glb" }, nodes: NODES },
  royal: { kind: "board", version: 1, files: { theme: "/t.json" } },
};

const item = (id: string, kind: CatalogKind) => ({ id, kind, name: id }) as unknown as CatalogItem;

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

beforeEach(() => {
  mocks.webgl = true;
  mocks.renderPiecesThumb.mockClear();
  mocks.renderBoardThumb.mockClear();
  let n = 0;
  vi.stubGlobal("indexedDB", undefined);
  vi.stubGlobal("URL", { createObjectURL: () => `blob:t-${++n}`, revokeObjectURL: () => {} });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: string) =>
      u.endsWith("manifest.json")
        ? new Response(JSON.stringify(MANIFEST))
        : new Response(
            JSON.stringify({ light: "#fff", dark: "#000", frame: "#111", trim: "#222" }),
          ),
    ),
  );
});

afterEach(() => {
  resetThumbCache();
  resetThumbPending();
  vi.unstubAllGlobals();
});

it("is unsupported without WebGL and never renders", () => {
  mocks.webgl = false;
  const { result } = renderHook(() => useThumbnail(item("classic", CatalogKind.PIECES_3D), true), {
    wrapper: wrapper(),
  });
  expect(result.current.status).toBe("unsupported");
  expect(mocks.renderPiecesThumb).not.toHaveBeenCalled();
});

it("stays idle for 2D sets", () => {
  const { result } = renderHook(() => useThumbnail(item("ink", CatalogKind.PIECES_2D), true), {
    wrapper: wrapper(),
  });
  expect(result.current.status).toBe("idle");
});

it("does not render until enabled", async () => {
  const { result } = renderHook(() => useThumbnail(item("classic", CatalogKind.PIECES_3D), false), {
    wrapper: wrapper(),
  });
  await new Promise((r) => setTimeout(r, 30));
  expect(result.current.status).toBe("idle");
  expect(mocks.renderPiecesThumb).not.toHaveBeenCalled();
});

it("renders a piece set once, then serves the cache", async () => {
  const w = wrapper();
  const first = renderHook(() => useThumbnail(item("classic", CatalogKind.PIECES_3D), true), {
    wrapper: w,
  });
  await waitFor(() => expect(first.result.current.status).toBe("ready"));
  expect(first.result.current.url).toMatch(/^blob:/);
  const second = renderHook(() => useThumbnail(item("classic", CatalogKind.PIECES_3D), true), {
    wrapper: w,
  });
  await waitFor(() => expect(second.result.current.status).toBe("ready"));
  expect(mocks.renderPiecesThumb).toHaveBeenCalledTimes(1);
  expect(second.result.current.url).toBe(first.result.current.url);
});

it("dedupes two cards mounted together", async () => {
  const w = wrapper();
  const a = renderHook(() => useThumbnail(item("classic", CatalogKind.PIECES_3D), true), {
    wrapper: w,
  });
  const b = renderHook(() => useThumbnail(item("classic", CatalogKind.PIECES_3D), true), {
    wrapper: w,
  });
  await waitFor(() => expect(a.result.current.status).toBe("ready"));
  await waitFor(() => expect(b.result.current.status).toBe("ready"));
  expect(mocks.renderPiecesThumb).toHaveBeenCalledTimes(1);
});

it("renders a board from its theme", async () => {
  const { result } = renderHook(() => useThumbnail(item("royal", CatalogKind.BOARD), true), {
    wrapper: wrapper(),
  });
  await waitFor(() => expect(result.current.status).toBe("ready"));
  expect(mocks.renderBoardThumb).toHaveBeenCalledWith(
    expect.objectContaining({ theme: expect.objectContaining({ frame: "#111" }) }),
  );
});

it("reports an error when rendering fails", async () => {
  mocks.renderPiecesThumb.mockRejectedValueOnce(new Error("boom"));
  const { result } = renderHook(() => useThumbnail(item("classic", CatalogKind.PIECES_3D), true), {
    wrapper: wrapper(),
  });
  await waitFor(() => expect(result.current.status).toBe("error"));
});
