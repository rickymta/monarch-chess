import { useCallback, useState } from "react";

export type BoardMode = "2d" | "3d";

const STORAGE_KEY = "monarch.boardMode";

let webglCache: boolean | undefined;

/** Whether this page can create a WebGL context. Probed once per page load. */
export function hasWebGL(): boolean {
  if (webglCache !== undefined) return webglCache;
  webglCache = false;
  try {
    // jsdom has neither WebGL nor a usable canvas; bail out before it logs "not implemented".
    if (typeof window !== "undefined" && typeof window.WebGLRenderingContext !== "undefined") {
      const canvas = document.createElement("canvas");
      const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
      webglCache = !!gl;
      try {
        // Give the probe context back right away; browsers cap live WebGL contexts.
        gl?.getExtension("WEBGL_lose_context")?.loseContext();
      } catch {
        // Releasing is best effort; the probe result stands.
      }
    }
  } catch {
    webglCache = false;
  }
  return webglCache;
}

function readStored(): BoardMode | undefined {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return v === "2d" || v === "3d" ? v : undefined;
  } catch {
    return undefined;
  }
}

function writeStored(mode: BoardMode) {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Storage may be blocked (private mode); the choice then lasts for this page only.
  }
}

function isWide(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(min-width: 768px)").matches;
}

function defaultMode(): BoardMode {
  return readStored() ?? (isWide() ? "3d" : "2d");
}

/**
 * Like `useBoardMode` but the choice lives in component state only: it starts from `initial`
 * (else the stored/device default) and never writes the stored preference. For previews.
 */
export function useLocalBoardMode(initial?: BoardMode): {
  mode: BoardMode;
  setMode(m: BoardMode): void;
  webgl: boolean;
} {
  const webgl = hasWebGL();
  const [choice, setMode] = useState<BoardMode>(() => initial ?? defaultMode());
  return { mode: webgl ? choice : "2d", setMode, webgl };
}

/** 2D/3D choice per device. Without WebGL the mode is always "2d" and the switch is hidden. */
export function useBoardMode(): { mode: BoardMode; setMode(m: BoardMode): void; webgl: boolean } {
  const webgl = hasWebGL();
  const [choice, setChoice] = useState<BoardMode>(defaultMode);
  const setMode = useCallback((m: BoardMode) => {
    setChoice(m);
    writeStored(m);
  }, []);
  return { mode: webgl ? choice : "2d", setMode, webgl };
}
