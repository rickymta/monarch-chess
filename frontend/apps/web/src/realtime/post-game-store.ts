import { useSyncExternalStore } from "react";
import type { RankTier } from "@monarch/api";

export type PostGame = {
  whiteRatingDelta?: number;
  blackRatingDelta?: number;
  pointsAwarded?: bigint;
  xpGained?: bigint;
  level?: number;
  levelUp?: boolean;
  rankDelta?: number;
  tier?: RankTier;
  division?: number;
  grantedItemIds?: string[];
};

const STORAGE_KEY = "monarch.postgame";

// bigint is not JSON-serialisable, so it is tagged on the way out.
const replacer = (_k: string, v: unknown) => (typeof v === "bigint" ? { $big: v.toString() } : v);
const reviver = (_k: string, v: unknown) =>
  v && typeof v === "object" && "$big" in v ? BigInt((v as { $big: string }).$big) : v;

let entries: Map<string, PostGame> | undefined;
const listeners = new Set<() => void>();

function load(): Map<string, PostGame> {
  if (entries) return entries;
  entries = new Map();
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (raw) {
      for (const [id, v] of Object.entries(JSON.parse(raw, reviver) as Record<string, PostGame>)) {
        entries.set(id, v);
      }
    }
  } catch {
    // Storage unavailable or corrupt: start empty.
  }
  return entries;
}

function persist() {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(load()), replacer));
  } catch {
    // Best effort only.
  }
}

export const postGameStore = {
  put(gameId: string, data: Partial<PostGame>): void {
    const map = load();
    map.set(gameId, { ...map.get(gameId), ...data });
    persist();
    listeners.forEach((l) => l());
  },
  get(gameId: string): PostGame | undefined {
    return load().get(gameId);
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Test helper: forget everything, in memory and in storage. */
  reset(): void {
    entries = new Map();
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
    listeners.forEach((l) => l());
  },
};

export function usePostGame(gameId: string): PostGame | undefined {
  return useSyncExternalStore(postGameStore.subscribe, () => postGameStore.get(gameId));
}
