import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRoomFullscreen } from "./use-room-fullscreen";

const root = document.documentElement;
let requestFullscreen: ReturnType<typeof vi.fn>;
let saved: PropertyDescriptor | undefined;

beforeEach(() => {
  saved = Object.getOwnPropertyDescriptor(root, "requestFullscreen");
  requestFullscreen = vi.fn(() => Promise.resolve());
  Object.defineProperty(root, "requestFullscreen", {
    value: requestFullscreen,
    configurable: true,
    writable: true,
  });
});

afterEach(() => {
  if (saved) Object.defineProperty(root, "requestFullscreen", saved);
  else delete (root as unknown as Record<string, unknown>).requestFullscreen;
  document.body.replaceChildren();
});

const escape = (init: KeyboardEventInit = {}) =>
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true, ...init }));

function open() {
  const hook = renderHook(() => useRoomFullscreen());
  act(() => hook.result.current.toggle());
  return hook;
}

describe("useRoomFullscreen", () => {
  it("expands and collapses on toggle", () => {
    const { result } = open();
    expect(result.current.expanded).toBe(true);
    act(() => result.current.toggle());
    expect(result.current.expanded).toBe(false);
  });

  it("never uses the browser Fullscreen API", () => {
    const { result } = open();
    act(() => result.current.toggle());
    expect(requestFullscreen).not.toHaveBeenCalled();
  });

  it("collapses on Escape", () => {
    const { result } = open();
    act(() => escape());
    expect(result.current.expanded).toBe(false);
  });

  describe("Escape while expanded", () => {
    it("is ignored while an expanded control inside the room is open", () => {
      const room = document.createElement("div");
      room.className = "room-expanded";
      room.innerHTML = '<button aria-expanded="true">Mẫu</button>';
      document.body.append(room);
      const { result } = open();
      act(() => escape());
      expect(result.current.expanded).toBe(true);
    });

    it("is ignored while a dialog is open inside the room", () => {
      const room = document.createElement("div");
      room.className = "room-expanded";
      room.innerHTML = '<div role="dialog"></div>';
      document.body.append(room);
      const { result } = open();
      act(() => escape());
      expect(result.current.expanded).toBe(true);
    });

    it("is ignored when another handler already prevented it", () => {
      const { result } = open();
      const stop = (event: KeyboardEvent) => event.preventDefault();
      window.addEventListener("keydown", stop, true);
      act(() => escape());
      window.removeEventListener("keydown", stop, true);
      expect(result.current.expanded).toBe(true);
    });
  });
});
