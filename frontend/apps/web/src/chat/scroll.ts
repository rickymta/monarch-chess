/** Whether a scroll box is (nearly) at its bottom. Takes plain numbers so it can be tested. */
export function isNearBottom(
  el: { scrollTop: number; scrollHeight: number; clientHeight: number },
  threshold = 24,
): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= threshold;
}

/** How many messages in `ids` come after `lastSeenId`; 0 when it is unknown (first load). */
export function newAfter(ids: readonly string[], lastSeenId: string | undefined): number {
  if (lastSeenId === undefined) return 0;
  const i = ids.lastIndexOf(lastSeenId);
  return i < 0 ? 0 : ids.length - 1 - i;
}
