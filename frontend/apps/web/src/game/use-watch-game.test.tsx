import { create, toJson } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { TransportProvider, useQuery } from "@connectrpc/connect-query";
import {
  AccountService,
  GameSchema,
  GameService,
  HelloSchema,
  MeSchema,
  UserSummarySchema,
  RealtimeService,
  ServerEventSchema,
  type ServerEvent,
} from "@monarch/api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RealtimeProvider } from "@/realtime/realtime-provider";
import { useWatchGame } from "./use-watch-game";

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  send = vi.fn();
  close = vi.fn();
  constructor() {
    FakeWebSocket.instances.push(this);
  }
  emit(ev: ServerEvent) {
    act(() => this.onmessage?.({ data: JSON.stringify(toJson(ServerEventSchema, ev)) }));
  }
}

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const GAME = "11111111-1111-4111-8111-111111111111";

function hello(connectionId: string, guest = true) {
  return create(ServerEventSchema, {
    topic: "guest",
    seq: 1n,
    payload: { case: "hello", value: create(HelloSchema, { connectionId, guest }) },
  });
}

function Probe({ enabled, gameId = GAME }: { enabled: boolean; gameId?: string }) {
  // The page observes GetGame; the hook refreshes it after registering.
  useQuery(GameService.method.getGame, { gameId });
  useWatchGame(gameId, enabled);
  return null;
}

function setup(watchGame = vi.fn(() => ({}))) {
  const unwatchGame = vi.fn(() => ({}));
  const getGame = vi.fn(() => ({ game: create(GameSchema, { id: GAME }) }));
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => {
        throw new ConnectError("no session", Code.Unauthenticated);
      },
    });
    service(RealtimeService, { issueTicket: () => ({ ticket: "g" }) });
    service(GameService, { getGame, watchGame, unwatchGame } as never);
  });
  const queryClient = new QueryClient();
  const tree = (enabled: boolean, gameId?: string) => (
    <TransportProvider transport={transport}>
      <QueryClientProvider client={queryClient}>
        <RealtimeProvider>
          <Probe enabled={enabled} gameId={gameId} />
        </RealtimeProvider>
      </QueryClientProvider>
    </TransportProvider>
  );
  return { tree, watchGame, unwatchGame, getGame };
}

async function socket(index: number) {
  await waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(index));
  return FakeWebSocket.instances[index]!;
}

it("useWatchGame re-watches on a new connection id", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const { tree, watchGame, getGame } = setup();
  render(tree(true));
  const ws1 = await socket(0);
  await waitFor(() => expect(getGame).toHaveBeenCalled());
  expect(watchGame).not.toHaveBeenCalled();

  ws1.emit(hello("c1"));
  await waitFor(() =>
    expect(watchGame).toHaveBeenLastCalledWith(
      expect.objectContaining({ gameId: GAME, connectionId: "c1" }),
      expect.anything(),
    ),
  );
  expect(watchGame).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(getGame.mock.calls.length).toBeGreaterThanOrEqual(2));
  const afterFirst = getGame.mock.calls.length;

  act(() => ws1.onclose?.());
  await act(() => vi.advanceTimersByTimeAsync(1100));
  const ws2 = await socket(1);
  ws2.emit(hello("c2"));
  await waitFor(() =>
    expect(watchGame).toHaveBeenLastCalledWith(
      expect.objectContaining({ gameId: GAME, connectionId: "c2" }),
      expect.anything(),
    ),
  );
  expect(watchGame).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(getGame.mock.calls.length).toBeGreaterThan(afterFirst));
});

it("unwatches on unmount and when the game ends", async () => {
  const { tree, watchGame, unwatchGame } = setup();
  const view = render(tree(true));
  (await socket(0)).emit(hello("c1"));
  await waitFor(() => expect(watchGame).toHaveBeenCalledTimes(1));

  // `enabled` turns false once the game is no longer ACTIVE.
  view.rerender(tree(false));
  await waitFor(() =>
    expect(unwatchGame).toHaveBeenLastCalledWith(
      expect.objectContaining({ gameId: GAME, connectionId: "c1" }),
      expect.anything(),
    ),
  );
  expect(unwatchGame).toHaveBeenCalledTimes(1);

  // A guest socket closes when nothing needs it; turning back on opens a fresh one.
  view.rerender(tree(true));
  (await socket(1)).emit(hello("c2"));
  await waitFor(() => expect(watchGame).toHaveBeenCalledTimes(2));
  view.unmount();
  await waitFor(() => expect(unwatchGame).toHaveBeenCalledTimes(2));
});

it("does not watch while disabled and ignores WatchGame errors", async () => {
  const watchGame = vi.fn(() => {
    throw new ConnectError("busy", Code.FailedPrecondition);
  });
  const { tree } = setup(watchGame);
  const view = render(tree(false));
  await new Promise((r) => setTimeout(r, 30));
  expect(FakeWebSocket.instances).toHaveLength(0);
  view.rerender(tree(true));
  (await socket(0)).emit(hello("c1"));
  await waitFor(() => expect(watchGame).toHaveBeenCalledTimes(1));
  await new Promise((r) => setTimeout(r, 30));
  expect(watchGame).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("a re-run for the same connection under StrictMode ends watched", async () => {
  const calls: string[] = [];
  const watchGame = vi.fn((r: { connectionId: string }) => {
    calls.push(`watch:${r.connectionId}`);
    return {};
  });
  const unwatchGame = vi.fn((r: { connectionId: string }) => {
    calls.push(`unwatch:${r.connectionId}`);
    return {};
  });
  const queryClient = new QueryClient();
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => ({ me: create(MeSchema, { user: create(UserSummarySchema, { id: "u1" }) }) }),
    });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(GameService, {
      getGame: () => ({ game: create(GameSchema, { id: GAME }) }),
      watchGame,
      unwatchGame,
    } as never);
  });
  const tree = (withPage: boolean) => (
    <StrictMode>
      <TransportProvider transport={transport}>
        <QueryClientProvider client={queryClient}>
          <RealtimeProvider>{withPage ? <Probe enabled /> : null}</RealtimeProvider>
        </QueryClientProvider>
      </TransportProvider>
    </StrictMode>
  );
  const view = render(tree(false));
  // A logged-in spectator already has a connection id when the page mounts.
  // StrictMode may open and drop a first socket; the live one is the last with a handler.
  await waitFor(() => expect(FakeWebSocket.instances.at(-1)?.onmessage).toBeTruthy());
  FakeWebSocket.instances.at(-1)!.emit(hello("c1", false));
  view.rerender(tree(true));
  await waitFor(() => expect(calls).toContain("watch:c1"));
  await new Promise((r) => setTimeout(r, 50));
  expect(calls.filter((c) => c.endsWith(":c1")).at(-1)).toBe("watch:c1");
});
