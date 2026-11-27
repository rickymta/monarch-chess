import { create, toJson } from "@bufbuild/protobuf";
import { timestampFromMs, timestampMs } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { createQueryOptions, TransportProvider } from "@connectrpc/connect-query";
import {
  AccountService,
  AnnouncementSchema,
  ClockSchema,
  GameSchema,
  GameService,
  GetGameResponseSchema,
  type GetGameResponse,
  HelloSchema,
  MeSchema,
  MoveMadeSchema,
  MoveSchema,
  RealtimeService,
  ServerEventSchema,
  TimeControlSchema,
  UserSummarySchema,
  DrawDeclinedSchema,
  Color,
  GameEndedSchema,
  OpponentPresenceSchema,
  QueueStatusSchema,
  type ServerEvent,
  RewardGrantedSchema,
  RewardRevokedSchema,
  ShopService,
} from "@monarch/api";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import {
  RealtimeProvider,
  useConnectionId,
  useGuestRealtime,
  useOpponentPresence,
  useServerEvent,
} from "./realtime-provider";
import { recordServerTime, serverNow } from "./clock-offset";
import { postGameStore } from "./post-game-store";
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
  emit(ev: ReturnType<typeof create<typeof ServerEventSchema>>) {
    act(() => this.onmessage?.({ data: JSON.stringify(toJson(ServerEventSchema, ev)) }));
  }
}

const FEN_BLACK = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1";

function gameResponse(version = 3n) {
  return create(GetGameResponseSchema, {
    game: create(GameSchema, {
      id: "g1",
      version,
      moves: [create(MoveSchema, { ply: 1 }), create(MoveSchema, { ply: 2 })],
      timeControl: create(TimeControlSchema, { initialSeconds: 300 }),
      clock: create(ClockSchema, { whiteMs: 300_000n, blackMs: 300_000n }),
    }),
  });
}

function setup(impl: () => unknown = () => gameResponse()) {
  const getGame = vi.fn(impl as () => ReturnType<typeof gameResponse>);
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => ({
        me: create(MeSchema, {
          user: create(UserSummarySchema, { id: "u1" }),
          emailVerified: true,
        }),
      }),
    });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t 1" }) });
    service(GameService, { getGame });
  });
  const view = renderApp("/", transport);
  const queryClient = view.router.options.context.queryClient;
  return { transport, queryClient, getGame, ...view };
}

async function connect() {
  await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
  const ws = FakeWebSocket.instances[0];
  if (!ws) throw new Error("no socket");
  return ws;
}

function moveFrame(seq: bigint, version: bigint) {
  return create(ServerEventSchema, {
    topic: "game:g1",
    seq,
    payload: {
      case: "moveMade",
      value: create(MoveMadeSchema, {
        gameId: "g1",
        move: create(MoveSchema, { ply: Number(version), san: "e4" }),
        fen: FEN_BLACK,
        clock: create(ClockSchema, { whiteMs: 290_000n, blackMs: 280_000n }),
        serverTime: timestampFromMs(9_000_000),
        version,
      }),
    },
  });
}

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
  postGameStore.reset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("connects with an encoded ticket and applies a MoveMade frame to the cached game", async () => {
  const { transport, queryClient } = setup();
  const ws = await connect();
  expect(ws.url).toBe(`ws://${location.host}/ws?ticket=t%201`);
  // Keys built the way useQuery builds them, proving the provider's keys line up.
  const key = createQueryOptions(
    GameService.method.getGame,
    { gameId: "g1" },
    { transport },
  ).queryKey;
  queryClient.setQueryData(key, gameResponse());
  ws.emit(moveFrame(1n, 4n));
  const game = queryClient.getQueryData<GetGameResponse>(key)?.game;
  expect(game?.version).toBe(4n);
  expect(game?.moves).toHaveLength(3);
  expect(game?.fen).toBe(FEN_BLACK);
  expect(timestampMs(game!.deadlineAt!)).toBe(9_000_000 + 280_000);
  expect(ws.send).not.toHaveBeenCalled();
});

