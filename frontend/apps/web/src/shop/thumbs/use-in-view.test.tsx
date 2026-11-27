import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useInView } from "./use-in-view";

type Cb = (entries: { isIntersecting: boolean }[]) => void;
let instances: { cb: Cb; disconnect: ReturnType<typeof vi.fn>; margin?: string }[] = [];

class FakeIO {
  disconnect = vi.fn();
  constructor(cb: Cb, opts?: IntersectionObserverInit) {
    instances.push({ cb, disconnect: this.disconnect, margin: opts?.rootMargin });
  }
  observe() {}
}

afterEach(() => {
  instances = [];
  vi.unstubAllGlobals();
});

function Probe() {
  const [ref, inView] = useInView<HTMLDivElement>();
  return (
    <div ref={ref} data-testid="p">
      {String(inView)}
    </div>
  );
}

it("is true at once without IntersectionObserver", () => {
  vi.stubGlobal("IntersectionObserver", undefined);
  render(<Probe />);
  expect(screen.getByTestId("p").textContent).toBe("true");
});

it("turns true on intersection and stays true", () => {
  vi.stubGlobal("IntersectionObserver", FakeIO);
  render(<Probe />);
  expect(screen.getByTestId("p").textContent).toBe("false");
  expect(instances[0]?.margin).toBe("200px");
  act(() => instances[0]?.cb([{ isIntersecting: false }]));
  expect(screen.getByTestId("p").textContent).toBe("false");
  act(() => instances[0]?.cb([{ isIntersecting: true }]));
  expect(screen.getByTestId("p").textContent).toBe("true");
  act(() => instances[0]?.cb([{ isIntersecting: false }]));
  expect(screen.getByTestId("p").textContent).toBe("true");
});
