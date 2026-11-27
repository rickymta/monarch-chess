import { fromJson, type JsonValue } from "@bufbuild/protobuf";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import { createClient, type Transport } from "@connectrpc/connect";
import { RealtimeService, ServerEventSchema, type ServerEvent } from "@monarch/api";
import { isUnauthenticated } from "@/lib/session";
import { recordServerTime } from "./clock-offset";

const BACKOFF_MS = [1000, 2000, 5000, 10_000, 15_000];

function wsUrl(ticket: string): string {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  return `${scheme}://${location.host}/ws?ticket=${encodeURIComponent(ticket)}`;
}

function parseFrame(data: unknown): ServerEvent | undefined {
  if (typeof data !== "string") return undefined;
  try {
    return fromJson(ServerEventSchema, JSON.parse(data) as JsonValue, {
      ignoreUnknownFields: true,
    });
  } catch {
    return undefined;
  }
}

export type RealtimeSocketOptions = {
  transport: Transport;
  /** True when the owner is a signed-in player: a guest Hello then means the session is gone. */
  loggedIn: boolean;
  /** The server refused a ticket as Unauthenticated, or a logged-in socket turned guest. */
  onAuthLost: () => void;
  /** Frames were missed or the topics were just subscribed: cached games may be stale. */
  onStale: () => void;
  /** A Hello arrived; `connectionId` identifies this socket. */
  onHello: (connectionId: string | undefined) => void;
  /** Every other parsed event, after seq tracking. Called for Hello too, after `onHello`. */
  onEvent: (ev: ServerEvent) => void;
  /** The socket closed or was torn down; its connection id is no longer valid. */
  onDisconnected: () => void;
};

/**
 * Opens the realtime socket (ticket, reconnect with backoff, per-topic seq gaps) and
 * returns a function that stops it for good.
 */
export function startRealtimeSocket(opts: RealtimeSocketOptions): () => void {
  const { transport, loggedIn, onAuthLost, onStale, onHello, onEvent, onDisconnected } = opts;
  let stopped = false;
  let ws: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  const client = createClient(RealtimeService, transport);

  const closeSocket = () => {
    if (!ws) return;
    ws.onclose = null;
    ws.onmessage = null;
    ws.close();
    ws = undefined;
  };

  const scheduleReconnect = () => {
    if (stopped || timer) return;
    const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)];
    attempt++;
    timer = setTimeout(() => {
      timer = undefined;
      void connect();
    }, delay);
  };

  const connect = async () => {
    let ticket: string;
    try {
      ticket = (await client.issueTicket({})).ticket;
    } catch (err) {
      if (stopped) return;
      // Retrying cannot help a dead session; hand over instead of looping.
      if (isUnauthenticated(err)) onAuthLost();
      else scheduleReconnect();
      return;
    }
    if (stopped) return;
    const lastSeq = new Map<string, bigint>();
    const socket = new WebSocket(wsUrl(ticket));
    ws = socket;
    socket.onmessage = (msg: MessageEvent) => {
      const ev = parseFrame(msg.data);
      if (!ev) return;
      try {
        const last = lastSeq.get(ev.topic);
        if (last !== undefined && ev.seq > last + 1n) onStale();
        lastSeq.set(ev.topic, ev.seq);
        if (ev.payload.case === "hello") {
          if (ev.payload.value.guest && loggedIn) {
            // The cookie expired while we were connected: the session is gone.
            stopped = true;
            closeSocket();
            onDisconnected();
            onAuthLost();
            return;
          }
          attempt = 0;
          if (ev.payload.value.serverTime)
            recordServerTime(timestampMs(ev.payload.value.serverTime));
          onHello(ev.payload.value.connectionId || undefined);
          // Topics are subscribed only after Hello, so any GetGame that raced
          // the handshake (or a previous connection) may have missed events.
          onStale();
        }
      } catch {
        // A malformed event must never break the socket.
      }
      onEvent(ev);
    };
    socket.onclose = () => {
      if (ws === socket) ws = undefined;
      onDisconnected();
      scheduleReconnect();
    };
  };

  void connect();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    closeSocket();
    onDisconnected();
  };
}
