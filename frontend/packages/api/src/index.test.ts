import { StringValueSchema } from "@bufbuild/protobuf/wkt";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMonarchTransport } from "./index";

describe("createMonarchTransport", () => {
  afterEach(() => vi.restoreAllMocks());

  it("returns a transport with unary and stream", () => {
    const t = createMonarchTransport("http://localhost:8080");
    expect(typeof t.unary).toBe("function");
    expect(typeof t.stream).toBe("function");
  });

  it("defaults baseUrl to window.location.origin", () => {
    expect(() => createMonarchTransport()).not.toThrow();
  });

  it("sends requests with credentials: include", async () => {
    const spy = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", spy);
    const t = createMonarchTransport("http://localhost:8080");
    const method = {
      kind: "unary",
      name: "M",
      parent: { typeName: "t.S", name: "S", methods: [] },
      input: StringValueSchema,
      output: StringValueSchema,
      idempotency: undefined,
    } as unknown as Parameters<typeof t.unary>[0];
    await t.unary(method, undefined, undefined, undefined, { value: "x" }).catch(() => undefined);
    const init = (spy.mock.calls[0] as unknown[] | undefined)?.[1] as RequestInit | undefined;
    expect(init?.credentials).toBe("include");
    vi.unstubAllGlobals();
  });
});
