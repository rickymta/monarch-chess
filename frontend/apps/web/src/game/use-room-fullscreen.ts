import { useCallback, useEffect, useRef, useState } from "react";

/** Fullscreen the document so room dialogs and the app's live toasts share its top layer. */
export function useRoomFullscreen() {
  const [expanded, setExpanded] = useState(false);
  const wanted = useRef(false);
  const ownsNative = useRef(false);

  const leave = useCallback(() => {
    wanted.current = false;
    setExpanded(false);
    if (ownsNative.current && document.fullscreenElement === document.documentElement) {
      void document.exitFullscreen().catch(() => {
        // A browser may reject exit while its native transition is still running.
        if (document.fullscreenElement === document.documentElement) {
          wanted.current = true;
          setExpanded(true);
        }
      });
    }
  }, []);

  function toggle() {
    if (wanted.current) {
      leave();
      return;
    }
    wanted.current = true;
    setExpanded(true);
    const root = document.documentElement;
    if (document.fullscreenElement || !root.requestFullscreen) return;

    ownsNative.current = true;
    void root.requestFullscreen().then(
      () => {
        if (!wanted.current && document.fullscreenElement === root) {
          void document.exitFullscreen().catch(() => {});
        }
      },
      () => {
        // Embedded browsers and iOS can deny the API. The same room layout fills the viewport.
        ownsNative.current = false;
      },
    );
  }

  useEffect(() => {
    function nativeChanged() {
      if (ownsNative.current && document.fullscreenElement !== document.documentElement) {
        ownsNative.current = false;
        wanted.current = false;
        setExpanded(false);
      }
    }
    document.addEventListener("fullscreenchange", nativeChanged);
    return () => {
      document.removeEventListener("fullscreenchange", nativeChanged);
      wanted.current = false;
      if (ownsNative.current && document.fullscreenElement === document.documentElement) {
        void document.exitFullscreen().catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    if (!expanded) return;
    function keyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // The visible dialog or loadout picker owns the first Escape.
      if (
        document.querySelector(
          '.room-expanded [role="dialog"], .room-expanded [aria-expanded="true"]',
        )
      )
        return;
      leave();
    }
    window.addEventListener("keydown", keyDown);
    return () => window.removeEventListener("keydown", keyDown);
  }, [expanded, leave]);

  return { expanded, toggle };
}
