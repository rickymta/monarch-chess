import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { CATALOG_PREFIX } from "./manifest";
import type { BoardTheme, CatalogManifest, ManifestEntry, PieceCode } from "./types";

export { buildManifest, CATALOG_PREFIX, toUrl } from "./manifest";

export function useCatalogManifest() {
  return useQuery({
    queryKey: ["catalog-manifest"],
    queryFn: async (): Promise<CatalogManifest> => {
      const res = await fetch(`${CATALOG_PREFIX}manifest.json`);
      if (!res.ok) throw new Error(`catalog manifest: ${res.status}`);
      return (await res.json()) as CatalogManifest;
    },
    staleTime: Infinity,
  });
}

/** Entry for `id` of the given kind, falling back to that kind's default item. */
function resolve(m: CatalogManifest, kind: ManifestEntry["kind"], id: string) {
  const hit = m[id];
  if (hit && hit.kind === kind) return hit;
  return Object.values(m).find((e) => e.kind === kind && e.isDefault);
}

export function pieceImageUrl(
  m: CatalogManifest,
  setId: string,
  code: PieceCode,
): string | undefined {
  return resolve(m, "pieces2d", setId)?.files[code];
}

export function pieceModel(
  m: CatalogManifest,
  setId: string,
): { url: string; nodes: Record<PieceCode, string> } | undefined {
  const e = resolve(m, "pieces3d", setId);
  if (!e?.nodes || !e.files.model) return undefined;
  return { url: e.files.model, nodes: e.nodes };
}

export function boardThemeUrl(m: CatalogManifest, boardId: string): string | undefined {
  return resolve(m, "board", boardId)?.files.theme;
}

/**
 * Mirrors `assets/boards/royal/v1/theme.json`, the seeded default board. Used when no theme
 * can be loaded, so a missing manifest or theme file never keeps a player from the board.
 */
export const FALLBACK_BOARD_THEME: BoardTheme = {
  light: "#d0ae79",
  dark: "#6f3841",
  frame: "#472221",
  trim: "#b57c36",
};

/** How long a board may wait for its theme before the fallback is shown instead. */
const THEME_GRACE_MS = 1000;

/** The theme file for `boardId` exactly as loaded; `failed` when it cannot be. */
export function useLoadedBoardTheme(
  boardId: string,
  opts: { keepPrevious?: boolean } = {},
): {
  theme: BoardTheme | undefined;
  failed: boolean;
} {
  const manifest = useCatalogManifest();
  const url = manifest.data ? boardThemeUrl(manifest.data, boardId) : undefined;
  const theme = useQuery({
    queryKey: ["board-theme", url],
    enabled: !!url,
    staleTime: Infinity,
    // A mounted board keeps its last theme while the next one loads instead of remounting.
    placeholderData: opts.keepPrevious ? keepPreviousData : undefined,
    queryFn: async (): Promise<BoardTheme> => {
      const res = await fetch(url!);
      if (!res.ok) throw new Error(`board theme: ${res.status}`);
      return (await res.json()) as BoardTheme;
    },
  });
  const failed = manifest.isError || (!!manifest.data && !url) || theme.isError;
  // An unknown board id has no url: never show a previous board placeholder for it.
  return { theme: url ? theme.data : undefined, failed };
}

/**
 * Theme for a playable board: the loaded one, or the fallback on error, an unknown id or a
 * slow load. Undefined only during the first moment of loading.
 */
export function useBoardTheme(boardId: string): BoardTheme | undefined {
  const { theme, failed } = useLoadedBoardTheme(boardId, { keepPrevious: true });
  const waiting = !theme && !failed;
  const [waitedOut, setWaitedOut] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setWaitedOut(true), THEME_GRACE_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  if (theme) return theme;
  return failed || waitedOut ? FALLBACK_BOARD_THEME : undefined;
}
