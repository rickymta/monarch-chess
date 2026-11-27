import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import {
  AccountService,
  Color,
  GameSchema,
  GameService,
  MatchmakingService,
  MeSchema,
  RealtimeService,
  UserSummarySchema,
} from "@monarch/api";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetLookCache } from "@/lobby/avatar";
import { LOBBY_ZONES } from "@/lobby/zones";
import { renderApp } from "@/test/render";

class FakeWebSocket {
  onmessage = null;
  onclose = null;
  send = vi.fn();
  close = vi.fn();
}

beforeEach(() => vi.stubGlobal("WebSocket", FakeWebSocket));
afterEach(() => vi.unstubAllGlobals());

/** The create-room card; the lobby has other cards with the same preset buttons and switch. */
const createCard = async () => within(await screen.findByRole("region", { name: "Tạo phòng" }));

const makeMe = (emailVerified: boolean, activeGameId = "") =>
  create(MeSchema, {
    user: create(UserSummarySchema, { id: "u1", displayName: "An" }),
    emailVerified,
    activeGameId,
  });

const setAppearance = vi.fn();

function transportWith(
  me: ReturnType<typeof makeMe>,
  game: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
) {
  return createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => ({ me }),
      setAppearance: (req: { appearance?: unknown }) => {
        setAppearance(req);
        return { me: { ...me, appearance: req.appearance } };
      },
    } as never);
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(GameService, {
      getGame: () => ({ game: create(GameSchema, { id: "g1" }) }),
      ...game,
    } as never);
    void extra;
  });
}

it("creates a rated 3+2 room as white and opens the game page", async () => {
  const createRoom = vi.fn<(req: unknown) => unknown>(() => ({
    game: create(GameSchema, { id: "g1", code: "ABC" }),
  }));
  const { router } = renderApp("/?khu=phong-game", transportWith(makeMe(true), { createRoom }));
  fireEvent.click((await createCard()).getByRole("button", { name: "3+2" }));
  fireEvent.click(
    within(screen.getByRole("region", { name: "Tạo phòng" })).getByRole("switch", {
      name: "Tính Elo",
    }),
  );
  expect(screen.queryByRole("radio", { name: "Trắng" })).not.toBeInTheDocument();
  expect(screen.getByText(/Bạn cầm quân trắng/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Tạo phòng" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/van/g1"));
  expect(createRoom).toHaveBeenCalledWith(
    expect.objectContaining({
      timeControl: expect.objectContaining({ initialSeconds: 180, incrementSeconds: 2 }),
      rated: true,
    }),
    expect.anything(),
  );
  expect(createRoom.mock.calls[0]?.[0]).toHaveProperty("preferredColor", Color.UNSPECIFIED);
});

it("lets an unverified user create a rated room", async () => {
  const createRoom = vi.fn(() => ({ game: create(GameSchema, { id: "g1", code: "ABC" }) }));
  renderApp("/?khu=phong-game", transportWith(makeMe(false), { createRoom }));
  const card = await createCard();
  const sw = card.getByRole("switch", { name: "Tính Elo" });
  expect(sw).toBeEnabled();
  fireEvent.click(card.getByRole("button", { name: "3+2" }));
  fireEvent.click(sw);
  expect(sw).toHaveAttribute("aria-checked", "true");
  fireEvent.click(card.getByRole("button", { name: "Tạo phòng" }));
  await waitFor(() =>
    expect(createRoom).toHaveBeenCalledWith(
      expect.objectContaining({ rated: true }),
      expect.anything(),
    ),
  );
});

it("turns rating off and locks it when choosing unlimited", async () => {
  renderApp("/?khu=phong-game", transportWith(makeMe(true)));
  const sw = (await createCard()).getByRole("switch", { name: "Tính Elo" });
  fireEvent.click(sw);
  expect(sw).toHaveAttribute("aria-checked", "true");
  fireEvent.click(
    within(screen.getByRole("region", { name: "Tạo phòng" })).getByRole("button", {
      name: "Không giới hạn",
    }),
  );
  expect(sw).toHaveAttribute("aria-checked", "false");
  expect(sw).toBeDisabled();
});

