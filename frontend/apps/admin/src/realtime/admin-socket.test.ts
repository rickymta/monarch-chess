import { create, toJson } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { AdminStatsSchema, RealtimeService, ServerEventSchema } from "@monarch/api";
import { connectAdminSocket } from "./admin-socket";

class FakeSocket {
  static all: FakeSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: (() => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  close() {
    this.closed = true;
  }
}

const transport = createRouterTransport(({ service }) => {
  service(RealtimeService, { issueTicket: () => ({ ticket: "tk 1" }) });
});

beforeEach(() => {
  FakeSocket.all = [];
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeSocket);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("opens with a ticket and reports adminStats frames", async () => {
  const onStats = vi.fn();
  const onState = vi.fn();
  const close = connectAdminSocket(transport, onStats, onState);
  await vi.advanceTimersByTimeAsync(0);
  const socket = FakeSocket.all[0]!;
  expect(socket.url).toMatch(/^ws:\/\/.+\/ws\?ticket=tk%201$/);
  socket.onopen?.();
  expect(onState).toHaveBeenLastCalledWith(true);
  const frame = create(ServerEventSchema, {
    topic: "admin",
    seq: 1n,
    payload: {
      case: "adminStats",
      value: create(AdminStatsSchema, { onlineUsers: 7, activeGames: 3, queueLength: 2 }),
    },
  });
  socket.onmessage?.({ data: JSON.stringify(toJson(ServerEventSchema, frame)) } as MessageEvent);
  expect(onStats).toHaveBeenCalledTimes(1);
  expect(onStats.mock.calls[0]![0]).toMatchObject({
    onlineUsers: 7,
    activeGames: 3,
    queueLength: 2,
  });
  close();
  expect(socket.closed).toBe(true);
});

it("ignores garbage and other payloads", async () => {
  const onStats = vi.fn();
  connectAdminSocket(transport, onStats, () => {});
  await vi.advanceTimersByTimeAsync(0);
  const socket = FakeSocket.all[0]!;
  socket.onmessage?.({ data: "not json" } as MessageEvent);
  socket.onmessage?.({ data: JSON.stringify({ topic: "x", seq: "1", hello: {} }) } as MessageEvent);
  expect(onStats).not.toHaveBeenCalled();
});

it("reconnects after one second when the socket drops", async () => {
  const onState = vi.fn();
  connectAdminSocket(transport, () => {}, onState);
  await vi.advanceTimersByTimeAsync(0);
  expect(FakeSocket.all).toHaveLength(1);
  FakeSocket.all[0]!.onclose?.();
  expect(onState).toHaveBeenLastCalledWith(false);
  await vi.advanceTimersByTimeAsync(999);
  expect(FakeSocket.all).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(FakeSocket.all).toHaveLength(2);
});

it("does not reconnect after being closed", async () => {
  const close = connectAdminSocket(
    transport,
    () => {},
    () => {},
  );
  await vi.advanceTimersByTimeAsync(0);
  const socket = FakeSocket.all[0]!;
  close();
  socket.onclose?.();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(FakeSocket.all).toHaveLength(1);
});

it("stops retrying when the ticket is refused as Unauthenticated", async () => {
  let calls = 0;
  const denied = createRouterTransport(({ service }) => {
    service(RealtimeService, {
      issueTicket: () => {
        calls++;
        throw new ConnectError("Bạn cần đăng nhập", Code.Unauthenticated);
      },
    });
  });
  connectAdminSocket(
    denied,
    () => {},
    () => {},
  );
  await vi.advanceTimersByTimeAsync(30_000);
  expect(calls).toBe(1);
  expect(FakeSocket.all).toHaveLength(0);
});
