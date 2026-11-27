import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRoomFullscreen } from "./use-room-fullscreen";

const root = document.documentElement;
let fullscreenElement: Element | null;
let requestFullscreen: ReturnType<typeof vi.fn>;
let exitFullscreen: ReturnType<typeof vi.fn>;
const saved: Record<string, PropertyDescriptor | undefined> = {};

function define(target: object, key: string, value: unknown) {
  Object.defineProperty(target, key, { value, configurable: true, writable: true });
}
function stubFullscreen(target: object, key: string, getter: () => unknown) {
  Object.defineProperty(target, key, { get: getter, configurable: true });
}

beforeEach(() => {
  fullscreenElement = null;
  saved.request = Object.getOwnPropertyDescriptor(root, "requestFullscreen");
  saved.exit = Object.getOwnPropertyDescriptor(document, "exitFullscreen");
  saved.element = Object.getOwnPropertyDescriptor(document, "fullscreenElement");
  requestFullscreen = vi.fn(() => {
    fullscreenElement = root;
    return Promise.resolve();
  });
  exitFullscreen = vi.fn(() => {
    fullscreenElement = null;
    return Promise.resolve();
  });
  define(root, "requestFullscreen", requestFullscreen);
  define(document, "exitFullscreen", exitFullscreen);
  stubFullscreen(document, "fullscreenElement", () => fullscreenElement);
});

afterEach(() => {
  for (const [target, key, saved_] of [
    [root, "requestFullscreen", saved.request],
    [document, "exitFullscreen", saved.exit],
    [document, "fullscreenElement", saved.element],
  ] as const) {
    if (saved_) Object.defineProperty(target, key, saved_);
    else delete (target as unknown as Record<string, unknown>)[key];
  }
  document.body.replaceChildren();
});

const escape = (init: KeyboardEventInit = {}) =>
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true, ...init }));

async function open() {
  const hook = renderHook(() => useRoomFullscreen());
  await act(async () => hook.result.current.toggle());
  return hook;
}

describe("useRoomFullscreen", () => {
  it("expands and requests native fullscreen on toggle", async () => {
    const { result } = await open();
    expect(result.current.expanded).toBe(true);
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
  });

  it("collapses when the browser leaves native fullscreen", async () => {
    const { result } = await open();
    act(() => {
      fullscreenElement = null;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    expect(result.current.expanded).toBe(false);
  });

  it("keeps the CSS fallback when the request is rejected, and Escape leaves it", async () => {
    requestFullscreen.mockImplementation(() => Promise.reject(new Error("denied")));
    const { result } = await open();
    expect(result.current.expanded).toBe(true);
    act(() => escape());
    expect(result.current.expanded).toBe(false);
    expect(exitFullscreen).not.toHaveBeenCalled();
  });

  describe("Escape while expanded", () => {
    beforeEach(() => {
      requestFullscreen.mockImplementation(() => Promise.reject(new Error("denied")));
    });

    it("is ignored while an expanded control inside the room is open", async () => {
      const room = document.createElement("div");
      room.className = "room-expanded";
      room.innerHTML = '<button aria-expanded="true">Mẫu</button>';
      document.body.append(room);
      const { result } = await open();
      act(() => escape());
      expect(result.current.expanded).toBe(true);
    });

    it("is ignored while a dialog is open inside the room", async () => {
      const room = document.createElement("div");
      room.className = "room-expanded";
      room.innerHTML = '<div role="dialog"></div>';
      document.body.append(room);
      const { result } = await open();
      act(() => escape());
      expect(result.current.expanded).toBe(true);
    });

    it("is ignored when another handler already prevented it", async () => {
      const { result } = await open();
      const stop = (event: KeyboardEvent) => event.preventDefault();
      window.addEventListener("keydown", stop, true);
      act(() => escape());
      window.removeEventListener("keydown", stop, true);
      expect(result.current.expanded).toBe(true);
    });
  });

  it("exits native fullscreen and collapses on a second toggle", async () => {
    const { result } = await open();
    await act(async () => result.current.toggle());
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(result.current.expanded).toBe(false);
  });

  it("exits native fullscreen on unmount", async () => {
    const { unmount } = await open();
    unmount();
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it("falls back to the CSS layout when requestFullscreen does not exist (iPhone)", async () => {
    define(root, "requestFullscreen", undefined);
    const { result } = await open();
    expect(result.current.expanded).toBe(true);
    act(() => escape());
    expect(result.current.expanded).toBe(false);
    expect(exitFullscreen).not.toHaveBeenCalled();
  });

  it("leaves native fullscreen once a request that was cancelled while pending resolves", async () => {
    let grant: () => void = () => {};
    requestFullscreen.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          grant = () => {
            fullscreenElement = root;
            resolve();
          };
        }),
    );
    const { result } = renderHook(() => useRoomFullscreen());
    act(() => result.current.toggle());
    act(() => result.current.toggle());
    expect(result.current.expanded).toBe(false);
    expect(exitFullscreen).not.toHaveBeenCalled();
    await act(async () => grant());
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(fullscreenElement).toBeNull();
  });

  it("does not issue a second request while the first is pending (on, off, on)", async () => {
    let grant: () => void = () => {};
    requestFullscreen.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          grant = () => {
            fullscreenElement = root;
            resolve();
          };
        }),
    );
    const { result } = renderHook(() => useRoomFullscreen());
    act(() => result.current.toggle());
    act(() => result.current.toggle());
    act(() => result.current.toggle());
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    await act(async () => grant());
    expect(result.current.expanded).toBe(true);
    expect(exitFullscreen).not.toHaveBeenCalled();
    // Still in sync: the browser leaving fullscreen collapses the room.
    act(() => {
      fullscreenElement = null;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    expect(result.current.expanded).toBe(false);
  });

  it("keeps ownership when a rejection arrives while the document is fullscreen", async () => {
    requestFullscreen.mockImplementation(() => {
      fullscreenElement = root;
      return Promise.reject(new Error("late"));
    });
    const { result } = await open();
    await act(async () => result.current.toggle());
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it("does not throw when exitFullscreen rejects", async () => {
    exitFullscreen.mockImplementation(() => Promise.reject(new Error("busy")));
    const { result } = await open();
    await act(async () => result.current.toggle());
    await act(async () => {});
    // The browser is still fullscreen, so the room stays in step with it.
    expect(result.current.expanded).toBe(true);
  });
});
