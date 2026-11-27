import { create, toJson } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { TransportProvider } from "@connectrpc/connect-query";
import {
  AccountService,
  ChatMessageDeletedSchema,
  ChatMessagePostedSchema,
  ChatMessageSchema,
  ChatService,
  HelloSchema,
  MeSchema,
  PlayerCosmeticsSchema,
  RealtimeService,
  ReportService,
  ServerEventSchema,
  UserSummarySchema,
  type ChatMessage,
  type ServerEvent,
} from "@monarch/api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { vi } from "vitest";
import { RealtimeProvider } from "@/realtime/realtime-provider";

/** Test helpers shared by the chat tests (not part of the app). */
export class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  send = vi.fn();
  close = vi.fn();
  constructor() {
    FakeWebSocket.instances.push(this);
  }
  emit(ev: ServerEvent) {
    act(() => this.onmessage?.({ data: JSON.stringify(toJson(ServerEventSchema, ev)) }));
  }
}

let seq = 0n;
const event = (payload: ServerEvent["payload"]) =>
  create(ServerEventSchema, { topic: "t", seq: ++seq, payload });

export const hello = (connectionId: string, guest = false) =>
  event({ case: "hello", value: create(HelloSchema, { connectionId, guest }) });
export const posted = (message: ChatMessage) =>
  event({ case: "chatMessagePosted", value: create(ChatMessagePostedSchema, { message }) });
export const deleted = (channel: string, messageId: string) =>
  event({
    case: "chatMessageDeleted",
    value: create(ChatMessageDeletedSchema, { channel, messageId }),
  });

export function msg(
  id: string,
  body: string,
  o: {
    channel?: string;
    sender?: string;
    name?: string;
    frame?: string;
    plate?: string;
    at?: Date;
  } = {},
): ChatMessage {
  return create(ChatMessageSchema, {
    id,
    channel: o.channel ?? "global",
    sender: create(UserSummarySchema, {
      id: o.sender ?? "u2",
      displayName: o.name ?? "Bình",
      avatar: "knight",
    }),
    senderCosmetics: create(PlayerCosmeticsSchema, {
      chatFrame: o.frame ?? "",
      nameplate: o.plate ?? "",
    }),
    body,
    createdAt: timestampFromMs((o.at ?? new Date(2026, 10, 27, 9, 5)).getTime()),
  });
}

export type Handlers = {
  history?: ChatMessage[];
  guest?: boolean;
  send?: (req: { channel: string; body: string }) => { message?: ChatMessage };
  reportPlayer?: (req: unknown) => unknown;
};

export function makeTransport(h: Handlers = {}) {
  const listMessages = vi.fn((): { messages: ChatMessage[] } => ({
    messages: h.history ?? [],
  }));
  const sendMessage = vi.fn(
    h.send ??
      ((req: { channel: string; body: string }) => ({
        message: msg("sent-1", req.body, { channel: req.channel, sender: "u1", name: "Tôi" }),
      })),
  );
  const subscribeChannel = vi.fn(() => ({}));
  const unsubscribeChannel = vi.fn(() => ({}));
  const reportPlayer = vi.fn(h.reportPlayer ?? (() => ({ reportId: "r1" })));
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => {
        if (h.guest) throw new ConnectError("chưa đăng nhập", Code.Unauthenticated);
        return {
          me: create(MeSchema, {
            user: create(UserSummarySchema, { id: "u1", displayName: "Tôi" }),
          }),
        };
      },
    } as never);
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(ChatService, {
      listMessages,
      sendMessage,
      subscribeChannel,
      unsubscribeChannel,
    } as never);
    service(ReportService, { reportPlayer } as never);
  });
  return {
    transport,
    listMessages,
    sendMessage,
    subscribeChannel,
    unsubscribeChannel,
    reportPlayer,
  };
}

export function renderWithApp(
  ui: ReactNode,
  transport: ReturnType<typeof makeTransport>["transport"],
) {
  return render(
    <TransportProvider transport={transport}>
      <QueryClientProvider client={new QueryClient()}>
        <RealtimeProvider>{ui}</RealtimeProvider>
      </QueryClientProvider>
    </TransportProvider>,
  );
}

export async function openSocket(connectionId = "c1") {
  await waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(0));
  const ws = FakeWebSocket.instances.at(-1)!;
  ws.emit(hello(connectionId));
  return ws;
}
