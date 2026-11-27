import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEnvLoader } from "./env-state";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(load: () => Promise<string>, onKit = vi.fn()) {
  const log = { onKit, onLegacy: vi.fn(), discard: vi.fn() };
  const loader = createEnvLoader({ load, timeoutMs: 1000, ...log });
  return { loader, ...log };
}

describe("env loader", () => {
  it("goes to the kit when the files arrive in time", async () => {
    const { loader, onKit, onLegacy } = setup(() => Promise.resolve("kit"));
    expect(loader.state()).toBe("pending");
    await vi.advanceTimersByTimeAsync(0);
    expect(onKit).toHaveBeenCalledWith("kit", false);
    expect(onLegacy).not.toHaveBeenCalled();
    expect(loader.state()).toBe("kit");
    await vi.advanceTimersByTimeAsync(5000);
    expect(onLegacy).not.toHaveBeenCalled();
  });

  it("falls back at once when loading fails", async () => {
    const { loader, onLegacy, onKit } = setup(() => Promise.reject(new Error("404")));
    await vi.advanceTimersByTimeAsync(0);
    expect(loader.state()).toBe("legacy");
    expect(onLegacy).toHaveBeenCalledTimes(1);
    expect(onKit).not.toHaveBeenCalled();
  });

  it("falls back after the timeout, then upgrades in place when the kit arrives late", async () => {
    let resolve: (a: string) => void = () => undefined;
    const { loader, onLegacy, onKit } = setup(() => new Promise((r) => (resolve = r)));
    await vi.advanceTimersByTimeAsync(1000);
    expect(loader.state()).toBe("legacy");
    expect(onLegacy).toHaveBeenCalledTimes(1);
    resolve("late");
    await vi.advanceTimersByTimeAsync(0);
    expect(onKit).toHaveBeenCalledWith("late", true);
    expect(loader.state()).toBe("kit");
  });

  it("discards assets that arrive after dispose and never builds", async () => {
    let resolve: (a: string) => void = () => undefined;
    const { loader, onKit, onLegacy, discard } = setup(() => new Promise((r) => (resolve = r)));
    loader.dispose();
    await vi.advanceTimersByTimeAsync(5000);
    expect(onLegacy).not.toHaveBeenCalled();
    resolve("x");
    await vi.advanceTimersByTimeAsync(0);
    expect(discard).toHaveBeenCalledWith("x");
    expect(onKit).not.toHaveBeenCalled();
  });

  it("falls back and frees the assets when building the kit throws", async () => {
    const onKit = vi.fn(() => {
      throw new Error("bad node");
    });
    const { loader, onLegacy, discard } = setup(() => Promise.resolve("a"), onKit);
    await vi.advanceTimersByTimeAsync(0);
    expect(discard).toHaveBeenCalledWith("a");
    expect(onLegacy).toHaveBeenCalledTimes(1);
    expect(loader.state()).toBe("legacy");
  });
});
