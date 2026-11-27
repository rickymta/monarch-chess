import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import {
  AccountService,
  Color,
  GameSchema,
  GameService,
  MeSchema,
  RealtimeService,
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

const makeMe = (emailVerified: boolean, activeGameId = "") =>
  create(MeSchema, {
    user: create(UserSummarySchema, { id: "u1", displayName: "An" }),
    emailVerified,
    activeGameId,
  });

function transportWith(
  me: ReturnType<typeof makeMe>,
  game: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
) {
  return createRouterTransport(({ service }) => {
    service(AccountService, { getMe: () => ({ me }) });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(GameService, {
      getGame: () => ({ game: create(GameSchema, { id: "g1" }) }),
      ...game,
    } as never);
    void extra;
  });
}

it("creates a rated 3+2 room as white and opens the game page", async () => {
  const createRoom = vi.fn(() => ({ game: create(GameSchema, { id: "g1", code: "ABC" }) }));
  const { router } = renderApp("/", transportWith(makeMe(true), { createRoom }));
  fireEvent.click(await screen.findByRole("button", { name: "3+2" }));
  fireEvent.click(screen.getByRole("switch", { name: "Tính Elo" }));
  fireEvent.click(screen.getByRole("radio", { name: "Trắng" }));
  fireEvent.click(screen.getByRole("button", { name: "Tạo phòng" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/van/g1"));
  expect(createRoom).toHaveBeenCalledWith(
    expect.objectContaining({
      timeControl: expect.objectContaining({ initialSeconds: 180, incrementSeconds: 2 }),
      rated: true,
      preferredColor: Color.WHITE,
    }),
    expect.anything(),
  );
});

it("locks the rated switch for unverified users and for unlimited games", async () => {
  renderApp("/", transportWith(makeMe(false)));
  const sw = await screen.findByRole("switch", { name: "Tính Elo" });
  expect(sw).toBeDisabled();
  expect(screen.getByText("Xác minh email để chơi ván tính Elo")).toBeInTheDocument();
});

it("turns rating off and locks it when choosing unlimited", async () => {
  renderApp("/", transportWith(makeMe(true)));
  const sw = await screen.findByRole("switch", { name: "Tính Elo" });
  fireEvent.click(sw);
  expect(sw).toHaveAttribute("aria-checked", "true");
  fireEvent.click(screen.getByRole("button", { name: "Không giới hạn" }));
  expect(sw).toHaveAttribute("aria-checked", "false");
  expect(sw).toBeDisabled();
});

it("shows the server message when joining a room is denied", async () => {
  const joinRoom = vi.fn(() => {
    throw new ConnectError("Bạn cần xác minh email để chơi ván tính Elo.", Code.PermissionDenied);
  });
  renderApp("/", transportWith(makeMe(false), { joinRoom }));
  fireEvent.change(await screen.findByLabelText("Mã phòng"), { target: { value: "ABC" } });
  fireEvent.click(screen.getByRole("button", { name: "Vào phòng" }));
  expect(
    await screen.findByText("Bạn cần xác minh email để chơi ván tính Elo."),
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
  renderApp("/", transportWith(makeMe(true, "g5"), { joinRoom }));
  fireEvent.change(await screen.findByLabelText("Mã phòng"), { target: { value: "ABC" } });
  fireEvent.click(screen.getByRole("button", { name: "Vào phòng" }));
  expect(await screen.findByText(/Bạn đang có một ván chưa kết thúc\./)).toBeInTheDocument();
  expect(screen.getAllByRole("link", { name: "Quay lại ván" }).length).toBeGreaterThan(0);
});
