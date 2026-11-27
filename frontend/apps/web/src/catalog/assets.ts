import { useQuery } from "@tanstack/react-query";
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

export function useBoardTheme(boardId: string): BoardTheme | undefined {
  const { data: manifest } = useCatalogManifest();
  const url = manifest ? boardThemeUrl(manifest, boardId) : undefined;
  const { data } = useQuery({
    queryKey: ["board-theme", url],
    enabled: !!url,
    staleTime: Infinity,
    queryFn: async (): Promise<BoardTheme> => {
      const res = await fetch(url!);
      if (!res.ok) throw new Error(`board theme: ${res.status}`);
      return (await res.json()) as BoardTheme;
    },
  });
  return data;
}
