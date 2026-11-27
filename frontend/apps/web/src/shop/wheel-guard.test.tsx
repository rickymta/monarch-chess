import { act, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BUTTON_STEP, useWheelGuard, ZOOM_STEP, ZoomHint, zoomCanvas } from "./wheel-guard";

const inner = vi.fn();

function Host() {
  const ref = useRef<HTMLDivElement>(null);
  const { hint } = useWheelGuard(ref);
  return (
    <div ref={ref} data-testid="root">
      <canvas data-testid="canvas" onWheel={inner} />
      <ZoomHint show={hint} />
    </div>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  inner.mockClear();
});
afterEach(() => vi.useRealTimers());

it("blocks plain wheel events from the canvas and shows the hint briefly", () => {
  render(<Host />);
  fireEvent.wheel(screen.getByTestId("canvas"), { deltaY: 100 });
  expect(inner).not.toHaveBeenCalled();
  expect(screen.getByText(/Giữ Ctrl/)).toBeInTheDocument();
  act(() => {
    vi.advanceTimersByTime(1600);
  });
  expect(screen.queryByText(/Giữ Ctrl/)).toBeNull();
});

it("lets Ctrl and Cmd wheel events through", () => {
  render(<Host />);
  fireEvent.wheel(screen.getByTestId("canvas"), { deltaY: 4, ctrlKey: true });
  fireEvent.wheel(screen.getByTestId("canvas"), { deltaY: 100, metaKey: true });
  expect(inner).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(/Giữ Ctrl/)).toBeNull();
});

it("turns a Ctrl + mouse-wheel notch into one small zoom step", () => {
  render(<Host />);
  const canvas = screen.getByTestId("canvas");
  const seen: WheelEvent[] = [];
  canvas.addEventListener("wheel", (e) => seen.push(e));
  const notch = new WheelEvent("wheel", {
    deltaY: 100,
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  canvas.dispatchEvent(notch);
  // Firefox reports lines.
  canvas.dispatchEvent(
    new WheelEvent("wheel", {
      deltaY: -3,
      deltaMode: 1,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  expect(notch.defaultPrevented).toBe(true);
  expect(seen.map((e) => [e.deltaY, e.deltaMode, e.ctrlKey])).toEqual([
    [ZOOM_STEP, 0, true],
    [-ZOOM_STEP, 0, true],
  ]);
});

it("zoomCanvas sends a Ctrl wheel event to the canvas", () => {
  render(<Host />);
  const seen: WheelEvent[] = [];
  screen.getByTestId("canvas").addEventListener("wheel", (e) => seen.push(e));
  zoomCanvas(screen.getByTestId("root"), "in");
  zoomCanvas(screen.getByTestId("root"), "out");
  expect(seen.map((e) => [e.deltaY, e.ctrlKey])).toEqual([
    [-BUTTON_STEP, true],
    [BUTTON_STEP, true],
  ]);
});
