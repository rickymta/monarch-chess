import { create, toJson } from "@bufbuild/protobuf";
import { timestampFromMs, timestampMs } from "@bufbuild/protobuf/wkt";
import { createRouterTransport } from "@connectrpc/connect";
import { createConnectQueryKey, createQueryOptions } from "@connectrpc/connect-query";
import {
  AccountService,
  AnnouncementSchema,
  ClockSchema,
  GameSchema,
  GameService,
  GetGameResponseSchema,
  HelloSchema,
  MeSchema,
  MoveMadeSchema,
  MoveSchema,
  RealtimeService,
  ServerEventSchema,
  TimeControlSchema,
  UserSummarySchema,
  DrawDeclinedSchema,
} from "@monarch/api";
import { QueryObserver } from "@tanstack/react-query";
import { act, screen, waitFor } from "@testing-library/react";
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

function setup() {
  const getGame = vi.fn(() =>
    create(GetGameResponseSchema, {
      game: create(GameSchema, {
        id: "g1",
        version: 3n,
        moves: [create(MoveSchema, { ply: 1 }), create(MoveSchema, { ply: 2 })],
        timeControl: create(TimeControlSchema, { initialSeconds: 300 }),
        clock: create(ClockSchema, { whiteMs: 300_000n, blackMs: 300_000n }),
      }),
    }),
  );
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
afterEach(() => vi.unstubAllGlobals());

it("connects with an encoded ticket and applies a MoveMade frame to the cached game", async () => {
  const { transport, queryClient } = setup();
  const ws = await connect();
  expect(ws.url).toBe(`ws://${location.host}/ws?ticket=t%201`);
  const key = createConnectQueryKey({
    schema: GameService.method.getGame,
    input: { gameId: "g1" },
    transport,
    cardinality: "finite",
  });
  queryClient.setQueryData(
    key,
    create(GetGameResponseSchema, {
      game: create(GameSchema, {
        id: "g1",
        version: 3n,
        moves: [create(MoveSchema, { ply: 1 }), create(MoveSchema, { ply: 2 })],
        timeControl: create(TimeControlSchema, { initialSeconds: 300 }),
        clock: create(ClockSchema, { whiteMs: 300_000n, blackMs: 300_000n }),
      }),
    }),
  );
  ws.emit(moveFrame(1n, 4n));
  const game = queryClient.getQueryData(key)?.game;
  expect(game?.version).toBe(4n);
  expect(game?.moves).toHaveLength(3);
  expect(game?.fen).toBe(FEN_BLACK);
  expect(timestampMs(game!.deadlineAt!)).toBe(9_000_000 + 280_000);
  expect(ws.send).not.toHaveBeenCalled();
});

it("refetches getGame when a topic sequence has a gap", async () => {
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
  await waitFor(() => expect(getGame).toHaveBeenCalledTimes(2));
  unsubscribe();
  expect(ws.send).not.toHaveBeenCalled();
});

it("drops garbage frames, accepts unknown fields and shows announcements", async () => {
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
  expect(await screen.findByText("Bảo trì lúc 2h")).toBeInTheDocument();
});

it("reconnects with a fresh ticket after the socket closes", async () => {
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
