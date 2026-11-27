import { safeNext } from "./safe-next";

describe("safeNext", () => {
  it("keeps same-origin paths", () => expect(safeNext("/van/1")).toBe("/van/1"));
  it("rejects protocol-relative urls", () => expect(safeNext("//evil.com")).toBe("/"));
  it("rejects absolute urls", () => expect(safeNext("https://x")).toBe("/"));
  it("rejects non-strings", () => expect(safeNext(undefined)).toBe("/"));
});

it("rejects paths a browser would resolve to another origin", () => {
  expect(safeNext("/\\evil.com")).toBe("/");
  expect(safeNext("/\t/evil.com")).toBe("/");
  expect(safeNext("/\n/evil.com")).toBe("/");
  expect(safeNext("/ok\u0000")).toBe("/");
  expect(safeNext("/van/1?x=%2F%2Fevil.com")).toBe("/van/1?x=%2F%2Fevil.com");
});
