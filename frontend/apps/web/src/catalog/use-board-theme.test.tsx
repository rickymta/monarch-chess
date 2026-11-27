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
