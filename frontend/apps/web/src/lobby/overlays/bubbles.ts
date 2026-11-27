export const BUBBLE_MAX_CHARS = 80;
export const BUBBLE_TTL_MS = 6000;

/** `chatFrame` is the sender's chat frame id when the message was sent (empty = default). */
export type Bubble = { text: string; expiresAt: number; chatFrame?: string };

/** Short form shown over a head: cut at `BUBBLE_MAX_CHARS` code points with an ellipsis. */
export function truncateBubble(text: string): string {
  const chars = Array.from(text);
  return chars.length > BUBBLE_MAX_CHARS ? chars.slice(0, BUBBLE_MAX_CHARS).join("") + "…" : text;
}

/**
 * Speech bubbles keyed by user id. A new message replaces the current one; a bubble is
 * visible until `expiresAt` (readers compare with the clock, see `useBubble`). Snapshots are
 * stable objects, so `get` suits `useSyncExternalStore`.
 */
export function createBubbleStore() {
  const bubbles = new Map<string, Bubble>();
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const l of [...listeners]) l();
  };
  return {
    push(userId: string, text: string, now: number = Date.now(), chatFrame?: string) {
      for (const [id, b] of bubbles) if (b.expiresAt <= now) bubbles.delete(id);
      bubbles.set(userId, {
        text: truncateBubble(text),
        expiresAt: now + BUBBLE_TTL_MS,
        chatFrame,
      });
      emit();
    },
    /** The latest bubble of `userId` (it may already have expired: check `expiresAt`). */
    get: (userId: string): Bubble | undefined => bubbles.get(userId),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    reset() {
      bubbles.clear();
      emit();
    },
  };
}

export const lobbyBubbles = createBubbleStore();
/** For tests. */
export const resetLobbyBubbles = () => lobbyBubbles.reset();
