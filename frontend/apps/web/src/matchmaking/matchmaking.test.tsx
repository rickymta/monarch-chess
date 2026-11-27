import { create, toJson } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { createRouterTransport } from "@connectrpc/connect";
import {
  AccountService,
  GameSchema,
  GameService,
  GameStartedSchema,
  HelloSchema,
  GetSystemStatusResponseSchema,
  MatchFoundSchema,
  MatchmakingService,
  MeSchema,
  QueueStateSchema,
  QueueStatusSchema,
  RealtimeService,
  ServerEventSchema,
  SystemService,
  TimeControlSchema,
  UserSummarySchema,
} from "@monarch/api";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { serverNow } from "@/realtime/clock-offset";
import { renderApp } from "@/test/render";

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  send = vi.fn();
  close = vi.fn();
  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }
  emit(payload: Parameters<typeof create<typeof ServerEventSchema>>[1]) {
    const ev = create(ServerEventSchema, { seq: 1n, ...payload });
    act(() => this.onmessage?.({ data: JSON.stringify(toJson(ServerEventSchema, ev)) }));
  }
}

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
});
afterEach(() => vi.unstubAllGlobals());

type Opts = {
  verified?: boolean;
  queueJoinedAgoMs?: number;
  maintenance?: boolean;
  active?: string;
};

function setup(opts: Opts = {}) {
  let serverQueued = opts.queueJoinedAgoMs !== undefined;
  let serverActive = opts.active ?? "";
  let serverUser = "u1";
  // The next GetMe answers from the state at call time but only once the gate opens.
  let gate: Promise<void> | undefined;
  const joinQueue = vi.fn(() => {
    serverQueued = true;
    return {};
  });
  const leaveQueue = vi.fn(() => {
    serverQueued = false;
    return {};
  });
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: async () => {
        const res = {
          me: create(MeSchema, {
            user: create(UserSummarySchema, { id: serverUser, displayName: "An" }),
            emailVerified: opts.verified ?? true,
            activeGameId: serverActive,
            queue: !serverQueued
              ? undefined
              : create(QueueStateSchema, {
                  timeControl: create(TimeControlSchema, { initialSeconds: 300 }),
                  rated: true,
                  joinedAt: timestampFromMs(serverNow() - (opts.queueJoinedAgoMs ?? 0)),
                }),
          }),
        };
        const pending = gate;
        gate = undefined;
        await pending;
        return res;
      },
    });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(GameService, { getGame: () => ({ game: create(GameSchema, { id: "g1" }) }) });
    service(MatchmakingService, { joinQueue, leaveQueue });
    service(SystemService, {
      getSystemStatus: () =>
        create(GetSystemStatusResponseSchema, { maintenance: opts.maintenance ?? false }),
    });
  });
  return {
    ...renderApp("/?khu=ghep-tran", transport),
    joinQueue,
    leaveQueue,
    // The server drops the queue entry when a match is made.
    holdNextGetMe: () => {
      let open!: () => void;
      gate = new Promise<void>((r) => (open = r));
      return open;
    },
    // Another tab signed in as someone else; this tab learns of it on its next GetMe.
    switchUser: (id: string, activeGameId: string) => {
      serverUser = id;
      serverQueued = false;
      serverActive = activeGameId;
    },
    matchMade: (activeGameId = "") => {
      serverQueued = false;
      serverActive = activeGameId;
    },
  };
}

async function socket() {
  await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
  return FakeWebSocket.instances[0]!;
}

const queueStatus = (v: Record<string, unknown>) => ({
  topic: "user:u1",
  payload: { case: "queueStatus" as const, value: create(QueueStatusSchema, v) },
});

it("joins the queue and shows waiting state", async () => {
  const { joinQueue } = setup();
  const card = within(await screen.findByRole("region", { name: "Ghép trận" }));
  fireEvent.click(card.getByRole("button", { name: "3+0" }));
  fireEvent.click(card.getByRole("button", { name: "Tìm trận" }));
  await waitFor(() => expect(joinQueue).toHaveBeenCalled());
  expect(joinQueue).toHaveBeenCalledWith(
    expect.objectContaining({
      timeControl: expect.objectContaining({ initialSeconds: 180 }),
      rated: true,
    }),
    expect.anything(),
  );
  (await socket()).emit(
    queueStatus({
      inQueue: true,
      waitedSeconds: 0,
      playersInPool: 4,
      timeControl: create(TimeControlSchema, { initialSeconds: 180 }),
      rated: true,
    }),
  );
  expect(await screen.findAllByText(/Đang tìm/)).not.toHaveLength(0);
  expect(screen.getByText(/4 người/)).toBeInTheDocument();
});

it("queue state survives reconnect", async () => {
  setup({ queueJoinedAgoMs: 65_000 });
  expect(await screen.findByRole("button", { name: "Huỷ tìm" })).toBeInTheDocument();
  expect(screen.getAllByText(/1:0[5-9]/).length).toBeGreaterThan(0);
});

