import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import {
  AccountService,
  ClockSchema,
  Color,
  GameLoadoutSchema,
  GameResult,
  GameSchema,
  GameService,
  GameStatus,
  MeSchema,
  RealtimeService,
  Termination,
  TimeControlSchema,
  UserSummarySchema,
  type Game,
} from "@monarch/api";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderApp } from "@/test/render";

class FakeWebSocket {
  onmessage = null;
  onclose = null;
  send = vi.fn();
  close = vi.fn();
}

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const MATE_FEN = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3";

beforeEach(() => {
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
afterEach(() => vi.unstubAllGlobals());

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
  return renderApp("/van/g1", transport);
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

it("drops the optimistic move and toasts when the server rejects it", async () => {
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
