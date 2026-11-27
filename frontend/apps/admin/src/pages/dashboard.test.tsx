import { Code, ConnectError } from "@connectrpc/connect";
import { create, toJson } from "@bufbuild/protobuf";
import { timestampDate, timestampFromDate } from "@bufbuild/protobuf/wkt";
import {
  AdminStatsSchema,
  AdminStatsService,
  ServerEventSchema,
  TimePointSchema,
  GetDashboardResponseSchema,
  GetTimeSeriesResponseSchema,
  StatsMetric,
  type GetTimeSeriesRequest,
} from "@monarch/api";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { createTestTransport, renderAdmin } from "@/test/render";
import { mergeSeries, toRows, vnDayStart } from "./dashboard";

class FakeSocket {
  static last: FakeSocket | undefined;
  onopen: (() => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.last = this;
  }
  close() {}
}
afterEach(() => vi.unstubAllGlobals());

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
  renderAdmin(
    "/admin/",
    setup(() => {}),
  );
  const online = await screen.findByTestId("stat-online");
  await waitFor(() => expect(within(online).getByText("12")).toBeInTheDocument());
  expect(within(online).getByText("Đang online")).toBeInTheDocument();
  expect(within(screen.getByTestId("stat-games")).getByText("3")).toBeInTheDocument();
  expect(within(screen.getByTestId("stat-queue")).getByText("5")).toBeInTheDocument();
  expect(screen.queryByText(/dữ liệu giả/i)).not.toBeInTheDocument();
});

it("loads the four series for 30 days and refetches for 7", async () => {
  const calls: GetTimeSeriesRequest[] = [];
  renderAdmin(
    "/admin/",
    setup((r) => calls.push(r)),
  );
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
          throw new ConnectError("Máy chủ thống kê đang lỗi", Code.Internal);
        },
      }),
  });
  renderAdmin("/admin/", transport);
  expect((await screen.findAllByText("Không tải được biểu đồ")).length).toBe(3);
  expect(screen.getAllByText("Máy chủ thống kê đang lỗi").length).toBe(3);
});

it("shows an error on the stat cards when GetDashboard fails", async () => {
  const transport = createTestTransport({
    routes: ({ service }) =>
      service(AdminStatsService, {
        getDashboard: () => {
          throw new ConnectError("Máy chủ đang bận", Code.Internal);
        },
      }),
  });
  renderAdmin("/admin/", transport);
  const online = await screen.findByTestId("stat-online");
  expect(await within(online).findByText("Máy chủ đang bận")).toBeInTheDocument();
});

it("marks the cards Live once the socket opens and follows pushed frames", async () => {
  FakeSocket.last = undefined;
  vi.stubGlobal("WebSocket", FakeSocket);
  renderAdmin(
    "/admin/",
    setup(() => {}),
  );
  const online = await screen.findByTestId("stat-online");
  await waitFor(() => expect(within(online).getByText("12")).toBeInTheDocument());
  expect(within(online).queryByText("Live")).not.toBeInTheDocument();

  await waitFor(() => expect(FakeSocket.last).toBeDefined());
  const socket = FakeSocket.last!;
  act(() => socket.onopen?.());
  expect(within(online).getByText("Live")).toBeInTheDocument();

  const frame = create(ServerEventSchema, {
    topic: "admin",
    seq: 1n,
    payload: {
      case: "adminStats",
      value: create(AdminStatsSchema, { onlineUsers: 1234, activeGames: 1, queueLength: 0 }),
    },
  });
  act(() =>
    socket.onmessage?.({ data: JSON.stringify(toJson(ServerEventSchema, frame)) } as MessageEvent),
  );
  expect(within(online).getByText("1.234")).toBeInTheDocument();
});

const point = (iso: string, value: number) =>
  create(TimePointSchema, { day: timestampFromDate(new Date(iso)), value: BigInt(value) });

it("labels a VN-midnight day with the Vietnam date", () => {
  expect(toRows([point("2026-11-26T17:00:00Z", 4)])).toEqual([{ day: "27/11/2026", value: 4 }]);
});

it("merges issued and spent by day, not by index", () => {
  const rows = mergeSeries(
    [point("2026-11-25T17:00:00Z", 10), point("2026-11-26T17:00:00Z", 20)],
    [point("2026-11-26T17:00:00Z", 7)],
  );
  expect(rows).toEqual([
    { day: "26/11/2026", issued: 10, spent: 0 },
    { day: "27/11/2026", issued: 20, spent: 7 },
  ]);
});

it("computes the VN day start", () => {
  expect(new Date(vnDayStart(Date.parse("2026-11-27T10:00:00Z"))).toISOString()).toBe(
    "2026-11-26T17:00:00.000Z",
  );
  expect(new Date(vnDayStart(Date.parse("2026-11-26T16:59:00Z"))).toISOString()).toBe(
    "2026-11-25T17:00:00.000Z",
  );
});
