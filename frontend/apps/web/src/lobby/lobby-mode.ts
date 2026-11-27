import { useCallback, useState } from "react";
import { hasWebGL } from "@/board/use-board-mode";

export type LobbyMode = "2d" | "3d";

const STORAGE_KEY = "monarch.lobbyMode";

function readStored(): LobbyMode | undefined {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return v === "2d" || v === "3d" ? v : undefined;
  } catch {
    return undefined;
  }
}

function writeStored(mode: LobbyMode) {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Storage may be blocked (private mode); the choice then lasts for this page only.
  }
}

function matches(query: string): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(query).matches;
}

/** The mode used when nothing is stored: 3D only with WebGL, a wide screen and normal motion. */
export function defaultLobbyMode(env: {
  webgl: boolean;
  wide: boolean;
  reducedMotion: boolean;
}): LobbyMode {
  return env.webgl && env.wide && !env.reducedMotion ? "3d" : "2d";
}

/** 2D/3D lobby choice per device. Without WebGL the mode is always "2d" and the switch is hidden. */
export function useLobbyMode(): { mode: LobbyMode; setMode(m: LobbyMode): void; webgl: boolean } {
  const webgl = hasWebGL();
  const [choice, setChoice] = useState<LobbyMode>(
    () =>
      readStored() ??
      defaultLobbyMode({
        webgl,
        wide: matches("(min-width: 768px)"),
        reducedMotion: matches("(prefers-reduced-motion: reduce)"),
      }),
  );
  const setMode = useCallback((m: LobbyMode) => {
    setChoice(m);
    writeStored(m);
  }, []);
  return { mode: webgl ? choice : "2d", setMode, webgl };
}