it("RF2 refetches getGame when a topic sequence has a gap", async () => {
  const { transport, queryClient, getGame } = setup();
  const ws = await connect();
  const observer = new QueryObserver(
    queryClient,
    createQueryOptions(GameService.method.getGame, { gameId: "g1" }, { transport }),
  );
  const unsubscribe = observer.subscribe(() => {});
  await waitFor(() => expect(getGame).toHaveBeenCalledTimes(1));
  const declined = (seq: bigint) =>
    create(ServerEventSchema, {
      topic: "game:g1",
      seq,
      payload: { case: "drawDeclined", value: create(DrawDeclinedSchema, { gameId: "g1" }) },
    });
  ws.emit(declined(1n));
  ws.emit(declined(2n));
  expect(getGame).toHaveBeenCalledTimes(1);
  ws.emit(declined(4n));
  // The gap refetch may restart once more because the event itself is patched while it runs.
  await waitFor(() => expect(getGame.mock.calls.length).toBeGreaterThanOrEqual(2));
  unsubscribe();
  expect(ws.send).not.toHaveBeenCalled();
});

it("drops garbage frames, accepts unknown fields and ignores announcements it does not own", async () => {
  setup();
  const ws = await connect();
  act(() => ws.onmessage?.({ data: "not json" }));
  act(() => ws.onmessage?.({ data: JSON.stringify({ topic: "x", seq: "1", mystery: 1 }) }));
  ws.emit(
    create(ServerEventSchema, {
      topic: "broadcast",
      seq: 1n,
      payload: {
        case: "announcement",
        value: create(AnnouncementSchema, { message: "Bảo trì lúc 2h" }),
      },
    }),
  );
  // Announcements are handled by the system banner (see system/system-banner.test.tsx).
  expect(screen.queryByText("Bảo trì lúc 2h")).not.toBeInTheDocument();
});

it("RF1 reconnects with a fresh ticket after the socket closes", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    setup();
    const ws = await connect();
    ws.emit(
      create(ServerEventSchema, {
        topic: "user:u1",
        seq: 1n,
        payload: { case: "hello", value: create(HelloSchema, { serverTime: timestampFromMs(1) }) },
      }),
    );
    act(() => ws.onclose?.());
    await act(() => vi.advanceTimersByTimeAsync(1100));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
  } finally {
    vi.useRealTimers();
  }
});

function hello(seq: bigint) {
  return create(ServerEventSchema, {
    topic: "user:u1",
    seq,
    payload: { case: "hello", value: create(HelloSchema, { serverTime: timestampFromMs(1) }) },
  });
}

it("RF1 refetches getGame on the very first Hello", async () => {
  const { transport, queryClient, getGame } = setup();
  const ws = await connect();
  const observer = new QueryObserver(
    queryClient,
    createQueryOptions(GameService.method.getGame, { gameId: "g1" }, { transport }),
  );
  const unsubscribe = observer.subscribe(() => {});
  await waitFor(() => expect(getGame).toHaveBeenCalledTimes(1));
  ws.emit(hello(1n));
  await waitFor(() => expect(getGame).toHaveBeenCalledTimes(2));
  unsubscribe();
});

it("RF2 does not let an in-flight GetGame response rewind a patched move", async () => {
  let release: () => void = () => {};
  let calls = 0;
  const { transport, queryClient } = setup(() => {
    calls++;
    if (calls === 1) {
      return new Promise((resolve) => {
        release = () => resolve(gameResponse(3n));
      });
    }
    return gameResponse(4n);
  });
  const ws = await connect();
  const options = createQueryOptions(GameService.method.getGame, { gameId: "g1" }, { transport });
  queryClient.setQueryData(options.queryKey, gameResponse(3n));
  const observer = new QueryObserver(queryClient, { ...options, staleTime: 0 });
  const unsubscribe = observer.subscribe(() => {});
  await waitFor(() => expect(calls).toBe(1));
  ws.emit(moveFrame(1n, 4n));
  release();
  await waitFor(() => expect(calls).toBe(2));
  await waitFor(() =>
    expect(queryClient.getQueryState(options.queryKey)?.fetchStatus).toBe("idle"),
  );
  expect(queryClient.getQueryData<GetGameResponse>(options.queryKey)?.game?.version).toBe(4n);
  unsubscribe();
});

