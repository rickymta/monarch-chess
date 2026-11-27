import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { createRouterTransport } from "@connectrpc/connect";
import {
  AccountService,
  AuthService,
  MeSchema,
  PointTransactionSchema,
  ProgressSchema,
  RankTier,
  RatingCategory,
  RatingSchema,
  RealtimeService,
  SeasonRankSchema,
  SeasonSchema,
  SeasonService,
  SessionInfoSchema,
  ShopService,
  UserSummarySchema,
} from "@monarch/api";
import { createQueryOptions } from "@connectrpc/connect-query";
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

const me = create(MeSchema, {
  user: create(UserSummarySchema, { id: "u1", displayName: "An", avatar: "pawn" }),
  email: "an@example.com",
  emailVerified: true,
  points: 120n,
  progress: create(ProgressSchema, { level: 3, xp: 250n, xpIntoLevel: 50n, xpForNextLevel: 200n }),
  ratings: [create(RatingSchema, { category: RatingCategory.BLITZ, rating: 1250, games: 10 })],
  seasonRanks: [
    create(SeasonRankSchema, {
      category: RatingCategory.BLITZ,
      tier: RankTier.KNIGHT,
      division: 2,
      points: 35,
    }),
  ],
});

function transport(extra: Record<string, unknown> = {}) {
  return createRouterTransport(({ service }) => {
    service(AccountService, { getMe: () => ({ me }), ...(extra.account as object) });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(SeasonService, {
      getCurrentSeason: () => ({
        season: create(SeasonSchema, {
          id: "2026-11",
          startsAt: timestampFromMs(Date.UTC(2026, 10, 1, 12)),
          endsAt: timestampFromMs(Date.UTC(2026, 11, 1, 12)),
        }),
      }),
    });
    service(AuthService, {
      listSessions: () => ({
        sessions: [
          create(SessionInfoSchema, { id: "s1", userAgent: "Firefox", current: true }),
          create(SessionInfoSchema, { id: "s2", userAgent: "Safari", current: false }),
        ],
      }),
      ...(extra.auth as object),
    });
    service(ShopService, {
      getPointHistory: () => ({
        transactions: [
          create(PointTransactionSchema, {
            id: "t1",
            delta: 10n,
            reason: "game_win",
            createdAt: timestampFromMs(Date.UTC(2026, 10, 2, 12)),
          }),
          create(PointTransactionSchema, { id: "t2", delta: -5n, reason: "weird_code" }),
        ],
        page: { page: 1, pageSize: 20, total: 2 },
        balance: 120n,
      }),
    } as never);
  });
}

it("shows level, Elo, season rank, sessions and point history", async () => {
  renderApp("/ho-so", transport());
  expect(await screen.findByText("Cấp độ 3")).toBeInTheDocument();
  expect(screen.getByRole("progressbar", { name: "Kinh nghiệm" })).toHaveAttribute(
    "aria-valuenow",
    "25",
  );
  expect(screen.getAllByText("Blitz")[0]?.closest("li")).toHaveTextContent("Blitz 1250");
  expect(screen.getByText("Bullet").closest("li")).toHaveTextContent("Bullet —");
  expect(screen.getByText("Mã II · 35 điểm")).toBeInTheDocument();
  expect(await screen.findByText("Mùa 2026-11: 01/11 – 01/12")).toBeInTheDocument();
  expect(await screen.findByText("Phiên này")).toBeInTheDocument();
  expect(await screen.findByText("Thắng ván")).toBeInTheDocument();
  expect(screen.getByText("weird_code")).toBeInTheDocument();
  expect(screen.getByText("an@example.com")).toBeInTheDocument();
});

it("saves the display name and avatar and updates the cached profile", async () => {
  const updateProfile = vi.fn(() => ({
    me: create(MeSchema, {
      ...me,
      user: create(UserSummarySchema, { id: "u1", displayName: "Bình", avatar: "queen" }),
    }),
  }));
  renderApp("/ho-so", transport({ account: { updateProfile } }));
  const input = await screen.findByLabelText("Tên hiển thị");
  fireEvent.change(input, { target: { value: "Bình" } });
  fireEvent.click(screen.getByRole("radio", { name: "Hậu" }));
  fireEvent.click(screen.getByRole("button", { name: "Lưu hồ sơ" }));
  await waitFor(() =>
    expect(updateProfile).toHaveBeenCalledWith(
      expect.objectContaining({ displayName: "Bình", avatar: "queen" }),
      expect.anything(),
    ),
  );
  expect(await screen.findByText("Đã lưu hồ sơ")).toBeInTheDocument();
});

