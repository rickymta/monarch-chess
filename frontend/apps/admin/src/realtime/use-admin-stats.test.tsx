import { create, toJson } from "@bufbuild/protobuf";
import { createRouterTransport } from "@connectrpc/connect";
import { TransportProvider } from "@connectrpc/connect-query";
import {
  AdminStatsSchema,
  AdminStatsService,
  GetDashboardResponseSchema,
  RealtimeService,
  ServerEventSchema,
} from "@monarch/api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { useAdminStats } from "./use-admin-stats";

class FakeSocket {
  static last: FakeSocket | undefined;
  onopen: (() => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.last = this;
  }
  close() {}
}

beforeEach(() => {
  FakeSocket.last = undefined;
  vi.stubGlobal("WebSocket", FakeSocket);
});
afterEach(() => vi.unstubAllGlobals());

it("loads the dashboard, then follows pushed frames and the socket state", async () => {
  const transport = createRouterTransport(({ service }) => {
    service(AdminStatsService, {
      getDashboard: () =>
        create(GetDashboardResponseSchema, { onlineUsers: 4, activeGames: 2, queueLength: 1 }),
    });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <TransportProvider transport={transport}>
      <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
    </TransportProvider>
  );
  const { result } = renderHook(() => useAdminStats(), { wrapper });
  await waitFor(() => expect(result.current.stats?.onlineUsers).toBe(4));
  expect(result.current.live).toBe(false);

  await waitFor(() => expect(FakeSocket.last).toBeDefined());
  const socket = FakeSocket.last!;
  act(() => socket.onopen?.());
  expect(result.current.live).toBe(true);

  const frame = create(ServerEventSchema, {
    topic: "admin",
    seq: 1n,
    payload: {
      case: "adminStats",
      value: create(AdminStatsSchema, { onlineUsers: 9, activeGames: 5, queueLength: 3 }),
    },
  });
  act(() =>
    socket.onmessage?.({ data: JSON.stringify(toJson(ServerEventSchema, frame)) } as MessageEvent),
  );
  expect(result.current.stats).toMatchObject({ onlineUsers: 9, activeGames: 5, queueLength: 3 });

  act(() => socket.onclose?.());
  expect(result.current.live).toBe(false);
});