function Probe({ color }: { color: Color }) {
  const online = useOpponentPresence("g1", color);
  return <div data-testid="presence">{String(online)}</div>;
}

it("tracks presence per colour so my own reconnect does not flip the opponent", async () => {
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => ({ me: create(MeSchema, { user: create(UserSummarySchema, { id: "u1" }) }) }),
    });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
  });
  const queryClient = new QueryClient();
  const { render } = await import("@testing-library/react");
  render(
    <TransportProvider transport={transport}>
      <QueryClientProvider client={queryClient}>
        <RealtimeProvider>
          <Probe color={Color.BLACK} />
        </RealtimeProvider>
      </QueryClientProvider>
    </TransportProvider>,
  );
  const ws = await connect();
  const presence = (color: Color, online: boolean, seq: bigint) =>
    ws.emit(
      create(ServerEventSchema, {
        topic: "game:g1",
        seq,
        payload: {
          case: "opponentPresence",
          value: create(OpponentPresenceSchema, { gameId: "g1", online, color }),
        },
      }),
    );
  presence(Color.BLACK, false, 1n);
  expect(await screen.findByText("false")).toBeInTheDocument();
  presence(Color.WHITE, true, 2n);
  expect(screen.getByTestId("presence")).toHaveTextContent("false");
});

it("RF4 ignores the server time of a stale MoveMade (only applied events move the clock offset)", async () => {
  const { transport, queryClient } = setup();
  const ws = await connect();
  const key = createQueryOptions(
    GameService.method.getGame,
    { gameId: "g1" },
    { transport },
  ).queryKey;
  queryClient.setQueryData(key, gameResponse(5n));
  recordServerTime(Date.now());
  ws.emit(moveFrame(1n, 4n));
  expect(Math.abs(serverNow() - Date.now())).toBeLessThan(60_000);
});

it("refreshes the catalog and me when a reward is granted or revoked", async () => {
  const listCatalog = vi.fn(() => ({ items: [] }));
  const getMe = vi.fn(() => ({
    me: create(MeSchema, { user: create(UserSummarySchema, { id: "u1" }) }),
  }));
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, { getMe });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(ShopService, { listCatalog });
  });
  const view = renderApp("/cua-hang", transport);
  const ws = await connect();
  await waitFor(() => expect(listCatalog).toHaveBeenCalledTimes(1));
  const meCalls = getMe.mock.calls.length;
  const reward = (seq: bigint, kind: "rewardGranted" | "rewardRevoked") =>
    create(ServerEventSchema, {
      topic: "user:u1",
      seq,
      payload:
        kind === "rewardGranted"
          ? { case: kind, value: create(RewardGrantedSchema, {}) }
          : { case: kind, value: create(RewardRevokedSchema, {}) },
    });
  ws.emit(reward(1n, "rewardGranted"));
  await waitFor(() => expect(listCatalog).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(getMe.mock.calls.length).toBeGreaterThan(meCalls));
  ws.emit(reward(2n, "rewardRevoked"));
  await waitFor(() => expect(listCatalog).toHaveBeenCalledTimes(3));
  view.unmount();
});