it("revokes another session but never the current one", async () => {
  const revokeSession = vi.fn(() => ({}));
  renderApp("/ho-so", transport({ auth: { revokeSession } }));
  await screen.findByText("Phiên này");
  expect(screen.getAllByRole("button", { name: "Thu hồi" })).toHaveLength(1);
  const row = screen.getByText("Safari").closest("li") as HTMLElement;
  fireEvent.click(within(row).getByRole("button", { name: "Thu hồi" }));
  await waitFor(() =>
    expect(revokeSession).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "s2" }),
      expect.anything(),
    ),
  );
});

it("public profile shows dashes without ratings and hides the game count", async () => {
  const getPublicProfile = vi.fn(() => ({
    profile: {
      user: create(UserSummarySchema, { id: "u2", displayName: "Chi", avatar: "rook" }),
      ratings: [],
      gamesPlayed: 0,
      progress: create(ProgressSchema, { level: 2 }),
      seasonRanks: [],
    },
  }));
  renderApp("/nguoi-choi/u2", transport({ account: { getPublicProfile } }));
  expect(await screen.findByRole("heading", { name: "Chi" })).toBeInTheDocument();
  expect(screen.getByText("Blitz").closest("li")).toHaveTextContent("Blitz —");
  expect(screen.queryByText(/Số ván/)).not.toBeInTheDocument();
});

it("public profile shows ratings and game count when the backend provides them", async () => {
  const getPublicProfile = vi.fn(() => ({
    profile: {
      user: create(UserSummarySchema, { id: "u2", displayName: "Chi", avatar: "rook" }),
      ratings: [create(RatingSchema, { category: RatingCategory.RAPID, rating: 1400, games: 4 })],
      gamesPlayed: 9,
      progress: create(ProgressSchema, { level: 2 }),
      seasonRanks: [],
    },
  }));
  renderApp("/nguoi-choi/u2", transport({ account: { getPublicProfile } }));
  expect(await screen.findByText("Số ván: 9")).toBeInTheDocument();
  expect(screen.getByText("Rapid").closest("li")).toHaveTextContent("Rapid 1400");
});

it("puts the saved profile into the getMe cache without refetching", async () => {
  const getMe = vi.fn(() => ({ me }));
  const updateProfile = vi.fn(() => ({
    me: create(MeSchema, {
      ...me,
      user: create(UserSummarySchema, { id: "u1", displayName: "Bình", avatar: "pawn" }),
    }),
  }));
  const t = transport({ account: { getMe, updateProfile } });
  const { router } = renderApp("/ho-so", t);
  fireEvent.change(await screen.findByLabelText("Tên hiển thị"), { target: { value: "Bình" } });
  await screen.findByText("Cấp độ 3");
  const callsBeforeSave = getMe.mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "Lưu hồ sơ" }));
  await screen.findByText("Đã lưu hồ sơ");
  const key = createQueryOptions(AccountService.method.getMe, {}, { transport: t }).queryKey;
  const cached = router.options.context.queryClient.getQueryData<{
    me?: { user?: { displayName: string } };
  }>(key);
  expect(cached?.me?.user?.displayName).toBe("Bình");
  expect(getMe).toHaveBeenCalledTimes(callsBeforeSave);
});

it("accepts a 64-character name", async () => {
  const updateProfile = vi.fn(() => ({ me }));
  renderApp("/ho-so", transport({ account: { updateProfile } }));
  const long = "x".repeat(64);
  fireEvent.change(await screen.findByLabelText("Tên hiển thị"), { target: { value: long } });
  fireEvent.click(screen.getByRole("button", { name: "Lưu hồ sơ" }));
  await waitFor(() =>
    expect(updateProfile).toHaveBeenCalledWith(
      expect.objectContaining({ displayName: long }),
      expect.anything(),
    ),
  );
});
