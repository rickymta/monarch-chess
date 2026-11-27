import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import {
  AccountService,
  LeaderboardEntrySchema,
  LeaderboardKind,
  LeaderboardService,
  MeSchema,
  PageInfoSchema,
  PublicProfileSchema,
  RankTier,
  RatingCategory,
  RealtimeService,
  UserSummarySchema,
  type GetLeaderboardRequest,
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

const user = (id: string, name: string) =>
  create(UserSummarySchema, { id, displayName: name, avatar: "pawn" });
const entries = [
  create(LeaderboardEntrySchema, {
    rank: 1,
    user: user("u9", "Lan"),
    rating: 1850,
    games: 40,
    tier: RankTier.KNIGHT,
    division: 2,
    rankPoints: 35,
  }),
  create(LeaderboardEntrySchema, {
    rank: 2,
    user: user("u1", "An"),
    rating: 1700,
    games: 22,
    tier: RankTier.PAWN,
    division: 1,
    rankPoints: 10,
  }),
];

function transport(
  opts: {
    guest?: boolean;
    list?: ReturnType<typeof entries.slice>;
    total?: number;
    getLeaderboard?: (req: GetLeaderboardRequest) => unknown;
    getPublicProfile?: unknown;
  } = {},
) {
  const me = create(MeSchema, { user: user("u1", "An"), emailVerified: true, points: 5n });
  return createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => {
        if (opts.guest) throw new ConnectError("no", Code.Unauthenticated);
        return { me };
      },
      getPublicProfile:
        opts.getPublicProfile ??
        (() => ({
          profile: create(PublicProfileSchema, { user: user("u9", "Lan") }),
        })),
    } as never);
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(LeaderboardService, {
      getLeaderboard:
        opts.getLeaderboard ??
        (() => ({
          entries: opts.list ?? entries,
          page: create(PageInfoSchema, { total: opts.total ?? 2 }),
        })),
    } as never);
  });
}

it("renders elo leaderboard for guests", async () => {
  const getLeaderboard = vi.fn(() => ({
    entries,
    page: create(PageInfoSchema, { total: 2 }),
  }));
  const { router } = renderApp("/bang-xep-hang", transport({ guest: true, getLeaderboard }));
  expect(await screen.findByText("Lan")).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/bang-xep-hang");
  expect(getLeaderboard).toHaveBeenCalledWith(
    expect.objectContaining({
      category: RatingCategory.BLITZ,
      kind: LeaderboardKind.ELO,
      page: expect.objectContaining({ page: 1, pageSize: 50 }),
    }),
    expect.anything(),
  );
  expect(screen.getByText("1850")).toBeInTheDocument();
  expect(screen.getByText("40 ván")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Lan/ })).toHaveAttribute("href", "/nguoi-choi/u9");
});

it("switches to season rank", async () => {
  const getLeaderboard = vi.fn(() => ({
    entries,
    page: create(PageInfoSchema, { total: 2 }),
  }));
  const { router } = renderApp("/bang-xep-hang", transport({ getLeaderboard }));
  await screen.findByText("Lan");
  fireEvent.click(screen.getByRole("tab", { name: "Rank mùa" }));
  expect(await screen.findByText("Mã II · 35 điểm")).toBeInTheDocument();
  expect(getLeaderboard).toHaveBeenCalledWith(
    expect.objectContaining({ kind: LeaderboardKind.SEASON_RANK }),
    expect.anything(),
  );
  expect(router.state.location.search).toMatchObject({ loai: "mua" });
  fireEvent.click(screen.getByRole("tab", { name: "Rapid" }));
  await waitFor(() =>
    expect(getLeaderboard).toHaveBeenCalledWith(
      expect.objectContaining({ category: RatingCategory.RAPID }),
      expect.anything(),
    ),
  );
  expect(router.state.location.search).toMatchObject({ loai: "mua", the_thuc: "rapid" });
});

it("highlights own row", async () => {
  renderApp("/bang-xep-hang", transport());
  const own = (await screen.findByText("An")).closest("tr") as HTMLElement;
  expect(own).toHaveAttribute("aria-current", "true");
  expect((await screen.findByText("Lan")).closest("tr")).not.toHaveAttribute("aria-current");
});

it("empty state message", async () => {
  renderApp("/bang-xep-hang", transport({ list: [], total: 0 }));
  expect(
    await screen.findByText("Chưa có ai đủ điều kiện. Cần ít nhất 10 ván tính Elo trong 30 ngày."),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "Rank mùa" }));
  expect(await screen.findByText("Mùa này chưa có ván xếp hạng nào.")).toBeInTheDocument();
});

it("reads the tab and page from the URL", async () => {
  const getLeaderboard = vi.fn(() => ({
    entries,
    page: create(PageInfoSchema, { total: 100 }),
  }));
  renderApp("/bang-xep-hang?loai=mua&the_thuc=bullet&trang=2", transport({ getLeaderboard }));
  await screen.findByText("Lan");
  expect(getLeaderboard).toHaveBeenCalledWith(
    expect.objectContaining({
      category: RatingCategory.BULLET,
      kind: LeaderboardKind.SEASON_RANK,
      page: expect.objectContaining({ page: 2, pageSize: 50 }),
    }),
    expect.anything(),
  );
});

it("guest can open public profile", async () => {
  const { router } = renderApp("/nguoi-choi/u9", transport({ guest: true }));
  expect(await screen.findByRole("heading", { name: "Lan" })).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/nguoi-choi/u9");
});

it("clamps an out-of-range page to the last of the top 100", async () => {
  const getLeaderboard = vi.fn(() => ({
    entries,
    page: create(PageInfoSchema, { total: 100 }),
  }));
  renderApp("/bang-xep-hang?trang=5", transport({ getLeaderboard }));
  await screen.findByText("Lan");
  expect(getLeaderboard).toHaveBeenCalledWith(
    expect.objectContaining({ page: expect.objectContaining({ page: 2, pageSize: 50 }) }),
    expect.anything(),
  );
  expect(screen.getByText("Trang 2/2")).toBeInTheDocument();
});
