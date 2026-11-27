import { useMutation, useQuery, useTransport } from "@connectrpc/connect-query";
import { ChatService, type ChatMessage } from "@monarch/api";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConnectionId, useServerEvent } from "@/realtime/realtime-provider";
import { MAX_MESSAGES, mergeMessages } from "./merge";
import { acquireChannel } from "./subscription";

export const HISTORY_LIMIT = 50;

type Known = { channel: string; messages: ChatMessage[]; removed: Set<string> };

export type ChatChannel = {
  messages: ChatMessage[];
  isLoading: boolean;
  /** The history failed to load. */
  error: unknown;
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
    // Live events and the post-subscribe refetch keep it fresh; a focus refetch would reorder.
    { enabled, retry: false, staleTime: Infinity, refetchOnWindowFocus: false },
  );
  // Everything ever shown for this channel (history folded in), so a history refetch that
  // returns a different newest-50 never makes a shown message vanish.
  const [live, setLive] = useState<Known>({ channel: "", messages: [], removed: new Set() });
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
  const fresh = (l: Known): Known =>
    l.channel === channel ? l : { channel: channel ?? "", messages: [], removed: new Set() };
  useEffect(() => {
    if (!historyMessages?.length) return;
    for (const m of historyMessages) seen.current.add(m.id);
    setLive((l) => {
      const base = fresh(l);
      return { ...base, messages: mergeMessages(base.removed, base.messages, historyMessages) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyMessages]);

  const add = useCallback(
    (m: ChatMessage) => {
      if (seen.current.has(m.id)) return;
      seen.current.add(m.id);
      setLive((l) => {
        const base = fresh(l);
        return { ...base, messages: mergeMessages(base.removed, base.messages, [m]) };
      });
      onMessage.current?.(m);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
        const base = fresh(l);
        return {
          ...base,
          messages: base.messages.filter((x) => x.id !== d.messageId),
          removed: new Set(base.removed).add(d.messageId),
        };
      });
    }
  });

  // Subscribe this socket to the channel; a reconnect brings a new connection id. After every
  // successful subscribe the history is refetched (and merged) to cover messages that arrived
  // between the first fetch and the subscription, or while the old socket was gone.
  const refetchRef = useRef(history.refetch);
  useEffect(() => {
    refetchRef.current = history.refetch;
  });
  useEffect(() => {
    if (!enabled || !connectionId || !channel) return;
    return acquireChannel(transport, channel, connectionId, () => {
      void refetchRef.current({ cancelRefetch: false });
    });
  }, [enabled, connectionId, channel, transport]);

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
    () =>
      mergeMessages(current?.removed ?? new Set(), historyMessages ?? [], current?.messages ?? []),
    [historyMessages, current],
  );
  return {
    messages: messages.slice(-MAX_MESSAGES),
    isLoading: enabled && history.isLoading,
    error: history.error,
    send,
    isSending: isPending,
  };
}
