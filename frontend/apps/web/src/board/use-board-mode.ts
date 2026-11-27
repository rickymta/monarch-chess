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
      webglCache = !!(canvas.getContext("webgl2") || canvas.getContext("webgl"));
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

/** 2D/3D choice per device. Without WebGL the mode is always "2d" and the switch is hidden. */
export function useBoardMode(): { mode: BoardMode; setMode(m: BoardMode): void; webgl: boolean } {
  const webgl = hasWebGL();
  const [choice, setChoice] = useState<BoardMode>(() => readStored() ?? (isWide() ? "3d" : "2d"));
  const setMode = useCallback((m: BoardMode) => {
    setChoice(m);
    writeStored(m);
  }, []);
  return { mode: webgl ? choice : "2d", setMode, webgl };
}
