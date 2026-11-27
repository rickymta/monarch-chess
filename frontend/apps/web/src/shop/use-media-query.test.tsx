import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useMediaQuery } from "./use-media-query";

afterEach(() => vi.unstubAllGlobals());

it("is false without matchMedia", () => {
  vi.stubGlobal("matchMedia", undefined);
  const { result } = renderHook(() => useMediaQuery("(min-width: 1024px)"));
  expect(result.current).toBe(false);
});

it("follows the media query list", () => {
  let matches = true;
  let notify = () => {};
  vi.stubGlobal("matchMedia", () => ({
    get matches() {
      return matches;
    },
    addEventListener: (_: string, cb: () => void) => {
      notify = cb;
    },
    removeEventListener: () => {},
  }));
  const { result } = renderHook(() => useMediaQuery("(min-width: 1024px)"));
  expect(result.current).toBe(true);
  matches = false;
  act(() => notify());
  expect(result.current).toBe(false);
});
