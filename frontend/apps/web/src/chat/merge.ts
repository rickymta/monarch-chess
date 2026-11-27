import type { ChatMessage } from "@monarch/api";

export const MAX_MESSAGES = 200;

/** `base` then `extra`, deduped by id (first wins), minus `removed`, newest `MAX_MESSAGES` kept. */
export function mergeMessages(
  base: readonly ChatMessage[],
  extra: readonly ChatMessage[],
  removed: ReadonlySet<string>,
): ChatMessage[] {
  const seen = new Set<string>();
  const out: ChatMessage[] = [];
  for (const m of [...base, ...extra]) {
    if (seen.has(m.id) || removed.has(m.id)) continue;
    seen.add(m.id);
    out.push(m);
  }
  return out.length > MAX_MESSAGES ? out.slice(out.length - MAX_MESSAGES) : out;
}
