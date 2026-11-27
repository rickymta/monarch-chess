/** True for ASCII control characters (C0 and DEL), which browsers strip or rewrite in URLs. */
function hasControlChar(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return true;
  }
  return false;
}

/** Returns `raw` only when it is a same-origin path; otherwise "/". Prevents open redirects. */
export function safeNext(raw: unknown): string {
  if (typeof raw !== "string" || !raw.startsWith("/")) return "/";
  // Browsers treat "\" like "/" and drop tabs/newlines, so "/\evil.com" or "/\t/evil.com"
  // would become protocol-relative.
  if (raw.includes("\\") || hasControlChar(raw)) return "/";
  try {
    if (new URL(raw, location.origin).origin !== location.origin) return "/";
  } catch {
    return "/";
  }
  return raw;
}
