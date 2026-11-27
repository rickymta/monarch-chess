import type { CatalogItem } from "@monarch/api";
import { CatalogKind } from "@monarch/api";
import { useEffect, useState } from "react";
import { boardThemeUrl, pieceModel, useCatalogManifest } from "@/catalog/assets";
import type { BoardTheme, CatalogManifest } from "@/catalog/types";
import { hasWebGL } from "@/board/use-board-mode";
import { getThumb, putThumb } from "./thumb-cache";
import { THUMB_PX, thumbKey } from "./thumb-key";

export type ThumbStatus = "idle" | "loading" | "ready" | "error" | "unsupported";

/** In-flight or finished work per key, so two cards with the same item render it once. */
const pending = new Map<string, Promise<string>>();

/** For tests. */
export function resetThumbPending(): void {
  pending.clear();
}

interface Target {
  id: string;
  kind: CatalogKind;
}

async function renderBlob(item: Target, manifest: CatalogManifest): Promise<Blob> {
  const renderer = await import("./thumb-renderer");
  if (item.kind === CatalogKind.BOARD) {
    const url = boardThemeUrl(manifest, item.id);
    if (!url) throw new Error("board theme missing");
    const res = await fetch(url);
    if (!res.ok) throw new Error(`board theme: ${res.status}`);
    const theme = (await res.json()) as BoardTheme;
    return renderer.renderBoardThumb({ theme, px: THUMB_PX });
  }
  const model = pieceModel(manifest, item.id);
  if (!model) throw new Error("piece model missing");
  return renderer.renderPiecesThumb({ ...model, px: THUMB_PX });
}

function resolveThumb(key: string, item: Target, manifest: CatalogManifest): Promise<string> {
  let hit = pending.get(key);
  if (!hit) {
    hit = (async () => {
      const cached = await getThumb(key);
      if (cached) return cached;
      return putThumb(key, await renderBlob(item, manifest));
    })();
    // Failures are not kept, so a later mount can retry.
    hit.catch(() => pending.delete(key));
    pending.set(key, hit);
  }
  return hit;
}

interface Result {
  key: string;
  url?: string;
  status: "ready" | "error";
}

/** Rendered 3D thumbnail of a 3D piece set or a board. Nothing happens until `enabled`. */
export function useThumbnail(
  item: CatalogItem,
  enabled: boolean,
): { url?: string; status: ThumbStatus } {
  const { data: manifest, isError } = useCatalogManifest();
  const { id, kind } = item;
  const supportedKind = kind === CatalogKind.PIECES_3D || kind === CatalogKind.BOARD;
  const entry = manifest?.[id];
  const key = entry ? thumbKey(id, entry.version, THUMB_PX) : undefined;
  const [result, setResult] = useState<Result>();

  useEffect(() => {
    if (!enabled || !supportedKind || !manifest || !key || !hasWebGL()) return;
    let alive = true;
    resolveThumb(key, { id, kind }, manifest).then(
      (url) => alive && setResult({ key, url, status: "ready" }),
      () => alive && setResult({ key, status: "error" }),
    );
    return () => {
      alive = false;
    };
  }, [enabled, supportedKind, manifest, key, id, kind]);

  if (!supportedKind) return { status: "idle" };
  if (!hasWebGL()) return { status: "unsupported" };
  if (isError) return { status: "error" };
  if (result && result.key === key) return { url: result.url, status: result.status };
  return { status: enabled && key ? "loading" : "idle" };
}
