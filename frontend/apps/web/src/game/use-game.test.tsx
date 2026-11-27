import { createRouterTransport } from "@connectrpc/connect";
import { TransportProvider } from "@connectrpc/connect-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it } from "vitest";
import { useGameCache } from "./use-game";

it("keeps useGameCache callbacks stable across re-renders (the 100 ms clock tick)", () => {
  const transport = createRouterTransport(() => {});
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <TransportProvider transport={transport}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </TransportProvider>
  );
  const { result, rerender } = renderHook(() => useGameCache("g1"), { wrapper });
  const first = result.current;
  rerender();
  expect(result.current.setGame).toBe(first.setGame);
  expect(result.current.invalidate).toBe(first.invalidate);
});
