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
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderApp } from "@/test/render";
import { requestZone } from "../zone-request";
import { LOBBY_ZONES, type LobbyZone } from "../zones";
import type { HallOptions } from "./world";

const world = vi.hoisted(() => ({
  opts: undefined as HallOptions | undefined,
  handle: undefined as Record<string, ReturnType<typeof vi.fn>> | undefined,
}));
vi.mock("./world", () => ({
  mountHall: vi.fn(async (_host: HTMLElement, opts: HallOptions) => {
    world.opts = opts;
    world.handle = {
      setLook: vi.fn(),
      walkTo: vi.fn(),
      setInset: vi.fn(),
      setPodium: vi.fn(),
      exitZone: vi.fn(),
      focus: vi.fn(),
      dispose: vi.fn(),
    };
    return world.handle;
  }),
}));
vi.mock("@/board/use-board-mode", async (orig) => ({
  ...(await orig<typeof import("@/board/use-board-mode")>()),
  hasWebGL: () => true,
}));

class FakeWebSocket {
  onmessage = null;
  onclose = null;
  send = vi.fn();
  close = vi.fn();
}

beforeEach(() => {
  vi.stubGlobal("WebSocket", FakeWebSocket);
  // An empty catalog manifest settles at once; the hall mounts once it settled.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => ({}) })),
  );
  world.opts = undefined;
  world.handle = undefined;
});
afterEach(() => vi.unstubAllGlobals());

const [A, B, C] = [LOBBY_ZONES[0].id, LOBBY_ZONES[1].id, LOBBY_ZONES[2].id];
// Interior zones show their panel inside their own scene; only the open zone uses the drawer.
const OPEN = LOBBY_ZONES.find((z) => z.scene === "open")!.id;
const D = LOBBY_ZONES.find((z) => z.id !== OPEN && z.id !== A && z.id !== B)!.id;

const transport = () => {
  const me = create(MeSchema, { user: create(UserSummarySchema, { id: "u1", displayName: "An" }) });
  return createRouterTransport(({ service }) => {
    service(AccountService, { getMe: () => ({ me }) });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(LeaderboardService, { getLeaderboard: () => ({ entries: [] }) } as never);
    service(GameService, { listLiveGames: () => ({ games: [] }) } as never);
  });
};

async function mount(path: string) {
  const app = renderApp(path, transport());
  await waitFor(() => expect(world.handle).toBeDefined());
  // `ready` flips after mountHall resolves.
  await act(async () => {});
  const khu = () => (app.router.state.location.search as { khu?: string }).khu;
  return { ...app, khu, walkTo: world.handle!.walkTo! };
}
const enter = (id: string | null) => act(() => world.opts!.onZoneChange(id));
const heading = (id: string) =>
  screen.getByRole("heading", { level: 2, name: LOBBY_ZONES.find((z) => z.id === id)!.title });

it("a deep link walks to the zone once the hall is ready", async () => {
  const { walkTo } = await mount(`/?khu=${A}`);
  expect(walkTo).toHaveBeenCalledTimes(1);
  expect(walkTo).toHaveBeenCalledWith(A);
});

it("walking into a zone selects it", async () => {
  const { khu } = await mount("/");
  await enter(B);
  await waitFor(() => expect(khu()).toBe(B));
});

it("leaving the open zone closes the panel", async () => {
  const { khu } = await mount("/");
  await enter(B);
  await waitFor(() => expect(khu()).toBe(B));
  await enter(null);
  await waitFor(() => expect(khu()).toBeUndefined());
});

it("a requested walk ignores zones crossed on the way and keeps the target open", async () => {
  const { khu, walkTo } = await mount(`/?khu=${OPEN}`);
  await enter(OPEN);
  await act(async () => requestZone(B, { keyboard: false }));
  expect(walkTo).toHaveBeenLastCalledWith(B);
  await enter(null);
  await enter(D);
  await enter(null);
  await enter(B);
  await waitFor(() => expect(khu()).toBe(OPEN)); // the menu link was not clicked: URL untouched
  expect(screen.queryByRole("region", { name: /Bảng khu/ })).toBeInTheDocument();
  // Crossing D did not select it.
  expect(khu()).not.toBe(D);
});

it("onWalkEnd clears the pending walk so a later zone entry selects again", async () => {
  const { khu } = await mount(`/?khu=${A}`);
  await enter(A);
  await act(async () => requestZone(B, { keyboard: false }));
  await act(async () => world.opts!.onWalkEnd!());
  await enter(null);
  await enter(C);
  await waitFor(() => expect(khu()).toBe(C));
});

