import { useCallback, useEffect, useState } from "react";

/**
 * Focus layout for the game room ("Toàn màn hình").
 *
 * This is a CSS layout (`.room-expanded` in index.css) that hides the app chrome and gives the
 * board a full-height square; it does NOT use the browser Fullscreen API, so the browser UI
 * stays and Escape keeps reaching room dialogs and the piece picker first.
 */
export function useRoomFullscreen() {
  const [expanded, setExpanded] = useState(false);

  const toggle = useCallback(() => setExpanded((value) => !value), []);

  useEffect(() => {
    if (!expanded) return;
    function keyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // The visible dialog or loadout picker owns the first Escape (a plain disclosure such as
      // the chat's collapse button, marked `data-escape-passthrough`, does not).
      if (
        document.querySelector(
          '.room-expanded [role="dialog"], .room-expanded [aria-expanded="true"]:not([data-escape-passthrough])',
        )
      )
        return;
      setExpanded(false);
    }
    window.addEventListener("keydown", keyDown);
    return () => window.removeEventListener("keydown", keyDown);
  }, [expanded]);

  return { expanded, toggle };
}
