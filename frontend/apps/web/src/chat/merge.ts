import type { ChatMessage } from "@monarch/api";

export const MAX_MESSAGES = 200;

const when = (m: ChatMessage) =>
  m.createdAt ? Number(m.createdAt.seconds) * 1000 + m.createdAt.nanos / 1e6 : 0;

/** Oldest first: by time, then by id (UUIDv7 ids are time-ordered, so this is stable). */
export function compareMessages(a: ChatMessage, b: ChatMessage): number {
  return when(a) - when(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Union of `lists`, deduped by id (first wins), minus `removed`, sorted, newest `MAX_MESSAGES` kept. */
export function mergeMessages(
  removed: ReadonlySet<string>,
  ...lists: readonly (readonly ChatMessage[])[]
): ChatMessage[] {
  const seen = new Set<string>();
  const out: ChatMessage[] = [];
  for (const list of lists) {
    for (const m of list) {
      if (seen.has(m.id) || removed.has(m.id)) continue;
      seen.add(m.id);
      out.push(m);
    }
  }
  out.sort(compareMessages);
  return out.length > MAX_MESSAGES ? out.slice(out.length - MAX_MESSAGES) : out;
}
