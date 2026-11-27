import { formatDateTime } from "./format";

it("formats date-time as dd/mm/yyyy hh:mm:ss in Ho Chi Minh time", () => {
  expect(formatDateTime(new Date("2026-11-27T09:49:49Z"))).toBe("27/11/2026 16:49:49");
  expect(formatDateTime(new Date("2026-01-05T17:00:05Z"))).toBe("06/01/2026 00:00:05");
  expect(formatDateTime(undefined)).toBe("—");
});
