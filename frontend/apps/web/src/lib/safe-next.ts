/** Returns `raw` only when it is a same-origin path; otherwise "/". Prevents open redirects. */
export function safeNext(raw: unknown): string {
  if (typeof raw === "string" && raw.startsWith("/") && !raw.startsWith("//")) return raw;
  return "/";
}
