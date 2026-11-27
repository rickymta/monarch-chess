import { Code, ConnectError } from "@connectrpc/connect";
import { errorMessage } from "@/lib/errors";

const FALLBACK = "Đã có lỗi, vui lòng thử lại.";

it("uses the server's Vietnamese message", () => {
  expect(errorMessage(new ConnectError("Không tìm thấy người dùng.", Code.NotFound))).toBe(
    "Không tìm thấy người dùng.",
  );
});

it("hides transport-level English messages", () => {
  expect(errorMessage(new ConnectError("Failed to fetch", Code.Unavailable))).toBe(FALLBACK);
  expect(errorMessage(new ConnectError("fetch failed", Code.Unknown))).toBe(FALLBACK);
  expect(errorMessage(new ConnectError("aborted", Code.Canceled))).toBe(FALLBACK);
  expect(errorMessage(new Error("boom"))).toBe(FALLBACK);
});
