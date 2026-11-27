import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { createRouterTransport } from "@connectrpc/connect";
import {
  AccountService,
  GameOutcomeSchema,
  GameResult,
  GameSchema,
  GameService,
  GameStatus,
  MeSchema,
  RealtimeService,
  Termination,
  TimeControlSchema,
  UserSummarySchema,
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

beforeEach(() => vi.stubGlobal("WebSocket", FakeWebSocket));
afterEach(() => vi.unstubAllGlobals());

const me = create(MeSchema, { user: create(UserSummarySchema, { id: "u1", displayName: "An" }) });
const game = create(GameSchema, {
  id: "g1",
  white: create(UserSummarySchema, { id: "u1", displayName: "An" }),
  black: create(UserSummarySchema, { id: "u2", displayName: "Chi" }),
  timeControl: create(TimeControlSchema, { initialSeconds: 180, incrementSeconds: 2 }),
  status: GameStatus.FINISHED,
  result: GameResult.WHITE_WINS,
  termination: Termination.CHECKMATE,
  createdAt: timestampFromMs(Date.UTC(2026, 10, 5, 12)),
});

function transport(listMyGames: (req: { page?: { page: number } }) => unknown) {
  return createRouterTransport(({ service }) => {
    service(AccountService, { getMe: () => ({ me }) });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(GameService, { listMyGames } as never);
  });
}

it("lists a finished game and opens it on click", async () => {
  const listMyGames = vi.fn(() => ({
    games: [game],
    page: { page: 1, pageSize: 20, total: 1 },
  }));
  const { router } = renderApp("/lich-su", transport(listMyGames));
  expect(await screen.findByText("Thắng")).toBeInTheDocument();
  expect(screen.getByText("Chiếu hết")).toBeInTheDocument();
  expect(screen.getByText("3+2")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Chi" })).toHaveAttribute("href", "/nguoi-choi/u2");
  fireEvent.click(screen.getByRole("link", { name: /Thắng/ }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/van/g1"));
});

it("history shows rating delta", async () => {
  const rated = create(GameSchema, {
    ...game,
    rated: true,
    outcome: create(GameOutcomeSchema, { whiteRatingDelta: 8, blackRatingDelta: -8 }),
  });
  const listMyGames = vi.fn(() => ({
    games: [rated],
    page: { page: 1, pageSize: 20, total: 1 },
  }));
  renderApp("/lich-su", transport(listMyGames));
  expect(await screen.findByText("+8")).toBeInTheDocument();
  expect(screen.queryByText("-8")).not.toBeInTheDocument();
});

it("pages through history, 1-based", async () => {
  const listMyGames = vi.fn((req: { page?: { page: number } }) => ({
    games: [game],
    page: { page: req.page?.page ?? 1, pageSize: 20, total: 45 },
  }));
  renderApp("/lich-su", transport(listMyGames));
  await screen.findByText("Trang 1/3");
  fireEvent.click(screen.getByRole("button", { name: "Trang sau" }));
  expect(await screen.findByText("Trang 2/3")).toBeInTheDocument();
  expect(listMyGames).toHaveBeenLastCalledWith(
    expect.objectContaining({ page: expect.objectContaining({ page: 2, pageSize: 20 }) }),
    expect.anything(),
  );
});

it("shows an empty state", async () => {
  renderApp(
    "/lich-su",
    transport(() => ({ games: [], page: { page: 1, pageSize: 20, total: 0 } })),
  );
  expect(await screen.findByText("Bạn chưa chơi ván nào.")).toBeInTheDocument();
});

it("labels sub-minute time controls in seconds", async () => {
  const g = create(GameSchema, {
    ...game,
    timeControl: create(TimeControlSchema, { initialSeconds: 30, incrementSeconds: 0 }),
  });
  renderApp(
    "/lich-su",
    transport(() => ({ games: [g], page: { page: 1, pageSize: 20, total: 1 } })),
  );
  expect(await screen.findByText("30s+0")).toBeInTheDocument();
});

it("shows a deleted opponent as plain text without a profile link", async () => {
  const deleted = create(GameSchema, {
    ...game,
    black: create(UserSummarySchema, { id: "u2", displayName: "Tài khoản đã xoá", deleted: true }),
  });
  const listMyGames = vi.fn(() => ({
    games: [deleted],
    page: { page: 1, pageSize: 20, total: 1 },
  }));
  renderApp("/lich-su", transport(listMyGames));
  expect(await screen.findByText("Tài khoản đã xoá")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Tài khoản đã xoá" })).not.toBeInTheDocument();
});
