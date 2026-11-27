import { Code, ConnectError } from "@connectrpc/connect";

const FALLBACK = "Đã có lỗi, vui lòng thử lại.";
const TRANSPORT_CODES = [Code.Unknown, Code.Unavailable, Code.Canceled, Code.DeadlineExceeded];

/** Vietnamese user-facing text for an RPC error (the server already answers in Vietnamese). */
export function errorMessage(err: unknown): string {
  if (err instanceof ConnectError) {
    // Transport failures carry browser English ("Failed to fetch"); only the server's
    // Vietnamese text is fit to show.
    if (TRANSPORT_CODES.includes(err.code) && !/[^\p{ASCII}]/u.test(err.rawMessage))
      return FALLBACK;
    return err.rawMessage || FALLBACK;
  }
  return FALLBACK;
}

export function isUnauthenticated(err: unknown): boolean {
  return err instanceof ConnectError && err.code === Code.Unauthenticated;
}
