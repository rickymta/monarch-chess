import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import {
  AccountService,
  GameSchema,
  GameService,
  LeaderboardService,
  MeSchema,
  PageInfoSchema,
  RealtimeService,
  TimeControlSchema,
  UserSummarySchema,
  type ListLiveGamesRequest,
} from "@monarch/api";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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

const user = (id: string, name: string) =>
  create(UserSummarySchema, { id, displayName: name, avatar: "pawn" });
const liveGame = (id: string, white: string, black: string, rated: boolean) =>
  create(GameSchema, {
    id,
    white: user(`w-${id}`, white),
    black: user(`b-${id}`, black),
    rated,
    timeControl: create(TimeControlSchema, { initialSeconds: 300, incrementSeconds: 0 }),
  });

function transport(
  opts: {
    guest?: boolean;
    games?: ReturnType<typeof liveGame>[];
    total?: number;
    listLiveGames?: (req: ListLiveGamesRequest) => unknown;
  } = {},
) {
  const me = create(MeSchema, { user: user("u1", "An"), emailVerified: true });
  return createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => {
        if (opts.guest) throw new ConnectError("no", Code.Unauthenticated);
        return { me };
      },
    } as never);
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(LeaderboardService, { getLeaderboard: () => ({ entries: [] }) } as never);
    service(GameService, {
      listLiveGames:
        opts.listLiveGames ??
        (() => ({
          games: opts.games ?? [],
          page: create(PageInfoSchema, { total: opts.total ?? opts.games?.length ?? 0 }),
        })),
    } as never);
  });
}

it("lists live games for guests", async () => {
  const listLiveGames = vi.fn(() => ({
    games: [liveGame("g1", "Lan", "Minh", true), liveGame("g2", "Hà", "Bảo", false)],
    page: create(PageInfoSchema, { total: 2 }),
  }));
  const { router } = renderApp("/xem", transport({ guest: true, listLiveGames }));
  expect(await screen.findByText("Lan")).toBeInTheDocument();
  expect(screen.getByText("Minh")).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/xem");
  expect(listLiveGames).toHaveBeenCalledWith(
    expect.objectContaining({ page: expect.objectContaining({ page: 1, pageSize: 20 }) }),
    expect.anything(),
  );
  const first = screen.getByRole("link", { name: /Lan.*Minh/ });
  expect(first).toHaveAttribute("href", "/van/g1");
  expect(within(first).getByText("5+0")).toBeInTheDocument();
  expect(within(first).getByText("Tính Elo")).toBeInTheDocument();
  expect(
    within(screen.getByRole("link", { name: /Hà.*Bảo/ })).getByText("Giao hữu"),
  ).toBeInTheDocument();
});

it("empty state", async () => {
  renderApp("/xem", transport({ guest: true }));
  expect(await screen.findByText("Hiện chưa có ván nào đang diễn ra.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Tìm trận" })).toHaveAttribute("href", "/");
});

it("pages through more than 20 games", async () => {
  const listLiveGames = vi.fn((req: ListLiveGamesRequest) => ({
    games: [liveGame(`g${req.page?.page}`, `Trắng${req.page?.page}`, "Đen", false)],
    page: create(PageInfoSchema, { total: 45 }),
  }));
  renderApp("/xem", transport({ listLiveGames }));
  await screen.findByText("Trắng1");
  fireEvent.click(screen.getByRole("button", { name: "Trang sau" }));
  expect(await screen.findByText("Trắng2")).toBeInTheDocument();
  expect(screen.getByText("Trang 2/3")).toBeInTheDocument();
});

it("steps back when the list shrinks below the current page", async () => {
  const listLiveGames = vi.fn((req: ListLiveGamesRequest) =>
    req.page?.page === 2
      ? { games: [], page: create(PageInfoSchema, { total: 5 }) }
      : {
          games: [liveGame("g1", "Trắng1", "Đen", false)],
          page: create(PageInfoSchema, { total: 25 }),
        },
  );
  renderApp("/xem", transport({ listLiveGames }));
  await screen.findByText("Trắng1");
  fireEvent.click(screen.getByRole("button", { name: "Trang sau" }));
  await waitFor(() => expect(listLiveGames).toHaveBeenCalledTimes(3));
  expect(await screen.findByText("Trắng1")).toBeInTheDocument();
  expect(screen.queryByText("Hiện chưa có ván nào đang diễn ra.")).not.toBeInTheDocument();
  expect(listLiveGames).toHaveBeenLastCalledWith(
    expect.objectContaining({ page: expect.objectContaining({ page: 1 }) }),
    expect.anything(),
  );
});

it("lobby has no coming-soon tiles and previews live games", async () => {
  renderApp("/?khu=khan-dai", transport({ games: [liveGame("g1", "Lan", "Minh", true)] }));
  const preview = within(await screen.findByRole("region", { name: "Ván đang diễn ra" }));
  expect(await preview.findByText("Lan")).toBeInTheDocument();
  expect(preview.getByRole("link", { name: "Xem tất cả" })).toHaveAttribute("href", "/xem");
  expect(screen.queryByText(/Sắp có/)).not.toBeInTheDocument();
});

it("login page links guests to live games and the leaderboard", async () => {
  renderApp("/dang-nhap", transport({ guest: true }));
  expect(await screen.findByRole("link", { name: "Xem ván đang diễn ra" })).toHaveAttribute(
    "href",
    "/xem",
  );
  expect(screen.getByRole("link", { name: "Bảng xếp hạng" })).toHaveAttribute(
    "href",
    "/bang-xep-hang",
  );
});
