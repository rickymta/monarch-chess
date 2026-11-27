import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "monarch.boardMode";

function stubViewport(wide: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query.includes("min-width") ? wide : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

function stubWebGL() {
  const loseContext = vi.fn();
  vi.stubGlobal("WebGLRenderingContext", class {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ({
    getExtension: (name: string) => (name === "WEBGL_lose_context" ? { loseContext } : null),
  })) as unknown as HTMLCanvasElement["getContext"]);
  return { loseContext };
}

/** Fresh module per test: WebGL detection is cached once per page. */
async function load() {
  vi.resetModules();
  return (await import("./use-board-mode")).useBoardMode;
}

describe("useBoardMode", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("defaults to 3d on a wide viewport with WebGL", async () => {
    stubViewport(true);
    stubWebGL();
    const useBoardMode = await load();
    const { result } = renderHook(() => useBoardMode());
    expect(result.current.webgl).toBe(true);
    expect(result.current.mode).toBe("3d");
  });

  it("releases the probe context after detecting WebGL", async () => {
    stubViewport(true);
    const { loseContext } = stubWebGL();
    const useBoardMode = await load();
    const { result } = renderHook(() => useBoardMode());
    expect(result.current.webgl).toBe(true);
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it("defaults to 2d on a narrow viewport", async () => {
    stubViewport(false);
    stubWebGL();
    const useBoardMode = await load();
    const { result } = renderHook(() => useBoardMode());
    expect(result.current.mode).toBe("2d");
  });

  it("prefers the stored choice", async () => {
    stubViewport(true);
    stubWebGL();
    localStorage.setItem(KEY, "2d");
    const useBoardMode = await load();
    const { result } = renderHook(() => useBoardMode());
    expect(result.current.mode).toBe("2d");
  });

  it("persists setMode", async () => {
    stubViewport(false);
    stubWebGL();
    const useBoardMode = await load();
    const { result } = renderHook(() => useBoardMode());
    act(() => result.current.setMode("3d"));
    expect(result.current.mode).toBe("3d");
    expect(localStorage.getItem(KEY)).toBe("3d");
  });

  it("is always 2d without WebGL, even if 3d was stored", async () => {
    stubViewport(true);
    localStorage.setItem(KEY, "3d");
    const useBoardMode = await load();
    const { result } = renderHook(() => useBoardMode());
    expect(result.current.webgl).toBe(false);
    expect(result.current.mode).toBe("2d");
    act(() => result.current.setMode("3d"));
    expect(result.current.mode).toBe("2d");
  });

  it("survives a throwing localStorage", async () => {
    stubViewport(true);
    stubWebGL();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const useBoardMode = await load();
    const { result } = renderHook(() => useBoardMode());
    expect(result.current.mode).toBe("3d");
    act(() => result.current.setMode("2d"));
    expect(result.current.mode).toBe("2d");
  });
});

describe("useLocalBoardMode", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("never writes the stored preference", async () => {
    stubViewport(true);
    stubWebGL();
    vi.resetModules();
    const { useLocalBoardMode } = await import("./use-board-mode");
    const { result } = renderHook(() => useLocalBoardMode("2d"));
    act(() => result.current.setMode("3d"));
    expect(result.current.mode).toBe("3d");
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("lets `initial` override the stored value", async () => {
    stubViewport(true);
    stubWebGL();
    localStorage.setItem(KEY, "2d");
    vi.resetModules();
    const { useLocalBoardMode } = await import("./use-board-mode");
    expect(renderHook(() => useLocalBoardMode("3d")).result.current.mode).toBe("3d");
    expect(renderHook(() => useLocalBoardMode()).result.current.mode).toBe("2d");
  });
});
