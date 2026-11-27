import { Code, ConnectError } from "@connectrpc/connect";

const fallbacks: Partial<Record<Code, string>> = {
  [Code.Unauthenticated]: "Bạn cần đăng nhập",
  [Code.PermissionDenied]: "Bạn không có quyền làm việc này",
  [Code.ResourceExhausted]: "Thao tác quá nhanh, thử lại sau",
};

/** Vietnamese user-facing text for an RPC error: server message first, then by code. */
export function errorMessage(err: unknown): string {
  if (err instanceof ConnectError) {
    return err.rawMessage || fallbacks[err.code] || "Có lỗi xảy ra, thử lại sau";
  }
  return "Có lỗi xảy ra, thử lại sau";
}

/** Backend message for joining your own room (same status code as "already in a game"). */
export const MSG_OWN_ROOM = "Bạn không thể vào phòng của chính mình.";
