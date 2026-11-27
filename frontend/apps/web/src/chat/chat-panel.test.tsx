import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatPanel } from "./chat-panel";
import {
  FakeWebSocket,
  deleted,
  makeTransport,
  msg,
  openSocket,
  posted,
  renderWithApp,
} from "./test-utils";

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
});
afterEach(() => vi.unstubAllGlobals());

const names = () => screen.getAllByRole("listitem").map((li) => li.textContent);

it("renders history oldest first with sender, time and plain-text body", async () => {
  const t = makeTransport({
    history: [msg("1", "chào <b>cả nhà</b>"), msg("2", "hai", { name: "Chi" })],
  });
  renderWithApp(<ChatPanel channel="global" title="Chat sảnh" />, t.transport);
  expect(await screen.findByText("chào <b>cả nhà</b>")).toBeInTheDocument();
  const items = screen.getAllByRole("listitem");
  expect(items[0]).toHaveTextContent("Bình");
  expect(items[0]).toHaveTextContent("09:05");
  expect(items[1]).toHaveTextContent("Chi");
  expect(items[0]!.querySelector("b")).toBeNull();
  expect(t.listMessages).toHaveBeenCalledWith(
    expect.objectContaining({ channel: "global", limit: 50 }),
    expect.anything(),
  );
});

it("shows an empty state", async () => {
  const t = makeTransport();
  renderWithApp(<ChatPanel channel="global" title="Chat sảnh" emptyText="Trống" />, t.transport);
  expect(await screen.findByText("Trống")).toBeInTheDocument();
});

it("guest sees a login link instead of the composer", async () => {
  const t = makeTransport({ guest: true, history: [msg("1", "chào")] });
  const rootRoute = createRootRoute({
    component: () => <ChatPanel channel="global" title="Chat sảnh" />,
  });
  const login = createRoute({ getParentRoute: () => rootRoute, path: "/dang-nhap" });
  const router = createRouter({
    routeTree: rootRoute.addChildren([login]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  renderWithApp(<RouterProvider router={router} />, t.transport);
  const link = await screen.findByRole("link", { name: "Đăng nhập để chat" });
  expect(link).toHaveAttribute("href", "/dang-nhap");
  expect(await screen.findByText("chào")).toBeInTheDocument();
  expect(screen.queryByLabelText("Tin nhắn")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Báo cáo/ })).not.toBeInTheDocument();
});

it("subscribes with the connection id and unsubscribes on unmount", async () => {
  const t = makeTransport();
  const { unmount } = renderWithApp(<ChatPanel channel="game:g1" title="Chat ván" />, t.transport);
  await openSocket("c9");
  await waitFor(() =>
    expect(t.subscribeChannel).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: "c9", channel: "game:g1" }),
      expect.anything(),
    ),
  );
  unmount();
  await waitFor(() =>
    expect(t.unsubscribeChannel).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: "c9", channel: "game:g1" }),
      expect.anything(),
    ),
  );
});

it("appends live messages of its channel, dedupes, and removes deleted ones", async () => {
  const t = makeTransport({ history: [msg("1", "một")] });
  renderWithApp(<ChatPanel channel="global" title="Chat sảnh" />, t.transport);
  await screen.findByText("một");
  const ws = await openSocket();
  ws.emit(posted(msg("2", "hai")));
  ws.emit(posted(msg("2", "hai")));
  ws.emit(posted(msg("1", "một")));
  ws.emit(posted(msg("3", "khác kênh", { channel: "game:x" })));
  expect(await screen.findByText("hai")).toBeInTheDocument();
  expect(names()).toHaveLength(2);
  expect(screen.queryByText("khác kênh")).not.toBeInTheDocument();
  ws.emit(deleted("global", "1"));
  await waitFor(() => expect(screen.queryByText("một")).not.toBeInTheDocument());
  expect(names()).toHaveLength(1);
});

it("Enter sends, clears the box and shows the message once even if it is echoed", async () => {
  const t = makeTransport();
  renderWithApp(<ChatPanel channel="global" title="Chat sảnh" />, t.transport);
  const input = await screen.findByLabelText("Tin nhắn");
  const ws = await openSocket();
  fireEvent.change(input, { target: { value: "  xin chào  " } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() =>
    expect(t.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "global", body: "xin chào" }),
      expect.anything(),
    ),
  );
  expect(await screen.findByText("xin chào")).toBeInTheDocument();
  await waitFor(() => expect(input).toHaveValue(""));
  ws.emit(posted(msg("sent-1", "xin chào", { sender: "u1" })));
  expect(screen.getAllByText("xin chào")).toHaveLength(1);
});

