import { createClient, type Transport } from "@connectrpc/connect";
import { useMutation, useQuery, useTransport } from "@connectrpc/connect-query";
import { ChatService, type ChatMessage } from "@monarch/api";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConnectionId, useServerEvent } from "@/realtime/realtime-provider";
import { mergeMessages } from "./merge";

export const HISTORY_LIMIT = 50;

type Live = { channel: string; added: ChatMessage[]; removed: Set<string> };

// A StrictMode/Fast Refresh effect re-run must not leave the connection unsubscribed:
// cleanup only schedules the unsubscribe, and a re-run cancels it. Keyed per transport.
const pending = new WeakMap<Transport, Map<string, ReturnType<typeof setTimeout>>>();
const active = new WeakMap<Transport, Set<string>>();

function perTransport<T>(map: WeakMap<Transport, T>, transport: Transport, make: () => T): T {
  let v = map.get(transport);
  if (!v) map.set(transport, (v = make()));
  return v;
}

export type ChatChannel = {
  messages: ChatMessage[];
  isLoading: boolean;
  /** Sends `body`; rejects with the RPC error (the caller shows it). */
  send: (body: string) => Promise<void>;
  isSending: boolean;
};

/**
 * History + live messages of one chat `channel` ("global" or `game:<id>`). Pass
 * `channel: undefined` (or `enabled: false`) to stay idle. `onMessage` fires once for every new
 * message that is not part of the loaded history, including the viewer's own sent ones.
 */
export function useChatChannel(
  channel: string | undefined,
  opts: { enabled?: boolean; onMessage?: (m: ChatMessage) => void } = {},
): ChatChannel {
  const enabled = opts.enabled !== false && !!channel;
  const transport = useTransport();
  const connectionId = useConnectionId();
  const history = useQuery(
    ChatService.method.listMessages,
    { channel: channel ?? "", limit: HISTORY_LIMIT },
    { enabled, retry: false },
  );
  const [live, setLive] = useState<Live>({ channel: "", added: [], removed: new Set() });
  const current = live.channel === channel ? live : undefined;
  // Ids already shown: history, live and own messages are announced through `onMessage` once.
  const seen = useRef(new Set<string>());
  const seenChannel = useRef(channel);
  if (seenChannel.current !== channel) {
    seenChannel.current = channel;
    seen.current = new Set();
  }
  const onMessage = useRef(opts.onMessage);
  useEffect(() => {
    onMessage.current = opts.onMessage;
  });
  const historyMessages = history.data?.messages;
  useEffect(() => {
    for (const m of historyMessages ?? []) seen.current.add(m.id);
  }, [historyMessages]);

  const add = useCallback(
    (m: ChatMessage) => {
      if (seen.current.has(m.id)) return;
      seen.current.add(m.id);
      setLive((l) => {
        const base =
          l.channel === channel
            ? l
            : { channel: channel ?? "", added: [], removed: new Set<string>() };
        return { ...base, added: [...base.added, m] };
      });
      onMessage.current?.(m);
    },
    [channel],
  );

  useServerEvent((ev) => {
    if (!enabled) return;
    if (ev.payload.case === "chatMessagePosted") {
      const m = ev.payload.value.message;
      if (m && m.channel === channel) add(m);
    } else if (ev.payload.case === "chatMessageDeleted") {
      const d = ev.payload.value;
      if (d.channel !== channel) return;
      setLive((l) => {
        const base =
          l.channel === channel ? l : { channel: d.channel, added: [], removed: new Set<string>() };
        return { ...base, removed: new Set(base.removed).add(d.messageId) };
      });
    }
  });

  // Subscribe this socket to the channel; a reconnect brings a new connection id.
  const lastConnection = useRef<string>(undefined);
  const refetch = history.refetch;
  useEffect(() => {
    if (!enabled || !connectionId || !channel) return;
    const client = createClient(ChatService, transport);
    const timers = perTransport(pending, transport, () => new Map());
    const subs = perTransport(active, transport, () => new Set());
    const key = `${channel}\n${connectionId}`;
    const timer = timers.get(key);
    if (timer !== undefined) {
      clearTimeout(timer);
      timers.delete(key);
    } else if (!subs.has(key)) {
      subs.add(key);
      void client.subscribeChannel({ connectionId, channel }).then(
        () => {
          // Reconnected: messages sent while the old socket was gone are only in history.
          if (lastConnection.current && lastConnection.current !== connectionId) void refetch();
          lastConnection.current = connectionId;
        },
        () => {},
      );
    }
    return () => {
      timers.set(
        key,
        setTimeout(() => {
          timers.delete(key);
          subs.delete(key);
          void client.unsubscribeChannel({ connectionId, channel }).catch(() => {});
        }, 0),
      );
    };
  }, [enabled, connectionId, channel, transport, refetch]);

  const { mutateAsync, isPending } = useMutation(ChatService.method.sendMessage);
  const send = useCallback(
    async (body: string) => {
      if (!channel) return;
      const res = await mutateAsync({ channel, body });
      if (res.message) add(res.message);
    },
    [channel, mutateAsync, add],
  );

  const messages = useMemo(
    () => mergeMessages(historyMessages ?? [], current?.added ?? [], current?.removed ?? new Set()),
    [historyMessages, current],
  );
  return { messages, isLoading: enabled && history.isLoading, send, isSending: isPending };
}
