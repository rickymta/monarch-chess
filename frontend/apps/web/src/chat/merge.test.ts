import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { expect, it } from "vitest";
import { MAX_MESSAGES, mergeMessages } from "./merge";
import { msg } from "./test-utils";

const at = (id: string, ms: number) => {
  const m = msg(id, id);
  m.createdAt = timestampFromMs(ms);
  return m;
};

it("dedupes by id, drops removed ones and keeps the newest 200", () => {
  const base = Array.from({ length: 150 }, (_, i) => at(`a${i}`, i));
  const extra = [at("a0", 0), ...Array.from({ length: 100 }, (_, i) => at(`b${i}`, 1000 + i))];
  const out = mergeMessages(new Set(["a1"]), base, extra);
  expect(out).toHaveLength(MAX_MESSAGES);
  expect(out.at(-1)?.id).toBe("b99");
  expect(out.some((m) => m.id === "a1")).toBe(false);
  expect(out.some((m) => m.id === "a0")).toBe(false); // pushed out by the cap
  expect(new Set(out.map((m) => m.id)).size).toBe(out.length);
});

it("sorts by time then id regardless of source order", () => {
  const out = mergeMessages(new Set(), [at("c", 30), at("b", 20)], [at("a", 10), at("d", 20)]);
  expect(out.map((m) => m.id)).toEqual(["a", "b", "d", "c"]);
});