it("blocks whitespace-only text", async () => {
  const t = makeTransport();
  renderWithApp(<ChatPanel channel="global" title="Chat sảnh" />, t.transport);
  const input = await screen.findByLabelText("Tin nhắn");
  fireEvent.change(input, { target: { value: "   " } });
  expect(screen.getByRole("button", { name: "Gửi" })).toBeDisabled();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(t.sendMessage).not.toHaveBeenCalled();
});

it("limits to 200 code points (an emoji counts once) with a counter", async () => {
  const t = makeTransport();
  renderWithApp(<ChatPanel channel="global" title="Chat sảnh" />, t.transport);
  const input = await screen.findByLabelText("Tin nhắn");
  fireEvent.change(input, { target: { value: "abc" } });
  expect(screen.getByText("3/200")).toBeInTheDocument();
  fireEvent.change(input, { target: { value: "😀".repeat(250) } });
  expect(Array.from((input as HTMLInputElement).value)).toHaveLength(200);
  expect(screen.getByText("200/200")).toBeInTheDocument();
});

it("ignores Enter that confirms an IME composition (Safari keyCode 229)", async () => {
  const t = makeTransport();
  renderWithApp(<ChatPanel channel="global" title="Chat sảnh" />, t.transport);
  const input = await screen.findByLabelText("Tin nhắn");
  fireEvent.change(input, { target: { value: "xin" } });
  fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
  expect(t.sendMessage).not.toHaveBeenCalled();
});

