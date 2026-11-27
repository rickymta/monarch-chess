import { StringValueSchema } from "@bufbuild/protobuf/wkt";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SCOPE_HEADER, createMonarchTransport } from "./index";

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

  const method = {
    kind: "unary",
    name: "M",
    parent: { typeName: "t.S", name: "S", methods: [] },
    input: StringValueSchema,
    output: StringValueSchema,
    idempotency: undefined,
  };

  async function sentHeaders(t: ReturnType<typeof createMonarchTransport>) {
    const spy = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", spy);
    await t
      .unary(method as unknown as Parameters<typeof t.unary>[0], undefined, undefined, undefined, {
        value: "x",
      })
      .catch(() => undefined);
    vi.unstubAllGlobals();
    const init = (spy.mock.calls[0] as unknown[] | undefined)?.[1] as RequestInit | undefined;
    return new Headers(init?.headers);
  }

  it("adds the scope header for the admin scope", async () => {
    const h = await sentHeaders(createMonarchTransport({ baseUrl: "http://x", scope: "admin" }));
    expect(h.get(SCOPE_HEADER)).toBe("admin");
  });

  it("sends no scope header by default or with a string baseUrl", async () => {
    expect((await sentHeaders(createMonarchTransport())).has(SCOPE_HEADER)).toBe(false);
    expect((await sentHeaders(createMonarchTransport("http://x"))).has(SCOPE_HEADER)).toBe(false);
  });
});
