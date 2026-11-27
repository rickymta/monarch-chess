let offset = 0;

/** Records the latest server-vs-local clock difference from a server timestamp. */
export function recordServerTime(serverMs: number, receivedAtMs: number = Date.now()): void {
  offset = serverMs - receivedAtMs;
}

/** Current time on the server's clock, in epoch milliseconds. */
export function serverNow(): number {
  return Date.now() + offset;
}
