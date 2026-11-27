import { create, toJson } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { createQueryOptions } from "@connectrpc/connect-query";
import {
  AccountService,
  ClockSchema,
  Color,
  GameLoadoutSchema,
  GameOutcomeSchema,
  GameResult,
  GameSchema,
  GameService,
  GameStatus,
  MeSchema,
  RealtimeService,
  GetGameResponseSchema,
  HelloSchema,
  MoveMadeSchema,
  MoveSchema,
  RatingCategory,
  RatingSchema,
  ServerEventSchema,
  Termination,
  TimeControlSchema,
  UserSummarySchema,
  type Game,
  type ServerEvent,
} from "@monarch/api";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { postGameStore } from "@/realtime/post-game-store";
import { renderApp } from "@/test/render";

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

async function socket() {
  await waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(0));
  return FakeWebSocket.instances.at(-1)!;
}

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const MATE_FEN = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3";

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.endsWith("manifest.json")
        ? new Response(
            JSON.stringify({
              b1: {
                kind: "board",
                version: 1,
                format: "json",
                isDefault: true,
                files: { theme: "/t.json" },
              },
            }),
          )
        : new Response(
            JSON.stringify({ light: "#eee", dark: "#555", frame: "#222", trim: "#aa8" }),
          ),
    ),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const me = create(MeSchema, {
  user: create(UserSummarySchema, { id: "u1", displayName: "An" }),
  emailVerified: true,
});

function makeGame(over: Record<string, unknown> = {}): Game {
  return create(GameSchema, {
    id: "g1",
    code: "ROOM42",
    white: create(UserSummarySchema, { id: "u1", displayName: "An" }),
    black: create(UserSummarySchema, { id: "u2", displayName: "Bình" }),
    status: GameStatus.ACTIVE,
    fen: START,
    timeControl: create(TimeControlSchema, { initialSeconds: 300 }),
    clock: create(ClockSchema, { whiteMs: 300_000n, blackMs: 300_000n }),
    loadout: create(GameLoadoutSchema, { board: "b1" }),
    ...over,
  });
}

function setup(game: Game, rpc: Record<string, unknown> = {}) {
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => ({ me }),
      getPublicProfile: () => ({}),
    } as never);
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(GameService, {
      getGame: () => ({ game, serverTime: timestampFromMs(Date.now()) }),
      ...rpc,
    } as never);
  });
  return { transport, ...renderApp("/van/g1", transport) };
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

it("plays a move: e2 then e4 sends makeMove with expectedPly", async () => {
  const makeMove = vi.fn(() => ({ game: makeGame() }));
  setup(makeGame({ deadlineAt: timestampFromMs(Date.now() + 20_000) }), { makeMove });
  await screen.findByRole("grid", { name: "Bàn cờ" });
  click("e2, Tốt trắng");
  click("e4, trống");
  await waitFor(() =>
    expect(makeMove).toHaveBeenCalledWith(
      expect.objectContaining({ gameId: "g1", uci: "e2e4", expectedPly: 0 }),
      expect.anything(),
    ),
  );
});

it("RF3 drops the optimistic move and toasts when the server rejects it", async () => {
  const makeMove = vi.fn(() => {
    throw new ConnectError("Thế cờ đã thay đổi, vui lòng tải lại ván.", Code.FailedPrecondition);
  });
  setup(makeGame(), { makeMove });
  await screen.findByRole("grid", { name: "Bàn cờ" });
  click("e2, Tốt trắng");
  click("e4, trống");
  expect(await screen.findByText("Thế cờ đã thay đổi, vui lòng tải lại ván.")).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "e2, Tốt trắng" })).toBeInTheDocument(),
  );
  expect(screen.getByRole("button", { name: "e4, trống" })).toBeInTheDocument();
});

