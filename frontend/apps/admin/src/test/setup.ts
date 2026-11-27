import "@testing-library/jest-dom/vitest";

// Recharts' ResponsiveContainer needs ResizeObserver, absent in jsdom.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// jsdom does not implement scrolling; TanStack Router's scroll reset calls it on navigation.
window.scrollTo = () => {};

// The admin socket opens a WebSocket for live stats; tests that care replace it with a fake.
class IdleWebSocket {
  onopen: (() => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: (() => void) | null = null;
  close() {}
}
// Unconditional: Node and jsdom both ship a real WebSocket that must never open in tests.
globalThis.WebSocket = IdleWebSocket as unknown as typeof WebSocket;
