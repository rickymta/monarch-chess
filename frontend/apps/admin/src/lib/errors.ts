import { Code, ConnectError } from "@connectrpc/connect";

const FALLBACK = "Đã có lỗi, vui lòng thử lại.";

/** Vietnamese user-facing text for an RPC error (the server already answers in Vietnamese). */
export function errorMessage(err: unknown): string {
  if (err instanceof ConnectError) return err.rawMessage || FALLBACK;
  return FALLBACK;
}

export function isUnauthenticated(err: unknown): boolean {
  return err instanceof ConnectError && err.code === Code.Unauthenticated;
}