it("clears presence on Hello and when the game ends", async () => {
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => ({ me: create(MeSchema, { user: create(UserSummarySchema, { id: "u1" }) }) }),
    });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
  });
  const { render } = await import("@testing-library/react");
  render(
    <TransportProvider transport={transport}>
      <QueryClientProvider client={new QueryClient()}>
        <RealtimeProvider>
          <Probe color={Color.BLACK} />
        </RealtimeProvider>
      </QueryClientProvider>
    </TransportProvider>,
  );
  const ws = await connect();
  const offline = (seq: bigint) =>
    ws.emit(
      create(ServerEventSchema, {
        topic: "game:g1",
        seq,
        payload: {
          case: "opponentPresence",
          value: create(OpponentPresenceSchema, {
            gameId: "g1",
            online: false,
            color: Color.BLACK,
          }),
        },
      }),
    );
  offline(1n);
  expect(await screen.findByText("false")).toBeInTheDocument();
  ws.emit(hello(1n));
  expect(screen.getByTestId("presence")).toHaveTextContent("undefined");
  offline(2n);
  expect(screen.getByTestId("presence")).toHaveTextContent("false");
  ws.emit(
    create(ServerEventSchema, {
      topic: "game:g1",
      seq: 3n,
      payload: { case: "gameEnded", value: create(GameEndedSchema, { gameId: "g1" }) },
    }),
  );
  expect(screen.getByTestId("presence")).toHaveTextContent("undefined");
});

function mount(
  transport: ReturnType<typeof createRouterTransport>,
  children: React.ReactNode,
  onAuthLost?: () => void,
) {
  return render(
    <TransportProvider transport={transport}>
      <QueryClientProvider client={new QueryClient()}>
        <RealtimeProvider onAuthLost={onAuthLost}>{children}</RealtimeProvider>
      </QueryClientProvider>
    </TransportProvider>,
  );
}

function helloFrame(seq: bigint, fields: { connectionId?: string; guest?: boolean }) {
  return create(ServerEventSchema, {
    topic: "user:u1",
    seq,
    payload: { case: "hello", value: create(HelloSchema, fields) },
  });
}

function loggedInTransport(issueTicket = vi.fn(() => ({ ticket: "t" }))) {
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => ({ me: create(MeSchema, { user: create(UserSummarySchema, { id: "u1" }) }) }),
    });
    service(RealtimeService, { issueTicket });
  });
  return { transport, issueTicket };
}

function ConnectionProbe() {
  return <div data-testid="cid">{String(useConnectionId())}</div>;
}

function NeedsGuest() {
  useGuestRealtime(true);
  return null;
}

it("guest socket opens only on demand", async () => {
  const issueTicket = vi.fn(() => ({ ticket: "g" }));
  const getMe = vi.fn(() => {
    throw new ConnectError("no session", Code.Unauthenticated);
  });
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, { getMe });
    service(RealtimeService, { issueTicket });
  });
  const first = mount(transport, null);
  await waitFor(() => expect(getMe).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 30));
  expect(issueTicket).not.toHaveBeenCalled();
  expect(FakeWebSocket.instances).toHaveLength(0);
  first.unmount();

  const second = mount(transport, <NeedsGuest />);
  const ws = await connect();
  expect(issueTicket).toHaveBeenCalledTimes(1);
  second.unmount();
  expect(ws.close).toHaveBeenCalled();
});

it("exposes connection id from hello and clears on close", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const { transport } = loggedInTransport();
  mount(transport, <ConnectionProbe />);
  const ws = await connect();
  expect(screen.getByTestId("cid")).toHaveTextContent("undefined");
  ws.emit(helloFrame(1n, { connectionId: "c1" }));
  expect(screen.getByTestId("cid")).toHaveTextContent("c1");
  act(() => ws.onclose?.());
  expect(screen.getByTestId("cid")).toHaveTextContent("undefined");
  await act(() => vi.advanceTimersByTimeAsync(1100));
  expect(FakeWebSocket.instances).toHaveLength(2);
  FakeWebSocket.instances[1]!.emit(helloFrame(1n, { connectionId: "c2" }));
  expect(screen.getByTestId("cid")).toHaveTextContent("c2");
  vi.useRealTimers();
});

