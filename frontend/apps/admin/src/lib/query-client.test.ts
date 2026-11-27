import { Code, ConnectError } from "@connectrpc/connect";
import { createQueryClient, shouldRetry } from "./query-client";

describe("query client", () => {
  it("retries transient errors at most twice and nothing else", () => {
    for (const code of [Code.Unavailable, Code.Unknown, Code.DeadlineExceeded]) {
      expect(shouldRetry(0, new ConnectError("x", code))).toBe(true);
      expect(shouldRetry(1, new ConnectError("x", code))).toBe(true);
      expect(shouldRetry(2, new ConnectError("x", code))).toBe(false);
    }
    expect(shouldRetry(0, new ConnectError("x", Code.InvalidArgument))).toBe(false);
    expect(shouldRetry(0, new ConnectError("x", Code.PermissionDenied))).toBe(false);
    expect(shouldRetry(0, new Error("boom"))).toBe(false);
  });

  it("invalidates getMe when a query or mutation fails as unauthenticated", () => {
    const client = createQueryClient();
    const spy = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
    client
      .getQueryCache()
      .config.onError?.(new ConnectError("x", Code.Unauthenticated), {} as never);
    expect(spy).toHaveBeenCalledTimes(1);
    client
      .getMutationCache()
      .config.onError?.(
        new ConnectError("x", Code.Unauthenticated),
        undefined,
        undefined,
        {} as never,
        {} as never,
      );
    expect(spy).toHaveBeenCalledTimes(2);
    client.getQueryCache().config.onError?.(new ConnectError("x", Code.NotFound), {} as never);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
