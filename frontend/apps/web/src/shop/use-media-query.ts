import { useCallback, useSyncExternalStore } from "react";

/** Live `matchMedia` result; false where `matchMedia` does not exist (SSR, old test envs). */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (notify: () => void) => {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
        return () => {};
      }
      const list = window.matchMedia(query);
      list.addEventListener?.("change", notify);
      return () => list.removeEventListener?.("change", notify);
    },
    [query],
  );
  const get = () =>
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    !!window.matchMedia(query)?.matches;
  return useSyncExternalStore(subscribe, get, () => false);
}
