import { recordServerTime, serverNow } from "./clock-offset";

afterEach(() => vi.useRealTimers());

it("RF4 applies the latest sample as an offset to the local clock", () => {
  vi.useFakeTimers();
  vi.setSystemTime(950_000);
  recordServerTime(1_000_000, 940_000);
  expect(serverNow()).toBe(1_010_000);
  recordServerTime(2_000_000, 950_000);
  expect(serverNow()).toBe(2_000_000);
});
