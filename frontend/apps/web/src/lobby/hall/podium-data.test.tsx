import { create } from "@bufbuild/protobuf";
import { createRouterTransport } from "@connectrpc/connect";
import { TransportProvider } from "@connectrpc/connect-query";
import {
  LeaderboardEntrySchema,
  LeaderboardKind,
  LeaderboardService,
  RankTier,
  RatingCategory,
  UserSummarySchema,
} from "@monarch/api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_LOOK, lookToProto } from "../avatar";
import { resetPodiumBoard, setPodiumBoard } from "./podium-board";
import { pickPodium, usePodiumFigures } from "./podium-data";

const NU = { ...DEFAULT_LOOK, body: "nu" as const };
const entry = (
  rank: number,
  id: string,
  extra: Parameters<typeof create<typeof LeaderboardEntrySchema>>[1] = {},
) =>
  create(LeaderboardEntrySchema, {
    rank,
    rating: 1500 + rank,
    tier: RankTier.ROOK,
    division: 2,
    rankPoints: 45,
    user: create(UserSummarySchema, { id, displayName: `P${rank}` }),
    ...extra,
  });

beforeEach(() => resetPodiumBoard());

it("keeps ranks 1 to 3, ordered, skipping missing and deleted users", () => {
  const entries = [
    entry(3, "c"),
    entry(1, "a"),
    entry(2, ""),
    entry(4, "d"),
    entry(2, "x", { user: create(UserSummarySchema, { id: "x", deleted: true }) }),
    entry(2, "b"),
  ];
  expect(pickPodium(entries, "elo").map((f) => [f.rank, f.userId])).toEqual([
    [1, "a"],
    [2, "b"],
    [3, "c"],
  ]);
});

it("uses the stored look, else the default", () => {
  const [a, b] = pickPodium([entry(1, "a", { appearance: lookToProto(NU) }), entry(2, "b")], "elo");
  expect(a?.look).toEqual(NU);
  expect(b?.look).toEqual(DEFAULT_LOOK);
});

it("formats Elo and season scores", () => {
  expect(pickPodium([entry(1, "a")], "elo")[0]?.score).toBe("1501 Elo");
  expect(pickPodium([entry(1, "a")], "mua")[0]?.score).toBe("Xe II · 45 điểm");
});

it("follows the board store and keeps a stable array while data is unchanged", async () => {
  const getLeaderboard = vi.fn((req: { category: RatingCategory; kind: LeaderboardKind }) => ({
    entries: [entry(1, `${req.category}-${req.kind}`)],
  }));
  const transport = createRouterTransport(({ service }) => {
    service(LeaderboardService, { getLeaderboard } as never);
  });
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <TransportProvider transport={transport}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </TransportProvider>
  );
  const { result, rerender } = renderHook(() => usePodiumFigures(), { wrapper });
  await waitFor(() =>
    expect(result.current[0]?.userId).toBe(`${RatingCategory.BLITZ}-${LeaderboardKind.ELO}`),
  );
  const first = result.current;
  rerender();
  expect(result.current).toBe(first);
  expect(result.current[0]?.score).toBe("1501 Elo");
  act(() => setPodiumBoard({ kind: "mua", control: "rapid" }));
  await waitFor(() =>
    expect(result.current[0]?.userId).toBe(
      `${RatingCategory.RAPID}-${LeaderboardKind.SEASON_RANK}`,
    ),
  );
  expect(result.current[0]?.score).toBe("Xe II · 45 điểm");
});
