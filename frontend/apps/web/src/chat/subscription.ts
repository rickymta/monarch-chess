import { createClient, type Transport } from "@connectrpc/connect";
import { ChatService } from "@monarch/api";

/**
 * One server-side subscription per (channel, connection). Panels on the same pair share it
 * (ref-counted); `tail` chains every Subscribe/Unsubscribe RPC so the server sees them in the
 * order they were decided. A failed subscribe is retried with backoff while still wanted, and
 * listeners are told after every successful subscribe so they can refetch missed messages.
 * Like `use-watch-game`: cleanup defers the unsubscribe so an effect re-run cancels it.
 */
type Entry = {
  refs: number;
  tail: Promise<void>;
  state: "idle" | "subscribing" | "subscribed";
  listeners: Set<() => void>;
  unsubTimer?: ReturnType<typeof setTimeout>;
  retryTimer?: ReturnType<typeof setTimeout>;
  retries: number;
};

const registries = new WeakMap<Transport, Map<string, Entry>>();

export const RETRY_BASE_MS = 1000;
export const RETRY_MAX_MS = 30000;

export function acquireChannel(
  transport: Transport,
  channel: string,
  connectionId: string,
  onSubscribed: () => void,
): () => void {
  let reg = registries.get(transport);
  if (!reg) registries.set(transport, (reg = new Map()));
  const key = `${channel}\n${connectionId}`;
  let entry = reg.get(key);
  if (!entry) {
    entry = { refs: 0, tail: Promise.resolve(), state: "idle", listeners: new Set(), retries: 0 };
    reg.set(key, entry);
  }
  const e = entry;
  const registry = reg;
  const client = createClient(ChatService, transport);

  const attempt = (): Promise<void> => {
    if (e.state !== "subscribing" || e.refs === 0) return Promise.resolve();
    return client.subscribeChannel({ connectionId, channel }).then(
      () => {
        if (e.state !== "subscribing") return;
        e.state = "subscribed";
        e.retries = 0;
        for (const l of [...e.listeners]) l();
      },
      () => {
        if (e.state !== "subscribing" || e.refs === 0) return;
        const delay = Math.min(RETRY_BASE_MS * 2 ** e.retries, RETRY_MAX_MS);
        e.retries++;
        e.retryTimer = setTimeout(() => {
          e.retryTimer = undefined;
          e.tail = e.tail.then(attempt);
        }, delay);
      },
    );
  };

  e.refs++;
  e.listeners.add(onSubscribed);
  if (e.unsubTimer !== undefined) {
    clearTimeout(e.unsubTimer);
    e.unsubTimer = undefined;
  }
  if (e.state === "idle") {
    e.state = "subscribing";
    e.tail = e.tail.then(attempt);
  } else if (e.state === "subscribed") {
    onSubscribed();
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    e.listeners.delete(onSubscribed);
    e.refs--;
    if (e.refs > 0) return;
    e.unsubTimer = setTimeout(() => {
      e.unsubTimer = undefined;
      if (e.refs > 0) return;
      clearTimeout(e.retryTimer);
      e.retryTimer = undefined;
      e.state = "idle";
      e.retries = 0;
      const done = (e.tail = e.tail.then(() =>
        client.unsubscribeChannel({ connectionId, channel }).then(
          () => {},
          () => {},
        ),
      ));
      void done.then(() => {
        if (e.refs === 0 && e.tail === done) registry.delete(key);
      });
    }, 0);
  };
}
