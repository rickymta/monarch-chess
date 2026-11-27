import { expect, it } from "vitest";
import { MAX_MESSAGES, mergeMessages } from "./merge";
import { msg } from "./test-utils";

it("dedupes by id, drops removed ones and keeps the newest 200", () => {
  const base = Array.from({ length: 150 }, (_, i) => msg(`a${i}`, "x"));
  const extra = [msg("a0", "x"), ...Array.from({ length: 100 }, (_, i) => msg(`b${i}`, "y"))];
  const out = mergeMessages(base, extra, new Set(["a1"]));
  expect(out).toHaveLength(MAX_MESSAGES);
  expect(out.at(-1)?.id).toBe("b99");
  expect(out.some((m) => m.id === "a1")).toBe(false);
  expect(out.some((m) => m.id === "a0")).toBe(false); // pushed out by the cap
  expect(new Set(out.map((m) => m.id)).size).toBe(out.length);
});
