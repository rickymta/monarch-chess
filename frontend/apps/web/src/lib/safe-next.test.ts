import { safeNext } from "./safe-next";

describe("safeNext", () => {
  it("keeps same-origin paths", () => expect(safeNext("/van/1")).toBe("/van/1"));
  it("rejects protocol-relative urls", () => expect(safeNext("//evil.com")).toBe("/"));
  it("rejects absolute urls", () => expect(safeNext("https://x")).toBe("/"));
  it("rejects non-strings", () => expect(safeNext(undefined)).toBe("/"));
});
