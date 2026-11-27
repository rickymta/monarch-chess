import { expect, it } from "vitest";
import { BUBBLE_MAX_CHARS, BUBBLE_TTL_MS, createBubbleStore } from "./bubbles";

it("a new bubble replaces the current one", () => {
  const s = createBubbleStore();
  s.push("u1", "một", 0);
  s.push("u1", "hai", 100);
  s.push("u2", "ba", 100);
  expect(s.get("u1")).toEqual({ text: "hai", expiresAt: 100 + BUBBLE_TTL_MS });
  expect(s.get("u2")?.text).toBe("ba");
});

it("truncates to 80 chars with an ellipsis", () => {
  const s = createBubbleStore();
  s.push("u", "x".repeat(BUBBLE_MAX_CHARS), 0);
  expect(s.get("u")?.text).toBe("x".repeat(80));
  s.push("u", "y".repeat(81), 0);
  expect(s.get("u")?.text).toBe("y".repeat(80) + "…");
});

it("expires after 6000 ms and notifies subscribers", () => {
  const s = createBubbleStore();
  let calls = 0;
  const off = s.subscribe(() => calls++);
  s.push("u", "hi", 1000);
  expect(calls).toBe(1);
  expect(s.get("u")!.expiresAt).toBe(7000);
  s.push("v", "later", 8000); // pushing sweeps expired bubbles
  expect(s.get("u")).toBeUndefined();
  off();
  s.reset();
  expect(calls).toBe(2);
});
