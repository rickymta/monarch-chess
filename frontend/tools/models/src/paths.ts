import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const TOOL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const CACHE_DIR = resolve(TOOL_DIR, ".cache");
export const WEB_DIR = resolve(TOOL_DIR, "../../apps/web");
export const OUT_DIR = resolve(WEB_DIR, "public/models/characters");

/** Extracted source folders inside the cache (zip layout of the free Quaternius packs). */
export const UBC_DIR = resolve(CACHE_DIR, "ubc/Universal Base Characters[Standard]");
export const UAL_DIR = resolve(CACHE_DIR, "ual/Universal Animation Library[Standard]");
