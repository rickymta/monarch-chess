import { renderHook } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { defaultLobbyMode, useLobbyMode } from "./lobby-mode";

beforeEach(() => window.localStorage.clear());

it("defaults to 3D only with WebGL, a wide screen and normal motion", () => {
  expect(defaultLobbyMode({ webgl: true, wide: true, reducedMotion: false })).toBe("3d");
  expect(defaultLobbyMode({ webgl: false, wide: true, reducedMotion: false })).toBe("2d");
  expect(defaultLobbyMode({ webgl: true, wide: false, reducedMotion: false })).toBe("2d");
  expect(defaultLobbyMode({ webgl: true, wide: true, reducedMotion: true })).toBe("2d");
});

it("is always 2D without WebGL, even when 3D is stored", () => {
  window.localStorage.setItem("monarch.lobbyMode", "3d");
  const { result } = renderHook(() => useLobbyMode());
  expect(result.current.webgl).toBe(false);
  expect(result.current.mode).toBe("2d");
});

it("stores the choice", () => {
  const { result } = renderHook(() => useLobbyMode());
  result.current.setMode("3d");
  expect(window.localStorage.getItem("monarch.lobbyMode")).toBe("3d");
});
