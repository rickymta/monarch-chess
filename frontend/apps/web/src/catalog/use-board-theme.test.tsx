import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useBoardTheme } from "./assets";

// assets/boards/royal/v1/theme.json, the seeded default board.
const ROYAL = { light: "#d0ae79", dark: "#6f3841", frame: "#472221", trim: "#b57c36" };

function wrapper() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("falls back to the default theme when the manifest cannot be fetched", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Promise.reject(new TypeError("offline"))),
  );
  const { result } = renderHook(() => useBoardTheme("royal"), { wrapper: wrapper() });
  await waitFor(() => expect(result.current).toEqual(ROYAL));
});

it("falls back when the manifest has no board for the id and no default", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({}))),
  );
  const { result } = renderHook(() => useBoardTheme("nope"), { wrapper: wrapper() });
  await waitFor(() => expect(result.current).toEqual(ROYAL));
});

it("falls back once loading takes more than a moment", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise<Response>(() => {})),
  );
  const { result } = renderHook(() => useBoardTheme("royal"), { wrapper: wrapper() });
  expect(result.current).toBeUndefined();
  await act(() => vi.advanceTimersByTimeAsync(1500));
  expect(result.current).toEqual(ROYAL);
});

it("keeps the previous theme while the next board loads", async () => {
  const OTHER = { light: "#eee", dark: "#111", frame: "#222", trim: "#333" };
  let release: (r: Response) => void = () => {};
  const manifest = {
    royal: { kind: "board", version: 1, format: "json", files: { theme: "/royal.json" } },
    jade: { kind: "board", version: 1, format: "json", files: { theme: "/jade.json" } },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      if (url.endsWith("manifest.json"))
        return Promise.resolve(new Response(JSON.stringify(manifest)));
      if (url.endsWith("royal.json")) return Promise.resolve(new Response(JSON.stringify(ROYAL)));
      return new Promise<Response>((resolve) => (release = resolve));
    }),
  );
  const { result, rerender } = renderHook(({ id }) => useBoardTheme(id), {
    wrapper: wrapper(),
    initialProps: { id: "royal" },
  });
  await waitFor(() => expect(result.current).toEqual(ROYAL));
  rerender({ id: "jade" });
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
  expect(result.current).toEqual(ROYAL);
  await act(async () => release(new Response(JSON.stringify(OTHER))));
  await waitFor(() => expect(result.current).toEqual(OTHER));
});
