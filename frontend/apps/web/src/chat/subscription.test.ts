import { createRouterTransport } from "@connectrpc/connect";
import { ChatService } from "@monarch/api";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { acquireChannel, RETRY_BASE_MS } from "./subscription";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(failures = 0) {
  const calls: string[] = [];
  let left = failures;
  const transport = createRouterTransport(({ service }) => {
    service(ChatService, {
      subscribeChannel: () => {
        calls.push("sub");
        if (left-- > 0) throw new Error("down");
        return {};
      },
      unsubscribeChannel: () => {
        calls.push("unsub");
        return {};
      },
    } as never);
  });
  return { transport, calls };
}

it("shares one subscription between panels and unsubscribes after the last", async () => {
  const { transport, calls } = setup();
  const a = vi.fn();
  const b = vi.fn();
  const ra = acquireChannel(transport, "global", "c1", a);
  const rb = acquireChannel(transport, "global", "c1", b);
  await vi.advanceTimersByTimeAsync(0);
  expect(calls).toEqual(["sub"]);
  expect(a).toHaveBeenCalledTimes(1);
  expect(b).toHaveBeenCalledTimes(1); // got the notification too
  ra();
  await vi.advanceTimersByTimeAsync(10);
  expect(calls).toEqual(["sub"]);
  rb();
  await vi.advanceTimersByTimeAsync(10);
  expect(calls).toEqual(["sub", "unsub"]);
});

it("an immediate re-acquire cancels the pending unsubscribe", async () => {
  const { transport, calls } = setup();
  const r1 = acquireChannel(transport, "global", "c1", () => {});
  await vi.advanceTimersByTimeAsync(0);
  r1();
  const r2 = acquireChannel(transport, "global", "c1", () => {});
  await vi.advanceTimersByTimeAsync(10);
  expect(calls).toEqual(["sub"]);
  r2();
  await vi.advanceTimersByTimeAsync(10);
});

it("retries a failed subscribe with backoff and notifies once it works", async () => {
  const { transport, calls } = setup(2);
  const on = vi.fn();
  const release = acquireChannel(transport, "global", "c1", on);
  await vi.advanceTimersByTimeAsync(0);
  expect(calls).toEqual(["sub"]);
  expect(on).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(RETRY_BASE_MS);
  expect(calls).toEqual(["sub", "sub"]);
  await vi.advanceTimersByTimeAsync(RETRY_BASE_MS * 2);
  expect(calls).toEqual(["sub", "sub", "sub"]);
  expect(on).toHaveBeenCalledTimes(1);
  release();
  await vi.advanceTimersByTimeAsync(10);
});

it("stops retrying once released", async () => {
  const { transport, calls } = setup(99);
  const release = acquireChannel(transport, "global", "c1", () => {});
  await vi.advanceTimersByTimeAsync(0);
  release();
  await vi.advanceTimersByTimeAsync(60000);
  expect(calls.filter((c) => c === "sub")).toHaveLength(1);
});