it("shows the server message when joining a room is refused", async () => {
  const joinRoom = vi.fn(() => {
    throw new ConnectError("Không tìm thấy phòng hoặc phòng đã bắt đầu.", Code.NotFound);
  });
  renderApp("/?khu=phong-game", transportWith(makeMe(false), { joinRoom }));
  fireEvent.change(await screen.findByLabelText("Mã phòng"), { target: { value: "ABC" } });
  fireEvent.click(screen.getByRole("button", { name: "Vào phòng" }));
  expect(
    await screen.findByText("Không tìm thấy phòng hoặc phòng đã bắt đầu."),
  ).toBeInTheDocument();
});

it("shows an active-game banner with a way back", async () => {
  renderApp("/", transportWith(makeMe(true, "g9")));
  expect(await screen.findByText("Bạn đang có ván dở")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Quay lại" })).toHaveAttribute("href", "/van/g9");
});

it("join link: joins once and replaces with the game page", async () => {
  const joinRoom = vi.fn(() => ({ game: create(GameSchema, { id: "g2" }) }));
  const { router } = renderApp("/phong/XYZ", transportWith(makeMe(true), { joinRoom }), {
    strict: true,
  });
  await waitFor(() => expect(router.state.location.pathname).toBe("/van/g2"));
  expect(joinRoom).toHaveBeenCalledTimes(1);
});

it("join link on my own room goes to my active game", async () => {
  const joinRoom = vi.fn(() => {
    throw new ConnectError("Bạn không thể vào phòng của chính mình.", Code.FailedPrecondition);
  });
  const { router } = renderApp("/phong/XYZ", transportWith(makeMe(true, "g7"), { joinRoom }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/van/g7"));
});

it("join link failure shows the message and a link home", async () => {
  const joinRoom = vi.fn(() => {
    throw new ConnectError("Không tìm thấy phòng hoặc phòng đã bắt đầu.", Code.NotFound);
  });
  renderApp("/phong/XYZ", transportWith(makeMe(true), { joinRoom }));
  expect(
    await screen.findByText("Không tìm thấy phòng hoặc phòng đã bắt đầu."),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Về sảnh" })).toHaveAttribute("href", "/");
});

it("join link with an unfinished game shows the message and a way back", async () => {
  const joinRoom = vi.fn(() => {
    throw new ConnectError("Bạn đang có một ván chưa kết thúc.", Code.FailedPrecondition);
  });
  const { router } = renderApp("/phong/XYZ", transportWith(makeMe(true, "g5"), { joinRoom }));
  expect(await screen.findByText("Bạn đang có một ván chưa kết thúc.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Quay lại ván" })).toHaveAttribute("href", "/van/g5");
  expect(router.state.location.pathname).toBe("/phong/XYZ");
});

it("lobby join card with an unfinished game links back to it", async () => {
  const joinRoom = vi.fn(() => {
    throw new ConnectError("Bạn đang có một ván chưa kết thúc.", Code.FailedPrecondition);
  });
  renderApp("/?khu=phong-game", transportWith(makeMe(true, "g5"), { joinRoom }));
  fireEvent.change(await screen.findByLabelText("Mã phòng"), { target: { value: "ABC" } });
  fireEvent.click(screen.getByRole("button", { name: "Vào phòng" }));
  expect(await screen.findByText(/Bạn đang có một ván chưa kết thúc\./)).toBeInTheDocument();
  expect(screen.getAllByRole("link", { name: "Quay lại ván" }).length).toBeGreaterThan(0);
});

it("a new invite code on the same join page joins that room too", async () => {
  const joinRoom = vi.fn(() => {
    throw new ConnectError("Không tìm thấy phòng hoặc phòng đã bắt đầu.", Code.NotFound);
  });
  const { router } = renderApp("/phong/AAA", transportWith(makeMe(true), { joinRoom }));
  await waitFor(() => expect(joinRoom).toHaveBeenCalledTimes(1));
  await act(() => router.navigate({ to: "/phong/$code", params: { code: "BBB" } }));
  await waitFor(() => expect(joinRoom).toHaveBeenCalledTimes(2));
  expect(joinRoom).toHaveBeenLastCalledWith(
    expect.objectContaining({ code: "BBB" }),
    expect.anything(),
  );
});

it("refreshes me after joining a room from the lobby", async () => {
  const getMe = vi.fn(() => ({ me: makeMe(true) }));
  // No game in the reply keeps us on the lobby, so only the join itself can refetch me.
  const joinRoom = vi.fn(() => ({}));
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, { getMe });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(GameService, { joinRoom } as never);
  });
  renderApp("/?khu=phong-game", transport);
  fireEvent.change(await screen.findByLabelText("Mã phòng"), { target: { value: "ABC" } });
  await new Promise((r) => setTimeout(r, 20));
  const before = getMe.mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "Vào phòng" }));
  await waitFor(() => expect(joinRoom).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(getMe.mock.calls.length).toBeGreaterThan(before));
});

