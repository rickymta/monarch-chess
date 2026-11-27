import { create } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import {
  AdminStatsService,
  GetDashboardResponseSchema,
  GetTimeSeriesResponseSchema,
  StatsMetric,
  type GetTimeSeriesRequest,
} from "@monarch/api";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { createTestTransport, renderAdmin } from "@/test/render";

const DAY_MS = 24 * 3600 * 1000;

function setup(onSeries: (req: GetTimeSeriesRequest) => void) {
  return createTestTransport({
    routes: ({ service }) =>
      service(AdminStatsService, {
        getDashboard: () =>
          create(GetDashboardResponseSchema, { onlineUsers: 12, activeGames: 3, queueLength: 5 }),
        getTimeSeries: (req) => {
          onSeries(req);
          return create(GetTimeSeriesResponseSchema, { points: [] });
        },
      }),
  });
}

const spanDays = (r: GetTimeSeriesRequest) =>
  Math.round((timestampDate(r.to!).getTime() - timestampDate(r.from!).getTime()) / DAY_MS) + 1;

it("shows the live counters from GetDashboard", async () => {
  renderAdmin("/admin/", setup(() => {}));
  const online = await screen.findByTestId("stat-online");
  await waitFor(() => expect(within(online).getByText("12")).toBeInTheDocument());
  expect(within(online).getByText("Đang online")).toBeInTheDocument();
  expect(within(screen.getByTestId("stat-games")).getByText("3")).toBeInTheDocument();
  expect(within(screen.getByTestId("stat-queue")).getByText("5")).toBeInTheDocument();
  expect(screen.queryByText(/dữ liệu giả/i)).not.toBeInTheDocument();
});

it("loads the four series for 30 days and refetches for 7", async () => {
  const calls: GetTimeSeriesRequest[] = [];
  renderAdmin("/admin/", setup((r) => calls.push(r)));
  await waitFor(() => expect(calls).toHaveLength(4));
  expect(calls.map((c) => c.metric).sort()).toEqual([
    StatsMetric.SIGNUPS,
    StatsMetric.GAMES,
    StatsMetric.POINTS_ISSUED,
    StatsMetric.POINTS_SPENT,
  ]);
  expect(calls.every((c) => spanDays(c) === 30)).toBe(true);

  calls.length = 0;
  fireEvent.click(screen.getByRole("button", { name: "7 ngày" }));
  await waitFor(() => expect(calls).toHaveLength(4));
  expect(calls.every((c) => spanDays(c) === 7)).toBe(true);
});

it("shows a Vietnamese error when a series fails", async () => {
  const transport = createTestTransport({
    routes: ({ service }) =>
      service(AdminStatsService, {
        getDashboard: () => create(GetDashboardResponseSchema, {}),
        getTimeSeries: () => {
          throw new Error("boom");
        },
      }),
  });
  renderAdmin("/admin/", transport);
  expect((await screen.findAllByText("Không tải được biểu đồ")).length).toBe(3);
});