it("requesting the zone already in the URL walks again", async () => {
  const { walkTo } = await mount(`/?khu=${A}`);
  await enter(null); // nothing: already pending/standing logic only
  walkTo.mockClear();
  await act(async () => requestZone(A, { keyboard: false }));
  expect(walkTo).toHaveBeenCalledWith(A);
});

it("Escape and the close button clear the open zone", async () => {
  const { khu } = await mount(`/?khu=${OPEN}`);
  const region = await screen.findByRole("region", { name: /Bảng khu/ });
  fireEvent.keyDown(within(region).getByRole("button", { name: "Đóng bảng" }), { key: "Escape" });
  await waitFor(() => expect(khu()).toBeUndefined());
  expect(world.handle!.focus).toHaveBeenCalled();
});

it("the close button clears the open zone", async () => {
  const { khu } = await mount(`/?khu=${OPEN}`);
  fireEvent.click(await screen.findByRole("button", { name: "Đóng bảng" }));
  await waitFor(() => expect(khu()).toBeUndefined());
});

it("a keyboard request focuses the panel heading, a mouse request does not", async () => {
  await mount(`/?khu=${OPEN}`);
  const h = heading(OPEN);
  await act(async () => requestZone(OPEN, { keyboard: false }));
  expect(h).not.toHaveFocus();
  await act(async () => requestZone(OPEN, { keyboard: true }));
  expect(h).toHaveFocus();
});

it("shows an interior zone's panel only inside its scene, and leaves through exitZone", async () => {
  const { khu } = await mount("/");
  await enter(A);
  await waitFor(() => expect(khu()).toBe(A));
  // Fading into the room: no drawer, no dialog yet.
  expect(screen.queryByRole("region", { name: /Bảng khu/ })).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() =>
    world.opts!.onInterior!({
      zoneId: A,
      layout: { board: { x: 0, y: 0, w: 400, h: 200 }, npc: { x: 300, y: 300 } },
    }),
  );
  expect(await screen.findByRole("dialog")).toBeInTheDocument();
  expect(screen.getByRole("region", { name: /Bảng khu/ })).toBeInTheDocument();
  fireEvent.click(zoneBack());
  expect(world.handle!.exitZone).toHaveBeenCalled();
  // The hall reports the exit: the URL drops the zone and the room goes away.
  await enter(null);
  act(() => world.opts!.onInterior!(null));
  await waitFor(() => expect(khu()).toBeUndefined());
  expect(screen.queryByRole("dialog")).toBeNull();
});

/** The big "Quay lại" button over the scene (the NPC dialog has a "Quay lại sảnh" of its own). */
const zoneBack = () => {
  const found = screen
    .getAllByRole("button", { name: "Quay lại sảnh" })
    .filter((b) => b.classList.contains("zone-back"));
  expect(found).toHaveLength(1);
  return found[0]!;
};

const LAYOUT = { board: { x: 0, y: 0, w: 400, h: 200 }, npc: { x: 300, y: 300 } };
const inside = (id: string | null) =>
  act(() => world.opts!.onInterior!(id ? { zoneId: id, layout: LAYOUT } : null));
const goTo = (app: Awaited<ReturnType<typeof mount>>, khu?: string) =>
  act(async () => {
    await app.router.navigate({ to: "/", search: khu ? { khu } : {} } as never);
  });
const npcName = (id: string) => {
  const zones: readonly LobbyZone[] = LOBBY_ZONES;
  return zones.find((z) => z.id === id)!.npc!.name;
};

it("a menu switch between interior zones leaves the room, then enters the other", async () => {
  const app = await mount(`/?khu=${A}`);
  await enter(A);
  await inside(A);
  expect(screen.getByRole("dialog", { name: npcName(A) })).toBeInTheDocument();
  await goTo(app, B);
  await act(async () => requestZone(B, { keyboard: false }));
  expect(app.walkTo).toHaveBeenLastCalledWith(B);
  // Still in A's room until the hall reports the swap; no second walk is started for B.
  expect(screen.getByRole("dialog", { name: npcName(A) })).toBeInTheDocument();
  expect(world.handle!.exitZone).not.toHaveBeenCalled();
  await inside(null);
  await enter(null);
  await enter(B);
  await inside(B);
  expect(screen.getByRole("dialog", { name: npcName(B) })).toBeInTheDocument();
  expect(app.khu()).toBe(B);
});