it("leave clears waiting state", async () => {
  const { leaveQueue } = setup({ queueJoinedAgoMs: 1000 });
  fireEvent.click(await screen.findByRole("button", { name: "Huỷ tìm" }));
  await waitFor(() => expect(leaveQueue).toHaveBeenCalled());
  (await socket()).emit(queueStatus({ inQueue: false }));
  expect(await screen.findByRole("button", { name: "Tìm trận" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Huỷ tìm trận" })).not.toBeInTheDocument();
});

it("match found navigates from any page", async () => {
  const { router, matchMade } = setup({ queueJoinedAgoMs: 1000 });
  const ws = await socket();
  await screen.findByRole("button", { name: "Huỷ tìm trận" });
  await act(() => router.navigate({ to: "/cua-hang" }));
  expect(screen.getByRole("button", { name: "Huỷ tìm trận" })).toBeInTheDocument();
  matchMade();
  ws.emit({
    topic: "user:u1",
    payload: { case: "matchFound", value: create(MatchFoundSchema, { gameId: "g1" }) },
  });
  await waitFor(() => expect(router.state.location.pathname).toBe("/van/g1"));
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Huỷ tìm trận" })).not.toBeInTheDocument(),
  );
  await act(() => router.navigate({ to: "/lich-su" }));
  ws.emit({
    topic: "user:u1",
    payload: { case: "matchFound", value: create(MatchFoundSchema, { gameId: "g1" }) },
  });
  await act(async () => {});
  expect(router.state.location.pathname).toBe("/lich-su");
});

it("gameStarted without a queue does not navigate", async () => {
  const { router } = setup();
  const ws = await socket();
  await screen.findByRole("button", { name: "Tìm trận" });
  ws.emit({
    topic: "user:u1",
    payload: {
      case: "gameStarted",
      value: create(GameStartedSchema, { game: create(GameSchema, { id: "g5" }) }),
    },
  });
  await act(async () => {});
  expect(router.state.location.pathname).toBe("/");
});

it("maintenance clears queue with a notice", async () => {
  setup({ queueJoinedAgoMs: 1000, maintenance: true });
  const ws = await socket();
  await screen.findAllByText(/Đang bảo trì/);
  ws.emit(queueStatus({ inQueue: false }));
  expect(await screen.findByText("Hàng đợi đã bị huỷ vì hệ thống bảo trì.")).toBeInTheDocument();
});

it("unverified user can use the rated toggle and join a rated queue", async () => {
  const { joinQueue } = setup({ verified: false });
  const card = within(await screen.findByRole("region", { name: "Ghép trận" }));
  const sw = card.getByRole("switch", { name: "Tính Elo" });
  expect(sw).toBeEnabled();
  expect(sw).toHaveAttribute("aria-checked", "true");
  fireEvent.click(card.getByRole("button", { name: "Tìm trận" }));
  await waitFor(() => expect(joinQueue).toHaveBeenCalled());
  expect(joinQueue).toHaveBeenCalledWith(
    expect.objectContaining({ rated: true }),
    expect.anything(),
  );
});

const hello = (connectionId: string) => ({
  topic: "user:u1",
  payload: { case: "hello" as const, value: create(HelloSchema, { connectionId }) },
});

async function reconnect(ws: FakeWebSocket) {
  act(() => ws.onclose?.());
  await act(() => vi.advanceTimersByTimeAsync(1100));
  await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
  FakeWebSocket.instances[1]!.emit(hello("c2"));
}

it("reconnect rereads the queue and drops a queue the server ended", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const { matchMade } = setup({ queueJoinedAgoMs: 1000 });
    const ws = await socket();
    ws.emit(hello("c1"));
    await screen.findByRole("button", { name: "Huỷ tìm trận" });
    matchMade();
    await reconnect(ws);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Huỷ tìm trận" })).not.toBeInTheDocument(),
    );
  } finally {
    vi.useRealTimers();
  }
});

it("reconnect enters a game matched while the socket was down", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const { matchMade, router } = setup({ queueJoinedAgoMs: 1000 });
    const ws = await socket();
    ws.emit(hello("c1"));
    await screen.findByRole("button", { name: "Huỷ tìm trận" });
    matchMade("g2");
    await reconnect(ws);
    await waitFor(() => expect(router.state.location.pathname).toBe("/van/g2"));
  } finally {
    vi.useRealTimers();
  }
});

it("a refetched Me for another user does not count as a match", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const { switchUser, router } = setup({ queueJoinedAgoMs: 1000 });
    const ws = await socket();
    ws.emit(hello("c1"));
    await screen.findByRole("button", { name: "Huỷ tìm trận" });
    switchUser("u2", "g9");
    await reconnect(ws);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Huỷ tìm trận" })).not.toBeInTheDocument(),
    );
    expect(screen.queryByText("Đã tìm được đối thủ!")).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");
  } finally {
    vi.useRealTimers();
  }
});

it("a GetMe started before leaving cannot bring the queue back", async () => {
  const { holdNextGetMe, leaveQueue } = setup();
  const card = within(await screen.findByRole("region", { name: "Ghép trận" }));
  const release = holdNextGetMe();
  fireEvent.click(card.getByRole("button", { name: "Tìm trận" }));
  fireEvent.click(await screen.findByRole("button", { name: "Huỷ tìm trận" }));
  await waitFor(() => expect(leaveQueue).toHaveBeenCalled());
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Huỷ tìm trận" })).not.toBeInTheDocument(),
  );
  // The refetch begun by joining answers "queued" only now, after the queue was left.
  release();
  await act(() => new Promise((r) => setTimeout(r, 50)));
  expect(screen.queryByRole("button", { name: "Huỷ tìm trận" })).not.toBeInTheDocument();
  expect(card.getByRole("button", { name: "Tìm trận" })).toBeInTheDocument();
});
