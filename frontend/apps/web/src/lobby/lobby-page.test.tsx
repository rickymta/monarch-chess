import { create } from "@bufbuild/protobuf";
import { createRouterTransport } from "@connectrpc/connect";
import {
  AccountService,
  GameService,
  LeaderboardService,
  MeSchema,
  RealtimeService,
  UserSummarySchema,
} from "@monarch/api";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderApp } from "@/test/render";
import { LOBBY_ZONES } from "./zones";

const webgl = vi.hoisted(() => ({ on: false }));
vi.mock("@/board/use-board-mode", async (orig) => ({
  ...(await orig<typeof import("@/board/use-board-mode")>()),
  hasWebGL: () => webgl.on,
}));
// The hall chunk: tests set what the next import does.
const hallLoader = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("./hall-loader", () => ({ loadHall: () => hallLoader.load() }));

async function failingHall() {
  const { useEffect } = await import("react");
  // A hall that fails the way a lost WebGL context does.
  function FailingHall({ onFail }: { onFail(): void }) {
    useEffect(() => onFail(), [onFail]);
    return <div>hall</div>;
  }
  return { default: FailingHall };
}

class FakeWebSocket {
  onmessage = null;
  onclose = null;
  send = vi.fn();
  close = vi.fn();
}

beforeEach(() => {
  vi.stubGlobal("WebSocket", FakeWebSocket);
  window.localStorage.clear();
  webgl.on = false;
  hallLoader.load.mockReset();
  hallLoader.load.mockImplementation(failingHall);
});
afterEach(() => vi.unstubAllGlobals());

const transport = () => {
  const me = create(MeSchema, { user: create(UserSummarySchema, { id: "u1", displayName: "An" }) });
  return createRouterTransport(({ service }) => {
    service(AccountService, { getMe: () => ({ me }) });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(LeaderboardService, { getLeaderboard: () => ({ entries: [] }) } as never);
    service(GameService, { listLiveGames: () => ({ games: [] }) } as never);
  });
};

it("without WebGL: explains, and still opens every zone panel from the menu", async () => {
  renderApp("/", transport());
  expect(await screen.findByText("Trình duyệt không hỗ trợ 3D")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Giao diện đơn giản" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Sảnh 3D" })).not.toBeInTheDocument();
  const nav = screen.getByRole("navigation", { name: "Bảng điều khiển sảnh" });
  for (const zone of LOBBY_ZONES) {
    fireEvent.click(within(nav).getByRole("link", { name: zone.title }));
    expect(
      await screen.findByRole("region", { name: `Bảng khu ${zone.title}` }),
    ).toBeInTheDocument();
  }
  const last = LOBBY_ZONES[LOBBY_ZONES.length - 1]!;
  fireEvent.click(screen.getByRole("button", { name: "Đóng bảng" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("region", { name: `Bảng khu ${last.title}` }),
    ).not.toBeInTheDocument(),
  );
});

it("with a failing hall: shows the error with a retry", async () => {
  webgl.on = true;
  renderApp("/", transport());
  expect(await screen.findByText("Sảnh 3D gặp lỗi")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
});

it("removes the legacy lobby mode choice from storage", async () => {
  window.localStorage.setItem("monarch.lobbyMode", "3d");
  renderApp("/", transport());
  await screen.findByText("Trình duyệt không hỗ trợ 3D");
  expect(window.localStorage.getItem("monarch.lobbyMode")).toBeNull();
});

it("Retry reloads the hall chunk after the first import was rejected", async () => {
  webgl.on = true;
  hallLoader.load
    .mockImplementationOnce(() => Promise.reject(new Error("chunk")))
    .mockImplementation(async () => ({ default: () => <div>hall ok</div> }));
  renderApp("/", transport());
  fireEvent.click(await screen.findByRole("button", { name: "Thử lại" }));
  expect(await screen.findByText("hall ok")).toBeInTheDocument();
  expect(hallLoader.load).toHaveBeenCalledTimes(2);
});
