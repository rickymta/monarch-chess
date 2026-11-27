import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FakeWebSocket, makeTransport, msg, openSocket, posted } from "@/chat/test-utils";
import { renderApp } from "@/test/render";
import { BUBBLE_TTL_MS, lobbyBubbles, resetLobbyBubbles } from "../overlays/bubbles";

vi.mock("@/board/use-board-mode", async (orig) => ({
  ...(await orig<typeof import("@/board/use-board-mode")>()),
  hasWebGL: () => false,
}));
vi.mock("../hall-loader", () => ({ loadHall: () => new Promise(() => {}) }));

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
  window.localStorage.clear();
  resetLobbyBubbles();
});
afterEach(() => vi.unstubAllGlobals());

function stubTransport(h: Parameters<typeof makeTransport>[0] = {}) {
  const t = makeTransport(h);
  return t;
}

it("mounts the global chat in the lobby, with history", async () => {
  const t = stubTransport({ history: [msg("1", "chào sảnh")] });
  renderApp("/", t.transport);
  expect(await screen.findByText("chào sảnh")).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Chat sảnh" })).toBeInTheDocument();
  expect(t.listMessages).toHaveBeenCalledWith(
    expect.objectContaining({ channel: "global" }),
    expect.anything(),
  );
});

it("feeds a bubble for live messages but not for history", async () => {
  const t = stubTransport({ history: [msg("1", "cũ", { sender: "u7" })] });
  const push = vi.spyOn(lobbyBubbles, "push");
  renderApp("/", t.transport);
  await screen.findByText("cũ");
  const ws = await openSocket();
  ws.emit(posted(msg("2", "mới", { sender: "u8" })));
  await screen.findByText("mới");
  expect(push).toHaveBeenCalledTimes(1);
  expect(push).toHaveBeenCalledWith("u8", "mới", expect.any(Number), expect.anything());
  expect(BUBBLE_TTL_MS).toBe(6000);
});

it("remembers the collapsed state", async () => {
  const t = stubTransport();
  renderApp("/", t.transport);
  fireEvent.click(await screen.findByRole("button", { name: "Thu gọn Chat sảnh" }));
  await waitFor(() => expect(window.localStorage.getItem("monarch.lobbyChat.collapsed")).toBe("1"));
  expect(screen.getByRole("button", { name: "Mở Chat sảnh" })).toBeInTheDocument();
});
