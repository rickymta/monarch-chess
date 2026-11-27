import { existsSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, extname, isAbsolute, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { buildManifest } from "./src/catalog/manifest.ts";
import type { SeedItem } from "./src/catalog/types.ts";

const PREFIX = "/catalog-assets/";
const CATALOG_JSON = "backend-go/db/assetseed/catalog.json";

const CONTENT_TYPES: Record<string, string> = {
  ".glb": "model/gltf-binary",
  ".webp": "image/webp",
  ".json": "application/json",
};

/** Resolve a request path (relative to /catalog-assets/) to a file under `<repoRoot>/assets`, or undefined. */
export function resolveAssetFile(repoRoot: string, requestPath: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return undefined;
  }
  if (decoded.includes("\0") || isAbsolute(decoded) || decoded.startsWith("/")) return undefined;
  if (decoded.split(/[\\/]/).includes("..")) return undefined;
  const assetsDir = resolve(repoRoot, "assets");
  const file = resolve(assetsDir, decoded);
  if (!file.startsWith(assetsDir + sep)) return undefined;
  return file;
}

function loadCatalog(repoRoot: string): SeedItem[] {
  const file = resolve(repoRoot, CATALOG_JSON);
  if (!existsSync(file)) throw new Error(`catalog-assets: seed catalog not found at ${file}`);
  return JSON.parse(readFileSync(file, "utf8")) as SeedItem[];
}

/** Every `assets/...` path referenced by the seed catalog. */
function referencedPaths(catalog: SeedItem[]): string[] {
  const paths = new Set<string>();
  for (const item of catalog) {
    if (item.manifest.path) paths.add(item.manifest.path);
    for (const p of Object.values(item.manifest.images ?? {})) paths.add(p);
  }
  return [...paths];
}

export function catalogAssets(opts: { repoRoot?: string } = {}): Plugin {
  const repoRoot = opts.repoRoot ?? resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

  return {
    name: "monarch-catalog-assets",
    configureServer(server) {
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next) => {
        if (req.method !== "GET" || !req.url?.startsWith(PREFIX)) return next();
        const rel = req.url.slice(PREFIX.length).split("?")[0]!;
        if (rel === "manifest.json") {
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(buildManifest(loadCatalog(repoRoot))));
          return;
        }
        const file = resolveAssetFile(repoRoot, rel);
        const type = file ? CONTENT_TYPES[extname(file).toLowerCase()] : undefined;
        if (!file || !type || !existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404;
          res.end("Not found");
          return;
        }
        res.setHeader("Content-Type", type);
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      const catalog = loadCatalog(repoRoot);
      for (const p of referencedPaths(catalog)) {
        const rel = p.replace(/^assets\//, "");
        const file = resolveAssetFile(repoRoot, rel);
        if (!file || !existsSync(file)) {
          this.error(`catalog asset missing: ${p} (expected at ${resolve(repoRoot, p)})`);
          return;
        }
        this.emitFile({
          type: "asset",
          fileName: `catalog-assets/${rel}`,
          source: readFileSync(file),
        });
      }
      this.emitFile({
        type: "asset",
        fileName: "catalog-assets/manifest.json",
        source: JSON.stringify(buildManifest(catalog)),
      });
    },
  };
}
