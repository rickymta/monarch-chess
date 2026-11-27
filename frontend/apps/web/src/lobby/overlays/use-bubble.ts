import { useEffect, useState, useSyncExternalStore } from "react";
import { lobbyBubbles, type Bubble } from "./bubbles";

/** The live bubble of `userId`, or undefined; re-renders to hide it when it expires. */
export function useBubble(userId: string): Bubble | undefined {
  const bubble: Bubble | undefined = useSyncExternalStore(lobbyBubbles.subscribe, () =>
    lobbyBubbles.get(userId),
  );
  const [, tick] = useState(0);
  const expiresAt = bubble?.expiresAt;
  useEffect(() => {
    if (expiresAt === undefined) return;
    const left = expiresAt - Date.now();
    if (left <= 0) return;
    const t = setTimeout(() => tick((n) => n + 1), left);
    return () => clearTimeout(t);
  }, [expiresAt]);
  return bubble && bubble.expiresAt > Date.now() ? bubble : undefined;
}