it("clearing the URL while inside leaves the room", async () => {
  const app = await mount(`/?khu=${A}`);
  await enter(A);
  await inside(A);
  expect(world.handle!.exitZone).not.toHaveBeenCalled();
  await goTo(app);
  await waitFor(() => expect(world.handle!.exitZone).toHaveBeenCalled());
});

it("a URL naming another zone while inside walks there (exit, then enter)", async () => {
  const app = await mount(`/?khu=${A}`);
  await enter(A);
  await inside(A);
  app.walkTo.mockClear();
  await goTo(app, B);
  await waitFor(() => expect(app.walkTo).toHaveBeenCalledWith(B));
});

it("shows the open zone's drawer only once the hall is visible again", async () => {
  const app = await mount(`/?khu=${A}`);
  await enter(A);
  await inside(A);
  await goTo(app, OPEN);
  await act(async () => requestZone(OPEN, { keyboard: false }));
  // Exit fade: the room is still up, no drawer over it.
  expect(
    screen.queryByRole("region", {
      name: new RegExp(`Bảng khu ${LOBBY_ZONES.find((z) => z.id === OPEN)!.title}`),
    }),
  ).toBeNull();
  await inside(null);
  await enter(null);
  expect(await screen.findByRole("region", { name: /Bảng khu/ })).toBeInTheDocument();
});

it("hands focus back to the hall after leaving a room", async () => {
  await mount(`/?khu=${A}`);
  await enter(A);
  await inside(A);
  const dialog = screen.getByRole("dialog");
  await waitFor(() => expect(dialog).toHaveFocus());
  world.handle!.focus!.mockClear();
  fireEvent.click(zoneBack());
  await inside(null);
  await waitFor(() => expect(world.handle!.focus).toHaveBeenCalled());
});

it("tapping a podium figure opens that player's profile", async () => {
  const app = await mount("/");
  await act(async () => world.opts!.onPodiumPick!("u2"));
  await waitFor(() => expect(app.router.state.location.pathname).toBe("/nguoi-choi/u2"));
});

it("keeps the loader until the hall has drawn its first frame", async () => {
  await mount("/");
  expect(screen.getByRole("status")).toHaveTextContent("Đang dựng sảnh");
  await act(async () => world.opts!.onEnvReady!());
  expect(screen.queryByText(/Đang dựng sảnh/)).toBeNull();
});

it("every interior zone has a Quay lại button that leaves the room", async () => {
  await mount("/");
  for (const z of LOBBY_ZONES.filter((z) => z.scene === "interior")) {
    world.handle!.exitZone!.mockClear();
    await inside(z.id);
    expect(zoneBack()).toHaveTextContent("Quay lại");
    fireEvent.click(zoneBack());
    expect(world.handle!.exitZone).toHaveBeenCalled();
    await inside(null);
  }
});

it("the open podium zone has a Quay lại button that closes its panel", async () => {
  const { khu } = await mount(`/?khu=${OPEN}`);
  await screen.findByRole("region", { name: /Bảng khu/ });
  fireEvent.click(zoneBack());
  await waitFor(() => expect(khu()).toBeUndefined());
  expect(world.handle!.focus).toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Quay lại sảnh" })).toBeNull();
});

it("the hall shows no Quay lại while no zone is open", async () => {
  await mount("/");
  expect(screen.queryByRole("button", { name: "Quay lại sảnh" })).toBeNull();
});

it("the hall stops above the dock: --dock-inset follows its overlap, and it frames the camera", async () => {
  const rect = (top: number, bottom: number) => ({ top, bottom, height: bottom - top }) as DOMRect;
  const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.classList.contains("lobby-dock")) return rect(820, 886);
    if (this.classList.contains("lobby-hall")) return rect(0, 900);
    return rect(0, 0);
  });
  const { container } = await mount("/");
  const hall = container.querySelector<HTMLElement>(".lobby-hall")!;
  await waitFor(() => expect(hall.style.getPropertyValue("--dock-inset")).toBe("80px"));
  await waitFor(() => expect(world.handle!.setInset).toHaveBeenLastCalledWith(0, 80));
  spy.mockRestore();
});

it("moves the hint box below the back button while a zone is open", async () => {
  const { container } = await mount(`/?khu=${OPEN}`);
  await screen.findByRole("region", { name: /Bảng khu/ });
  expect(container.querySelector(".lobby-hall__hud")).toHaveAttribute("data-below-back");
});
