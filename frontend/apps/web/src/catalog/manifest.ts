// React-free on purpose: the Vite catalog plugin imports this at config time.
import type { CatalogManifest, ManifestEntry, SeedItem } from "./types.ts";

export const CATALOG_PREFIX = "/catalog-assets/";

export function toUrl(seedPath: string): string {
  return seedPath.startsWith("assets/")
    ? CATALOG_PREFIX + seedPath.slice("assets/".length)
    : seedPath;
}

/** Pure transform of the seed catalog into the manifest served at /catalog-assets/manifest.json. */
export function buildManifest(catalog: SeedItem[]): CatalogManifest {
  const out: CatalogManifest = {};
  for (const item of catalog) {
    const base = {
      version: item.version,
      format: item.format,
      isDefault: item.is_default === true,
    };
    let entry: ManifestEntry;
    if (item.kind === "pieces3d") {
      entry = {
        kind: "pieces3d",
        ...base,
        files: { model: toUrl(item.manifest.path ?? "") },
        nodes: item.manifest.nodes,
      };
    } else if (item.kind === "pieces2d") {
      const files: Record<string, string> = {};
      for (const [code, p] of Object.entries(item.manifest.images ?? {})) files[code] = toUrl(p);
      entry = { kind: "pieces2d", ...base, files };
    } else {
      entry = { kind: "board", ...base, files: { theme: toUrl(item.manifest.path ?? "") } };
    }
    out[item.id] = entry;
  }
  return out;
}