it("shows the Vietnamese fallback when creating a room is refused without a message", async () => {
  const createRoom = vi.fn(() => {
    throw new ConnectError("", Code.PermissionDenied);
  });
  renderApp("/?khu=phong-game", transportWith(makeMe(true), { createRoom }));
  fireEvent.click((await createCard()).getByRole("switch", { name: "Tính Elo" }));
  fireEvent.click(screen.getByRole("button", { name: "Tạo phòng" }));
  expect(await screen.findByText("Bạn không có quyền làm việc này")).toBeInTheDocument();
});

it("reaches every zone from the menu and opens its panel", async () => {
  renderApp("/", transportWith(makeMe(true)));
  expect(await screen.findByRole("heading", { level: 1, name: "Sảnh chờ" })).toBeInTheDocument();
  const nav = await screen.findByRole("navigation", { name: "Bảng điều khiển sảnh" });
  for (const z of LOBBY_ZONES) {
    fireEvent.click(within(nav).getByRole("link", { name: z.title }));
    const region = await screen.findByRole("region", { name: `Bảng khu ${z.title}` });
    expect(within(region).getByRole("heading", { level: 2, name: z.title })).toBeInTheDocument();
  }
});

it("shows 2v2 as coming soon and queues Rank as rated", async () => {
  const joinQueue = vi.fn(() => ({}));
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, { getMe: () => ({ me: makeMe(true) }) });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(MatchmakingService, { joinQueue });
  });
  renderApp("/?khu=ghep-tran", transport);
  const card = within(await screen.findByRole("region", { name: "Ghép trận" }));
  fireEvent.click(card.getByRole("tab", { name: "Đôi" }));
  expect(card.getByText(/Sắp ra mắt/)).toBeInTheDocument();
  expect(card.queryByRole("button", { name: /Tìm trận/ })).not.toBeInTheDocument();
  fireEvent.click(card.getByRole("tab", { name: "Rank" }));
  expect(card.queryByRole("switch", { name: "Tính Elo" })).not.toBeInTheDocument();
  fireEvent.click(card.getByRole("button", { name: "Tìm trận Rank" }));
  await waitFor(() =>
    expect(joinQueue).toHaveBeenCalledWith(
      expect.objectContaining({ rated: true }),
      expect.anything(),
    ),
  );
});

it("saves a wardrobe change for the signed-in user", async () => {
  window.localStorage.clear();
  resetLookCache();
  renderApp("/?khu=phong-thay-do", transportWith(makeMe(true)));
  const group = within(await screen.findByRole("radiogroup", { name: "Nhân vật" }));
  fireEvent.click(group.getByRole("radio", { name: "Nữ" }));
  expect(group.getByRole("radio", { name: "Nữ" })).toHaveAttribute("aria-checked", "true");
  expect(await screen.findByText("Đã lưu: Nữ")).toBeInTheDocument();
  expect(window.localStorage.getItem("monarch.lobbyAvatar.u1")).toContain('"nu"');
  await waitFor(() =>
    expect(setAppearance).toHaveBeenCalledWith(
      expect.objectContaining({ appearance: expect.objectContaining({ body: "nu" }) }),
    ),
  );
});
