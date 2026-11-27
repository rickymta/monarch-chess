import { create, toJson } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { createQueryOptions } from "@connectrpc/connect-query";
import {
  AccountService,
  AnnouncementSchema,
  AuthService,
  GameService,
  GetMeResponseSchema,
  MeSchema,
  ProgressSchema,
  RealtimeService,
  ServerEventSchema,
  ShopService,
  UserSummarySchema,
} from "@monarch/api";
import { QueryClient } from "@tanstack/react-query";
import { isRedirect } from "@tanstack/react-router";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { requireAuth } from "@/lib/auth";
import { postGameStore } from "@/realtime/post-game-store";
import { renderApp } from "@/test/render";

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  send = vi.fn();
  close = vi.fn();
  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }
}

const unauthenticated = () => new ConnectError("", Code.Unauthenticated);
const makeMe = (id = "u1") =>
  create(MeSchema, {
    user: create(UserSummarySchema, { id, displayName: "An" }),
    points: 120n,
    emailVerified: true,
    progress: create(ProgressSchema, { level: 3 }),
  });

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
  postGameStore.reset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("logout closes the socket, stops asking for tickets and leaves the header in guest state", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let signedIn = true;
  const issueTicket = vi.fn(() => {
    if (!signedIn) throw unauthenticated();
    return { ticket: "t" };
  });
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => {
        if (!signedIn) throw unauthenticated();
        return { me: makeMe() };
      },
    });
    service(AuthService, {
      logout: () => {
        signedIn = false;
        return {};
      },
    });
    service(RealtimeService, { issueTicket });
    service(ShopService, { listCatalog: () => ({ items: [] }) });
  });
  postGameStore.put("g1", { pointsAwarded: 5n });
  const { router } = renderApp("/cua-hang", transport);
  await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
  const ws = FakeWebSocket.instances[0]!;
  fireEvent.click(await screen.findByRole("button", { name: "Tài khoản" }));
  fireEvent.click(screen.getByRole("button", { name: "Đăng xuất" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/dang-nhap"));
  await waitFor(() => expect(ws.close).toHaveBeenCalled());
  // The server drops the socket on logout; nothing may try to reconnect.
  act(() => ws.onclose?.());
  await act(() => vi.advanceTimersByTimeAsync(20_000));
  expect(issueTicket).toHaveBeenCalledTimes(1);
  expect(FakeWebSocket.instances).toHaveLength(1);
  expect(postGameStore.get("g1")).toBeUndefined();
  await act(() => router.navigate({ to: "/cua-hang" }));
  expect(await screen.findByRole("link", { name: "Đăng nhập" })).toBeInTheDocument();
  expect(screen.queryByText("120")).not.toBeInTheDocument();
});

it("does not retry tickets after Unauthenticated and sends the player to log in", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  // The session expires between the page load and the ticket request.
  let expired = false;
  const issueTicket = vi.fn(() => {
    expired = true;
    throw unauthenticated();
  });
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => {
        if (expired) throw unauthenticated();
        return { me: makeMe() };
      },
    });
    service(RealtimeService, { issueTicket });
  });
  const { router } = renderApp("/", transport);
  await waitFor(() => expect(issueTicket).toHaveBeenCalledTimes(1));
  await act(() => vi.advanceTimersByTimeAsync(20_000));
  expect(issueTicket).toHaveBeenCalledTimes(1);
  expect(FakeWebSocket.instances).toHaveLength(0);
  await waitFor(() => expect(router.state.location.pathname).toBe("/dang-nhap"));
  expect(router.state.location.search).toEqual({ next: "/" });
});

it("sends the player to log in when an RPC says Unauthenticated mid-session", async () => {
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, { getMe: () => ({ me: makeMe() }) });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(GameService, {
      listMyGames: () => {
        throw unauthenticated();
      },
    });
  });
  const { router } = renderApp("/lich-su?page=2", transport);
  await waitFor(() => expect(router.state.location.pathname).toBe("/dang-nhap"));
  expect(router.state.location.search).toEqual({ next: "/lich-su?page=2" });
});

it("treats an expired session (stale me + Unauthenticated) as signed out", async () => {
  let expired = false;
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => {
        if (expired) throw unauthenticated();
        return { me: makeMe() };
      },
    });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(ShopService, { listCatalog: () => ({ items: [] }) });
  });
  const { router } = renderApp("/cua-hang", transport);
  expect(await screen.findByText("120")).toBeInTheDocument();
  await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
  expired = true;
  const queryClient = router.options.context.queryClient;
  await act(() =>
    queryClient.invalidateQueries({
      queryKey: createQueryOptions(AccountService.method.getMe, {}, { transport }).queryKey,
    }),
  );
  await waitFor(() => expect(router.state.location.pathname).toBe("/dang-nhap"));
  expect(router.state.location.search).toEqual({ next: "/cua-hang" });
  expect(FakeWebSocket.instances[0]!.close).toHaveBeenCalled();
});

it("route guard treats a cached getMe in an error state as a guest", async () => {
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, { getMe: () => ({ me: makeMe() }) });
  });
  const queryClient = new QueryClient();
  const options = createQueryOptions(AccountService.method.getMe, {}, { transport });
  queryClient.setQueryData(options.queryKey, create(GetMeResponseSchema, { me: makeMe() }));
  queryClient
    .getQueryCache()
    .find({ queryKey: options.queryKey })!
    .setState({ status: "error", error: unauthenticated() });
  const thrown = await requireAuth({ queryClient, transport }, { href: "/lich-su" }).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(isRedirect(thrown)).toBe(true);
});

it("a different user reconnects and starts with clean presence and announcement", async () => {
  let id = "u1";
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, { getMe: () => ({ me: makeMe(id) }) });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(ShopService, { listCatalog: () => ({ items: [] }) });
  });
  const { router } = renderApp("/cua-hang", transport);
  await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
  const first = FakeWebSocket.instances[0]!;
  const frame = create(ServerEventSchema, {
    topic: "broadcast",
    seq: 1n,
    payload: { case: "announcement", value: create(AnnouncementSchema, { message: "Bảo trì" }) },
  });
  act(() => first.onmessage?.({ data: JSON.stringify(toJson(ServerEventSchema, frame)) }));
  expect(await screen.findByText("Bảo trì")).toBeInTheDocument();
  id = "u2";
  await act(() =>
    router.options.context.queryClient.invalidateQueries({
      queryKey: createQueryOptions(AccountService.method.getMe, {}, { transport }).queryKey,
    }),
  );
  await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
  expect(first.close).toHaveBeenCalled();
  expect(screen.queryByText("Bảo trì")).not.toBeInTheDocument();
});