it("logged-in Hello.guest triggers auth lost", async () => {
  const { transport, issueTicket } = loggedInTransport();
  const onAuthLost = vi.fn();
  mount(transport, null, onAuthLost);
  const ws = await connect();
  ws.emit(helloFrame(1n, { guest: true }));
  expect(onAuthLost).toHaveBeenCalledTimes(1);
  expect(ws.close).toHaveBeenCalled();
  await new Promise((r) => setTimeout(r, 30));
  expect(issueTicket).toHaveBeenCalledTimes(1);
  expect(FakeWebSocket.instances).toHaveLength(1);
});

it("useServerEvent receives parsed events", async () => {
  const { transport } = loggedInTransport();
  const seen: ServerEvent[] = [];
  function Listener() {
    useServerEvent((ev) => seen.push(ev));
    return null;
  }
  mount(transport, <Listener />);
  const ws = await connect();
  ws.emit(helloFrame(1n, { connectionId: "c1" }));
  ws.emit(
    create(ServerEventSchema, {
      topic: "user:u1",
      seq: 2n,
      payload: { case: "queueStatus", value: create(QueueStatusSchema, { inQueue: true }) },
    }),
  );
  expect(seen.map((e) => e.payload.case)).toEqual(["hello", "queueStatus"]);
});

function guestTransport(issueTicket = vi.fn(() => ({ ticket: "g" }))) {
  const getMe = vi.fn(() => {
    throw new ConnectError("no session", Code.Unauthenticated);
  });
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, { getMe });
    service(RealtimeService, { issueTicket });
  });
  return { transport, issueTicket, getMe };
}

function tree(
  transport: ReturnType<typeof createRouterTransport>,
  qc: QueryClient,
  kids: React.ReactNode,
) {
  return (
    <TransportProvider transport={transport}>
      <QueryClientProvider client={qc}>
        <RealtimeProvider>{kids}</RealtimeProvider>
      </QueryClientProvider>
    </TransportProvider>
  );
}

it("closes the guest socket when demand returns to zero and stays closed", async () => {
  const { transport, issueTicket } = guestTransport();
  const qc = new QueryClient();
  const view = render(tree(transport, qc, <NeedsGuest />));
  const ws = await connect();
  view.rerender(tree(transport, qc, null));
  await waitFor(() => expect(ws.close).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 30));
  expect(FakeWebSocket.instances).toHaveLength(1);
  expect(issueTicket).toHaveBeenCalledTimes(1);
});

it("opens exactly one guest socket under StrictMode", async () => {
  const { transport, issueTicket } = guestTransport();
  const { StrictMode } = await import("react");
  render(<StrictMode>{tree(transport, new QueryClient(), <NeedsGuest />)}</StrictMode>);
  await connect();
  await new Promise((r) => setTimeout(r, 50));
  expect(FakeWebSocket.instances).toHaveLength(1);
  expect(issueTicket).toHaveBeenCalledTimes(1);
});

it("replaces the guest socket with one for the user after login", async () => {
  let loggedIn = false;
  const issueTicket = vi.fn(() => ({ ticket: "t" }));
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => {
        if (!loggedIn) throw new ConnectError("no session", Code.Unauthenticated);
        return { me: create(MeSchema, { user: create(UserSummarySchema, { id: "u1" }) }) };
      },
    });
    service(RealtimeService, { issueTicket });
  });
  const qc = new QueryClient();
  render(tree(transport, qc, <NeedsGuest />));
  const guest = await connect();
  loggedIn = true;
  await act(() => qc.invalidateQueries());
  await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
  expect(guest.close).toHaveBeenCalled();
  await new Promise((r) => setTimeout(r, 30));
  expect(FakeWebSocket.instances).toHaveLength(2);
  expect(issueTicket).toHaveBeenCalledTimes(2);
});
