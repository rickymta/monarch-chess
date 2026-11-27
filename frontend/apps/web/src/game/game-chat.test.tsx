import { create } from "@bufbuild/protobuf";
import { GameSchema, GameStatus, UserSummarySchema } from "@monarch/api";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FakeWebSocket, makeTransport, renderWithApp } from "@/chat/test-utils";
import { GameChat } from "./game-chat";

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
});
afterEach(() => vi.unstubAllGlobals());

const game = (status: GameStatus, whiteId = "u1") =>
  create(GameSchema, {
    id: "g1",
    status,
    white: create(UserSummarySchema, { id: whiteId, displayName: "W" }),
    black: create(UserSummarySchema, { id: "u9", displayName: "B" }),
  });

it("a player reads and sends in the game channel", async () => {
  const t = makeTransport();
  renderWithApp(<GameChat game={game(GameStatus.ACTIVE)} spectator={false} />, t.transport);
  const input = await screen.findByLabelText("Tin nhắn");
  fireEvent.change(input, { target: { value: "gl hf" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() =>
    expect(t.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "game:g1", body: "gl hf" }),
      expect.anything(),
    ),
  );
});

it("a spectator only reads, with a notice", async () => {
  const t = makeTransport();
  renderWithApp(<GameChat game={game(GameStatus.ACTIVE, "u2")} spectator />, t.transport);
  expect(await screen.findByText("Khán giả chỉ xem tin của người chơi")).toBeInTheDocument();
  expect(screen.queryByLabelText("Tin nhắn")).not.toBeInTheDocument();
});

it("shows nothing to a spectator of a finished game or in a waiting room", async () => {
  const t = makeTransport();
  const { container } = renderWithApp(
    <GameChat game={game(GameStatus.FINISHED, "u2")} spectator />,
    t.transport,
  );
  expect(container.querySelector(".chat-panel")).toBeNull();
  const t2 = makeTransport();
  const r2 = renderWithApp(
    <GameChat game={game(GameStatus.WAITING)} spectator={false} />,
    t2.transport,
  );
  expect(r2.container.querySelector(".chat-panel")).toBeNull();
  expect(t.listMessages).not.toHaveBeenCalled();
});