it("keeps the input enabled (and focused) while a message is being sent", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const t = makeTransport({
    send: (req) => gate.then(() => ({ message: msg("s1", req.body, { sender: "u1" }) })) as never,
  });
  renderWithApp(<ChatPanel channel="global" title="Chat sảnh" />, t.transport);
  const input = await screen.findByLabelText("Tin nhắn");
  input.focus();
  fireEvent.change(input, { target: { value: "một" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(t.sendMessage).toHaveBeenCalled());
  expect(input).not.toBeDisabled();
  expect(input).toHaveFocus();
  fireEvent.change(input, { target: { value: "hai" } }); // typed while in flight
  release();
  await screen.findByText("một");
  expect(input).toHaveValue("hai");
});

it("shows an error state when the history cannot be loaded", async () => {
  const { ConnectError, Code } = await import("@connectrpc/connect");
  const t = makeTransport();
  t.listMessages.mockImplementation(() => {
    throw new ConnectError("boom", Code.Internal);
  });
  renderWithApp(<ChatPanel channel="global" title="Chat sảnh" />, t.transport);
  expect(await screen.findByText(/Không tải được tin nhắn/)).toBeInTheDocument();
  expect(screen.queryByText("Chưa có tin nhắn nào.")).not.toBeInTheDocument();
});

it("keeps older live messages in order after the history is refetched", async () => {
  const t = makeTransport({ history: [msg("1", "một", { at: new Date(2026, 10, 27, 9, 0) })] });
  renderWithApp(<ChatPanel channel="global" title="Chat sảnh" />, t.transport);
  await screen.findByText("một");
  // The next history response (after the subscribe) has a message that sits between them.
  t.listMessages.mockImplementation(() => ({
    messages: [
      msg("1", "một", { at: new Date(2026, 10, 27, 9, 0) }),
      msg("1b", "một rưỡi", { at: new Date(2026, 10, 27, 9, 0, 30) }),
    ],
  }));
  const ws = await openSocket();
  ws.emit(posted(msg("2", "hai", { at: new Date(2026, 10, 27, 9, 1) })));
  await screen.findByText("hai");
  await waitFor(() => expect(t.subscribeChannel).toHaveBeenCalled());
  await screen.findByText("một rưỡi");
  await waitFor(() =>
    expect(
      screen.getAllByRole("listitem").map((li) => li.textContent?.match(/một rưỡi|hai|một$/)?.[0]),
    ).toEqual(["một", "một rưỡi", "hai"]),
  );
});

it("lands at the bottom when a collapsed panel is expanded, and badges unseen messages", async () => {
  const t = makeTransport({ history: [msg("1", "một")] });
  renderWithApp(<ChatPanel channel="global" title="Chat sảnh" />, t.transport);
  await screen.findByText("một");
  fireEvent.click(screen.getByRole("button", { name: "Thu gọn Chat sảnh" }));
  const ws = await openSocket();
  ws.emit(posted(msg("2", "hai")));
  const open = await screen.findByRole("button", { name: "Mở Chat sảnh, 1 tin mới" });
  fireEvent.click(open);
  const list = screen.getByRole("list", { name: "Chat sảnh" });
  expect(await screen.findByText("hai")).toBeInTheDocument();
  expect(list.scrollTop).toBe(list.scrollHeight);
  expect(screen.queryByRole("button", { name: /tin mới/ })).not.toBeInTheDocument();
});

it("keeps the text when sending fails", async () => {
  const { ConnectError, Code } = await import("@connectrpc/connect");
  const t = makeTransport({
    send: () => {
      throw new ConnectError("Bạn đang bị tắt chat", Code.PermissionDenied);
    },
  });
  renderWithApp(<ChatPanel channel="global" title="Chat sảnh" />, t.transport);
  const input = await screen.findByLabelText("Tin nhắn");
  fireEvent.change(input, { target: { value: "hi" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(t.sendMessage).toHaveBeenCalled());
  await waitFor(() => expect(input).not.toBeDisabled());
  expect(input).toHaveValue("hi");
});

it("shows a notice instead of the composer", async () => {
  const t = makeTransport();
  renderWithApp(<ChatPanel channel="global" title="Chat" notice="Chỉ xem" />, t.transport);
  expect(await screen.findByText("Chỉ xem")).toBeInTheDocument();
  expect(screen.queryByLabelText("Tin nhắn")).not.toBeInTheDocument();
});

it("collapses and expands", async () => {
  const t = makeTransport({ history: [msg("1", "một")] });
  renderWithApp(<ChatPanel channel="global" title="Chat sảnh" />, t.transport);
  await screen.findByText("một");
  const toggle = screen.getByRole("button", { name: "Thu gọn Chat sảnh" });
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(toggle);
  expect(screen.queryByText("một")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Mở Chat sảnh" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
});

it("toggles when the header title is tapped (one toggle per tap)", async () => {
  const t = makeTransport({ history: [msg("1", "một")] });
  renderWithApp(<ChatPanel channel="global" title="Chat sảnh" />, t.transport);
  await screen.findByText("một");
  fireEvent.click(screen.getByRole("heading", { name: "Chat sảnh" }));
  expect(screen.queryByText("một")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Mở Chat sảnh" }));
  expect(await screen.findByText("một")).toBeInTheDocument();
});

it("shows an N-new-messages pill when scrolled up, and scrolls down on click", async () => {
  const t = makeTransport({ history: [msg("1", "một")] });
  renderWithApp(<ChatPanel channel="global" title="Chat sảnh" />, t.transport);
  await screen.findByText("một");
  const list = screen.getByRole("list", { name: "Chat sảnh" });
  Object.defineProperty(list, "scrollHeight", { configurable: true, value: 1000 });
  Object.defineProperty(list, "clientHeight", { configurable: true, value: 200 });
  list.scrollTop = 100; // far from the bottom
  fireEvent.scroll(list);
  const ws = await openSocket();
  ws.emit(posted(msg("2", "hai")));
  ws.emit(posted(msg("3", "ba")));
  const pill = await screen.findByRole("button", { name: "2 tin mới" });
  fireEvent.click(pill);
  expect(list.scrollTop).toBe(1000);
  expect(screen.queryByRole("button", { name: /tin mới/ })).not.toBeInTheDocument();
});

it("follows new messages while at the bottom (no pill)", async () => {
  const t = makeTransport({ history: [msg("1", "một")] });
  renderWithApp(<ChatPanel channel="global" title="Chat sảnh" />, t.transport);
  await screen.findByText("một");
  const list = screen.getByRole("list", { name: "Chat sảnh" });
  Object.defineProperty(list, "scrollHeight", { configurable: true, value: 500 });
  Object.defineProperty(list, "clientHeight", { configurable: true, value: 200 });
  list.scrollTop = 300;
  fireEvent.scroll(list);
  const ws = await openSocket();
  ws.emit(posted(msg("2", "hai")));
  await screen.findByText("hai");
  expect(screen.queryByRole("button", { name: /tin mới/ })).not.toBeInTheDocument();
  expect(list.scrollTop).toBe(500);
});

it("reports other users' messages with the message id, not your own or deleted accounts'", async () => {
  const gone = msg("3", "ma", { sender: "u3", name: "Tài khoản đã xoá" });
  gone.sender!.deleted = true;
  const t = makeTransport({
    history: [msg("1", "xấu"), msg("2", "của tôi", { sender: "u1", name: "Tôi" }), gone],
  });
  renderWithApp(<ChatPanel channel="game:g1" title="Chat ván" gameId="g1" />, t.transport);
  await screen.findByText("xấu");
  expect(screen.getAllByRole("button", { name: /^Báo cáo tin của/ })).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Báo cáo tin của Bình" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("xấu")).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Gửi báo cáo" }));
  await waitFor(() =>
    expect(t.reportPlayer).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u2", gameId: "g1", chatMessageId: "1" }),
      expect.anything(),
    ),
  );
});
