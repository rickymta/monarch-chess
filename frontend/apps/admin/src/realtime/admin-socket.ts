import { fromJson, type JsonValue } from "@bufbuild/protobuf";
import { createClient, type Transport } from "@connectrpc/connect";
import { isUnauthenticated } from "@/lib/errors";
import { RealtimeService, ServerEventSchema, type AdminStats } from "@monarch/api";

const BACKOFF_MS = [1000, 2000, 5000, 10_000];

function wsUrl(ticket: string): string {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  return `${scheme}://${location.host}/ws?ticket=${encodeURIComponent(ticket)}`;
}

/**
 * Opens the realtime socket with a fresh ticket and reports `adminStats` frames.
 * `onState(true)` fires once connected, `onState(false)` when it drops; the socket
 * reconnects with backoff until the returned function is called.
 */
export function connectAdminSocket(
  transport: Transport,
  onStats: (stats: AdminStats) => void,
  onState: (live: boolean) => void,
): () => void {
  const client = createClient(RealtimeService, transport);
  let stopped = false;
  let ws: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;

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
      // A dead session cannot get a ticket; retrying would only hammer the server.
      if (isUnauthenticated(err)) onState(false);
      else scheduleReconnect();
      return;
    }
    if (stopped) return;
    const socket = new WebSocket(wsUrl(ticket));
    ws = socket;
    socket.onopen = () => {
      attempt = 0;
      onState(true);
    };
    socket.onmessage = (msg: MessageEvent) => {
      if (typeof msg.data !== "string") return;
      try {
        const ev = fromJson(ServerEventSchema, JSON.parse(msg.data) as JsonValue, {
          ignoreUnknownFields: true,
        });
        if (ev.payload.case === "adminStats") onStats(ev.payload.value);
      } catch {
        // A malformed frame must never break the socket.
      }
    };
    socket.onclose = () => {
      if (ws === socket) ws = undefined;
      onState(false);
      scheduleReconnect();
    };
  };

  void connect();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    if (ws) {
      ws.onclose = null;
      ws.onmessage = null;
      ws.close();
    }
    onState(false);
  };
}