it("shows the result dialog for a finished game and lets me replay", async () => {
  setup(
    makeGame({
      status: GameStatus.FINISHED,
      result: GameResult.BLACK_WINS,
      termination: Termination.CHECKMATE,
      fen: MATE_FEN,
      black: create(UserSummarySchema, { id: "u1", displayName: "An" }),
      white: create(UserSummarySchema, { id: "u2", displayName: "Bình" }),
    }),
  );
  expect(await screen.findByText(/chiếu hết/i)).toBeInTheDocument();
  expect(screen.getByText("Bạn thắng")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Xem lại" }));
  expect(screen.getByRole("button", { name: "Về sảnh" })).toBeInTheDocument();
});

it("waiting game shows the code and the copy-link button", async () => {
  const writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  setup(makeGame({ status: GameStatus.WAITING, black: undefined, moves: [] }));
  expect(await screen.findByText("ROOM42")).toBeInTheDocument();
  click("Chép link mời");
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${location.origin}/phong/ROOM42`));
  expect(await screen.findByText("Đã chép link mời")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Huỷ phòng" })).toBeInTheDocument();
});

it("shows an incoming draw offer with accept and decline", async () => {
  const moves = Array.from({ length: 2 }, (_, i) => ({
    ply: i + 1,
    uci: i ? "e7e5" : "e2e4",
    san: "x",
  }));
  setup(makeGame({ moves, drawOffer: Color.BLACK }));
  expect(await screen.findByRole("button", { name: "Đồng ý" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Từ chối" })).toBeInTheDocument();
});

it("RF3 does not let a stale MakeMove response rewind a newer cached game", async () => {
  const holder: { ctx?: ReturnType<typeof setup> } = {};
  const keyFor = (c: ReturnType<typeof setup>) =>
    createQueryOptions(GameService.method.getGame, { gameId: "g1" }, { transport: c.transport })
      .queryKey;
  const makeMove = vi.fn(() => {
    // The provider applied the opponent's reply (v3) before this response (v2) landed.
    const c = holder.ctx!;
    c.router.options.context.queryClient.setQueryData(
      keyFor(c),
      create(GetGameResponseSchema, { game: makeGame({ version: 3n }) }),
    );
    return { game: makeGame({ version: 2n }) };
  });
  const ctx = setup(makeGame({ version: 1n }), { makeMove });
  holder.ctx = ctx;
  await screen.findByRole("grid", { name: "Bàn cờ" });
  click("e2, Tốt trắng");
  click("e4, trống");
  await waitFor(() => expect(makeMove).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 50));
  const cached = ctx.router.options.context.queryClient.getQueryData<{ game?: Game }>(keyFor(ctx));
  expect(cached?.game?.version).toBe(3n);
});

const finishedWhiteWins = (extra: Record<string, unknown> = {}) =>
  makeGame({
    status: GameStatus.FINISHED,
    result: GameResult.WHITE_WINS,
    termination: Termination.CHECKMATE,
    ...extra,
  });

it("shows points only to the winner", async () => {
  postGameStore.reset();
  postGameStore.put("g1", { pointsAwarded: 10n });
  const lost = setup(finishedWhiteWins({ white: makeGame().black, black: makeGame().white }));
  expect(await screen.findByText("Bạn thua")).toBeInTheDocument();
  expect(screen.queryByText(/Điểm: \+10/)).not.toBeInTheDocument();
  lost.unmount();
  setup(finishedWhiteWins());
  expect(await screen.findByText("Bạn thắng")).toBeInTheDocument();
  expect(screen.getByText("Điểm: +10")).toBeInTheDocument();
  postGameStore.reset();
});

it("a deleted opponent shows the placeholder name, no Elo lookup and no report button", async () => {
  const profile = vi.fn(() => ({}));
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, { getMe: () => ({ me }), getPublicProfile: profile } as never);
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(GameService, {
      getGame: () => ({
        game: makeGame({
          black: create(UserSummarySchema, {
            id: "u2",
            displayName: "Tài khoản đã xoá",
            deleted: true,
          }),
        }),
        serverTime: timestampFromMs(Date.now()),
      }),
    } as never);
  });
  renderApp("/van/g1", transport);
  expect(await screen.findByText("Tài khoản đã xoá")).toBeInTheDocument();
  expect(await screen.findByRole("grid", { name: "Bàn cờ" })).toBeInTheDocument();
  expect(profile).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: /Báo cáo/ })).not.toBeInTheDocument();
});

it("a live opponent still has a report button", async () => {
  setup(makeGame());
  expect(await screen.findByRole("button", { name: /Báo cáo/ })).toBeInTheDocument();
});

it("result dialog shows elo after reload", async () => {
  postGameStore.reset();
  setup(
    finishedWhiteWins({
      rated: true,
      outcome: create(GameOutcomeSchema, {
        whiteRatingDelta: 8,
        blackRatingDelta: -8,
        pointsAwarded: 10n,
        xpGained: 30n,
        progressionReady: true,
      }),
    }),
  );
  expect(await screen.findByText("Bạn thắng")).toBeInTheDocument();
  expect(screen.getByText("Elo: +8")).toBeInTheDocument();
  expect(screen.getByText("Điểm: +10")).toBeInTheDocument();
  expect(screen.getByText("Kinh nghiệm: +30")).toBeInTheDocument();
});

it("falls back to event store before progression is ready", async () => {
  postGameStore.reset();
  postGameStore.put("g1", { xpGained: 25n, levelUp: true, level: 4 });
  setup(
    finishedWhiteWins({
      rated: true,
      outcome: create(GameOutcomeSchema, {
        whiteRatingDelta: 8,
        blackRatingDelta: -8,
        progressionReady: false,
      }),
    }),
  );
  expect(await screen.findByText("Elo: +8")).toBeInTheDocument();
  expect(screen.getByText("Kinh nghiệm: +25")).toBeInTheDocument();
  expect(screen.getByText("Lên cấp 4")).toBeInTheDocument();
  postGameStore.reset();
});

it("shows the result next to the reason after closing the dialog", async () => {
  setup(finishedWhiteWins());
  fireEvent.click(await screen.findByRole("button", { name: "Xem lại" }));
  expect(screen.getByText("Bạn thắng · chiếu hết")).toBeInTheDocument();
});

it("shows the first-move countdown for unlimited games", async () => {
  setup(
    makeGame({
      timeControl: create(TimeControlSchema, { initialSeconds: 0, incrementSeconds: 0 }),
      deadlineAt: timestampFromMs(Date.now() + 23_000),
    }),
  );
  expect(await screen.findByText(/Đi nước đầu: \d+s/)).toBeInTheDocument();
});

it("offers a flip button that turns the board", async () => {
  setup(makeGame());
  const grid = await screen.findByRole("grid", { name: "Bàn cờ" });
  expect(grid.querySelector("button")).toHaveAccessibleName("a8, Xe đen");
  fireEvent.click(screen.getByRole("button", { name: "Lật bàn" }));
  expect(grid.querySelector("button")).toHaveAccessibleName("h1, Xe trắng");
});

it("uses the 2D board and hides the 2D/3D switch without WebGL", async () => {
  setup(makeGame());
  expect(await screen.findByRole("grid", { name: "Bàn cờ" })).toBeInTheDocument();
  expect(screen.queryByRole("group", { name: "Kiểu bàn cờ" })).toBeNull();
  expect(screen.queryByRole("img", { name: "Bàn cờ 3D" })).toBeNull();
});

it("still renders a playable board when the catalog manifest cannot be fetched", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Promise.reject(new TypeError("offline"))),
  );
  setup(makeGame());
  const grid = await screen.findByRole("grid", { name: "Bàn cờ" }, { timeout: 3000 });
  expect(grid.querySelectorAll("button")).toHaveLength(64);
});

const OPENING = [
  create(MoveSchema, { ply: 1, uci: "e2e4", san: "e4" }),
  create(MoveSchema, { ply: 2, uci: "e7e5", san: "e5" }),
];
const AFTER_E5 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2";
const AFTER_NF3 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2";
const AFTER_NC6 = "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3";

function moveMade(seq: bigint, version: bigint, move: { uci: string; san: string }, fen: string) {
  return create(ServerEventSchema, {
    topic: "game:g1",
    seq,
    payload: {
      case: "moveMade",
      value: create(MoveMadeSchema, {
        gameId: "g1",
        move: create(MoveSchema, { ply: Number(version), ...move }),
        fen,
        clock: create(ClockSchema, { whiteMs: 290_000n, blackMs: 290_000n }),
        serverTime: timestampFromMs(Date.now()),
        version,
      }),
    },
  });
}

it("RF1 a reload rebuilds from GetGame with the right clocks, side to move and no duplicate moves", async () => {
  const game = makeGame({
    moves: OPENING,
    fen: AFTER_E5,
    version: 2n,
    clock: create(ClockSchema, { whiteMs: 300_000n, blackMs: 280_000n }),
    deadlineAt: timestampFromMs(Date.now() + 65_000),
  });
  setup(game);
  const list = await screen.findByLabelText("Danh sách nước đi");
  expect(within(list).getAllByText(/^e[45]$/)).toHaveLength(2);
  expect(screen.getByText(/^1:0[45]$/)).toBeInTheDocument();
  expect(screen.getByText("4:40")).toBeInTheDocument();
  // The reconnect handshake refetches; the same snapshot must not double the moves.
  (await socket()).emit(
    create(ServerEventSchema, {
      topic: "user:u1",
      seq: 1n,
      payload: { case: "hello", value: create(HelloSchema, {}) },
    }),
  );
  await new Promise((r) => setTimeout(r, 30));
  expect(within(screen.getByLabelText("Danh sách nước đi")).getAllByText(/^e[45]$/)).toHaveLength(
    2,
  );
});

it("RF3 opponent's move lands before my MakeMove fails: server state shown, my move dropped, input back", async () => {
  let reject: (e: unknown) => void = () => {};
  const makeMove = vi.fn(
    () =>
      new Promise((_, rej) => {
        reject = rej;
      }),
  );
  let server = makeGame({ moves: OPENING, fen: AFTER_E5, version: 2n });
  setup(server, {
    getGame: () => ({ game: server, serverTime: timestampFromMs(Date.now()) }),
    makeMove,
  });
  await screen.findByRole("grid", { name: "Bàn cờ" });
  const ws = await socket();
  click("d2, Tốt trắng");
  click("d4, trống");
  await waitFor(() => expect(makeMove).toHaveBeenCalled());
  expect(screen.getByRole("button", { name: "d4, Tốt trắng" })).toBeInTheDocument();
  // The server had already taken another white move and the reply (versions 3 and 4).
  server = makeGame({
    moves: [
      ...OPENING,
      create(MoveSchema, { ply: 3, uci: "g1f3", san: "Nf3" }),
      create(MoveSchema, { ply: 4, uci: "b8c6", san: "Nc6" }),
    ],
    fen: AFTER_NC6,
    version: 4n,
  });
  ws.emit(moveMade(1n, 3n, { uci: "g1f3", san: "Nf3" }, AFTER_NF3));
  ws.emit(moveMade(2n, 4n, { uci: "b8c6", san: "Nc6" }, AFTER_NC6));
  await act(async () => {
    reject(new ConnectError("Thế cờ đã thay đổi, vui lòng tải lại ván.", Code.FailedPrecondition));
  });
  expect(await screen.findByText("Thế cờ đã thay đổi, vui lòng tải lại ván.")).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "c6, Mã đen" })).toBeInTheDocument(),
  );
  expect(screen.getByRole("button", { name: "f3, Mã trắng" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "d4, trống" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "d2, Tốt trắng" })).toBeInTheDocument();
  // My turn again on the server's board: the input is live.
  click("d2, Tốt trắng");
  expect(screen.getByRole("button", { name: "d2, Tốt trắng" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

it("RF3 opponent's move lands before my MakeMove returns an older version: the newer state stays", async () => {
  let resolve: (v: unknown) => void = () => {};
  const makeMove = vi.fn(
    () =>
      new Promise((res) => {
        resolve = res;
      }),
  );
  setup(makeGame({ moves: OPENING, fen: AFTER_E5, version: 2n }), { makeMove });
  await screen.findByRole("grid", { name: "Bàn cờ" });
  const ws = await socket();
  click("g1, Mã trắng");
  click("f3, trống");
  await waitFor(() => expect(makeMove).toHaveBeenCalled());
  // My move (v3) and the reply (v4) arrive as events before the RPC answers with v3.
  ws.emit(moveMade(1n, 3n, { uci: "g1f3", san: "Nf3" }, AFTER_NF3));
  ws.emit(moveMade(2n, 4n, { uci: "b8c6", san: "Nc6" }, AFTER_NC6));
  await act(async () => {
    resolve({
      game: makeGame({
        moves: [...OPENING, create(MoveSchema, { ply: 3, uci: "g1f3", san: "Nf3" })],
        fen: AFTER_NF3,
        version: 3n,
      }),
    });
  });
  await new Promise((r) => setTimeout(r, 30));
  expect(screen.getByRole("button", { name: "c6, Mã đen" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "b8, trống" })).toBeInTheDocument();
  click("d2, Tốt trắng");
  expect(screen.getByRole("button", { name: "d2, Tốt trắng" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

it("RF4 clocks follow the server time even when the device clock is minutes off", async () => {
  const skew = 5 * 60_000; // the device runs five minutes behind the server
  const serverNowMs = Date.now() + skew;
  const game = makeGame({
    moves: OPENING,
    fen: AFTER_E5,
    version: 2n,
    deadlineAt: timestampFromMs(serverNowMs + 65_000),
  });
  setup(game, { getGame: () => ({ game, serverTime: timestampFromMs(serverNowMs) }) });
  expect(await screen.findByText(/^1:0[45]$/)).toBeInTheDocument();
  expect(screen.queryByText(/^6:0\d$/)).toBeNull();
});

// --- Spectator mode (viewer not seated in the game) ---

const GUEST_GAME_ID = "g1";

function setupGuest(
  game: Game | ConnectError,
  rpc: Record<string, unknown> = {},
  meGate?: Promise<void>,
) {
  const watchGame = vi.fn(() => ({}));
  const getMe = vi.fn(() => {
    const fail = () => new ConnectError("no session", Code.Unauthenticated);
    if (!meGate) throw fail();
    return meGate.then(() => {
      throw fail();
    });
  });
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe,
      getPublicProfile: (req: { userId: string }) => ({
        profile: {
          ratings: [
            create(RatingSchema, {
              category: RatingCategory.BLITZ,
              rating: req.userId === "u1" ? 1500 : 1400,
            }),
          ],
        },
      }),
    } as never);
    service(RealtimeService, { issueTicket: () => ({ ticket: "g" }) });
    service(GameService, {
      getGame: () => {
        if (game instanceof ConnectError) throw game;
        return { game, serverTime: timestampFromMs(Date.now()) };
      },
      watchGame,
      unwatchGame: () => ({}),
      ...rpc,
    } as never);
  });
  return { watchGame, getMe, ...renderApp(`/van/${GUEST_GAME_ID}`, transport) };
}

function helloEvent(connectionId: string, guest: boolean) {
  return create(ServerEventSchema, {
    topic: guest ? "guest" : "user:u1",
    seq: 1n,
    payload: { case: "hello", value: create(HelloSchema, { connectionId, guest }) },
  });
}

const liveGame = (extra: Record<string, unknown> = {}) =>
  makeGame({
    moves: OPENING,
    fen: AFTER_E5,
    version: 2n,
    category: RatingCategory.BLITZ,
    rated: true,
    ...extra,
  });

it("guest watches an active game", async () => {
  const { watchGame, getMe, router } = setupGuest(liveGame());
  const grid = await screen.findByRole("grid", { name: "Bàn cờ" });
  expect(grid).toHaveAttribute("aria-disabled", "true");
  expect(router.state.location.pathname).toBe("/van/g1");
  expect(screen.getByText("Đang xem trực tiếp")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Đầu hàng" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Xin hòa" })).not.toBeInTheDocument();
  // Both players' Elo, from their public profiles.
  expect(await screen.findByText("Elo 1500")).toBeInTheDocument();
  expect(screen.getByText("Elo 1400")).toBeInTheDocument();
  // White is at the bottom and the pieces cannot be moved.
  expect(grid.querySelector("button")).toHaveAccessibleName("a8, Xe đen");
  fireEvent.click(screen.getByRole("button", { name: "g1, Mã trắng" }));
  expect(screen.getByRole("button", { name: "g1, Mã trắng" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );

  const ws = await socket();
  ws.emit(helloEvent("c1", true));
  await waitFor(() =>
    expect(watchGame).toHaveBeenCalledWith(
      expect.objectContaining({ gameId: "g1", connectionId: "c1" }),
      expect.anything(),
    ),
  );
  ws.emit(moveMade(1n, 3n, { uci: "g1f3", san: "Nf3" }, AFTER_NF3));
  expect(getMe.mock.calls.length).toBeLessThanOrEqual(2);
  expect(
    await within(screen.getByLabelText("Danh sách nước đi")).findByText("Nf3"),
  ).toBeInTheDocument();
});

it("guest opening a waiting game sees not found", async () => {
  const { router } = setupGuest(new ConnectError("không tìm thấy ván", Code.NotFound));
  expect(
    await screen.findByText("Không tìm thấy ván này. Ván có thể chưa bắt đầu hoặc không tồn tại."),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Xem các ván đang diễn ra" })).toHaveAttribute(
    "href",
    "/xem",
  );
  expect(router.state.location.pathname).toBe("/van/g1");
});

it("player view unchanged", async () => {
  const watchGame = vi.fn(() => ({}));
  setup(liveGame(), { watchGame });
  expect(await screen.findByRole("button", { name: "Đầu hàng" })).toBeInTheDocument();
  expect(screen.queryByText("Đang xem trực tiếp")).not.toBeInTheDocument();
  const ws = await socket();
  ws.emit(helloEvent("c1", false));
  await new Promise((r) => setTimeout(r, 30));
  expect(watchGame).not.toHaveBeenCalled();
  expect(FakeWebSocket.instances).toHaveLength(1);
});

it("spectator sees the result line and both Elo changes after the game", async () => {
  setupGuest(
    liveGame({
      status: GameStatus.FINISHED,
      result: GameResult.WHITE_WINS,
      termination: Termination.RESIGN,
      outcome: create(GameOutcomeSchema, { whiteRatingDelta: 8, blackRatingDelta: -8 }),
    }),
  );
  expect(await screen.findByText("Trắng thắng · đầu hàng")).toBeInTheDocument();
  expect(screen.getByText("An: Elo +8")).toBeInTheDocument();
  expect(screen.getByText("Bình: Elo -8")).toBeInTheDocument();
  // No player dialog and no button that needs a login.
  expect(screen.queryByRole("button", { name: "Xem lại" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Về sảnh" })).not.toBeInTheDocument();
});

it("shows no player UI to a guest while GetMe is still loading", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const getGame = vi.fn();
  const finished = liveGame({
    status: GameStatus.FINISHED,
    result: GameResult.WHITE_WINS,
    termination: Termination.RESIGN,
  });
  getGame.mockImplementation(() => ({ game: finished, serverTime: timestampFromMs(Date.now()) }));
  setupGuest(finished, { getGame }, gate);
  await waitFor(() => expect(getGame).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 50));
  // GetGame has answered, GetMe has not: no result dialog, no player actions.
  expect(screen.queryByRole("button", { name: "Xem lại" })).not.toBeInTheDocument();
  expect(screen.queryByText(/Đã gửi lời xin hòa/)).not.toBeInTheDocument();
  await act(async () => release());
  expect(await screen.findByText("Trắng thắng · đầu hàng")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Xem lại" })).not.toBeInTheDocument();
});

it("shows no player actions to a guest on an active game while GetMe is loading", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  setupGuest(liveGame(), {}, gate);
  await new Promise((r) => setTimeout(r, 50));
  expect(screen.queryByText(/Đã gửi lời xin hòa/)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Đầu hàng" })).not.toBeInTheDocument();
  await act(async () => release());
  expect(await screen.findByText("Đang xem trực tiếp")).toBeInTheDocument();
});

it("a failing GetMe is not refetched without end and the page does not flicker", async () => {
  const getMe = vi.fn(() => {
    throw new ConnectError("down", Code.Unavailable);
  });
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, { getMe, getPublicProfile: () => ({}) } as never);
    service(RealtimeService, { issueTicket: () => ({ ticket: "g" }) });
    service(GameService, {
      getGame: () => ({ game: liveGame(), serverTime: timestampFromMs(Date.now()) }),
    } as never);
  });
  renderApp("/van/g1", transport);
  await screen.findByRole("grid", { name: "Bàn cờ" });
  await new Promise((r) => setTimeout(r, 400));
  expect(getMe.mock.calls.length).toBeLessThanOrEqual(2);
  expect(screen.getByRole("grid", { name: "Bàn cờ" })).toBeInTheDocument();
});

it("resign confirmation focuses the least destructive button", async () => {
  setup(liveGame());
  fireEvent.click(await screen.findByRole("button", { name: "Đầu hàng" }));
  expect(await screen.findByRole("button", { name: "Tiếp tục chơi" })).toHaveFocus();
});

it("toggles the room focus layout, moves focus between the buttons and Escape leaves it", async () => {
  const requestFullscreen = vi.fn(() => Promise.resolve());
  Object.defineProperty(document.documentElement, "requestFullscreen", {
    value: requestFullscreen,
    configurable: true,
    writable: true,
  });
  try {
    setup(makeGame());
    await screen.findByRole("grid", { name: "Bàn cờ" });
    const room = () => document.querySelector(".room-expanded");
    expect(room()).toBeNull();
    const enter = screen.getByRole("button", { name: "Toàn màn hình" });
    expect(enter.closest("aside")).not.toBeNull();
    // Loading the room must not steal focus for the toggle.
    expect(enter).not.toHaveFocus();
    expect(enter).not.toHaveAttribute("aria-keyshortcuts");
    fireEvent.click(enter);
    const exit = screen.getByRole("button", { name: "Thoát toàn màn hình" });
    expect(room()).not.toBeNull();
    expect(exit.closest(".room-expanded .room-toolbar")).not.toBeNull();
    expect(exit).toHaveAttribute("aria-keyshortcuts", "Escape");
    expect(screen.queryByRole("button", { name: "Toàn màn hình" })).toBeNull();
    expect(exit).toHaveFocus();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(room()).toBeNull();
    const back = screen.getByRole("button", { name: "Toàn màn hình" });
    expect(back).not.toHaveAttribute("aria-keyshortcuts");
    expect(back).toHaveFocus();
    expect(requestFullscreen).not.toHaveBeenCalled();
  } finally {
    delete (document.documentElement as unknown as Record<string, unknown>).requestFullscreen;
  }
});

it("renders the board with the viewer's stored board override instead of the match board", async () => {
  localStorage.setItem(
    "monarch.roomDisplay.v2.u1",
    JSON.stringify({ games: { g1: { board: "b2" } }, order: ["g1"] }),
  );
  const fetchMock = vi.fn(async (url: string) =>
    url.endsWith("manifest.json")
      ? new Response(
          JSON.stringify({
            b1: {
              kind: "board",
              version: 1,
              format: "json",
              isDefault: true,
              files: { theme: "/t1.json" },
            },
            b2: { kind: "board", version: 1, format: "json", files: { theme: "/t2.json" } },
          }),
        )
      : new Response(JSON.stringify({ light: "#eee", dark: "#555", frame: "#222", trim: "#aa8" })),
  );
  vi.stubGlobal("fetch", fetchMock);
  setup(makeGame());
  await screen.findByRole("grid", { name: "Bàn cờ" });
  const urls = fetchMock.mock.calls.map(([url]) => url);
  expect(urls).toContain("/t2.json");
  expect(urls).not.toContain("/t1.json");
});
