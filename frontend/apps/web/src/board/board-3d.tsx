import { useEffect, useRef, useState } from "react";
import { pieceModel, useCatalogManifest } from "@/catalog/assets";
import { BOARD_BOX } from "./board-size";
import { isClick, type PointerSample } from "./three/geometry";
import { BLACK_CODES, buildTemplates, loadModel, mergeSets, WHITE_CODES } from "./three/pieces";
import { BoardScene } from "./three/scene";
import type { BoardViewProps } from "./types";

type LoadState = "loading" | "ready" | "error";

/**
 * three.js board. Takes exactly the 2D board's props; it only renders them and reports square
 * clicks. Loaded with React.lazy so three.js stays out of the entry chunk.
 */
export default function Board3D(props: BoardViewProps) {
  const { pieces, orientation, selected, legalTargets, lastMove, checkSquare, theme } = props;
  const { whiteSet3d, blackSet3d } = props;
  const boxRef = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<BoardScene>();
  const [load, setLoad] = useState<LoadState>("loading");
  const { data: manifest, isError: manifestError } = useCatalogManifest();
  // Latest click handler for the pointer listeners, which are bound once.
  const latest = useRef({ interactive: props.interactive, onSquareClick: props.onSquareClick });
  useEffect(() => {
    latest.current = { interactive: props.interactive, onSquareClick: props.onSquareClick };
  });

  // Renderer lifecycle: create, size, listen; dispose everything on unmount.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const s = new BoardScene(box);
    const canvas = s.canvas;
    let down: (PointerSample & { id: number }) | undefined;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || !e.isPrimary) {
        down = undefined;
        return;
      }
      down = { x: e.clientX, y: e.clientY, t: e.timeStamp, id: e.pointerId };
    };
    const onUp = (e: PointerEvent) => {
      const d = down;
      down = undefined;
      if (!d || d.id !== e.pointerId || e.button !== 0) return;
      if (!isClick(d, { x: e.clientX, y: e.clientY, t: e.timeStamp })) return;
      const sq = s.pick(e.clientX, e.clientY);
      const { interactive, onSquareClick } = latest.current;
      if (sq && interactive) onSquareClick(sq);
    };
    // Hover raycasts at most once per animation frame, using the latest pointer position.
    let hoverAt: { x: number; y: number } | undefined;
    let hoverFrame = 0;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.buttons !== 0 || !latest.current.interactive) {
        hoverAt = undefined;
        s.setHover(undefined);
        return;
      }
      hoverAt = { x: e.clientX, y: e.clientY };
      if (hoverFrame) return;
      hoverFrame = requestAnimationFrame(() => {
        hoverFrame = 0;
        if (hoverAt) s.setHover(s.pick(hoverAt.x, hoverAt.y));
      });
    };
    const onLeave = () => {
      hoverAt = undefined;
      s.setHover(undefined);
    };
    const onCancel = () => {
      down = undefined;
    };
    canvas.addEventListener("pointercancel", onCancel);
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);
    const ro = new ResizeObserver(([entry]) => {
      if (entry) s.resize(entry.contentRect.width, entry.contentRect.height);
    });
    ro.observe(box);
    s.resize(box.clientWidth, box.clientHeight);
    setScene(s);
    return () => {
      cancelAnimationFrame(hoverFrame);
      ro.disconnect();
      canvas.removeEventListener("pointercancel", onCancel);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
      s.dispose();
      setScene(undefined);
    };
  }, []);

  // Piece models for both sides; rebuilt only when the sets change.
  useEffect(() => {
    if (!scene || !manifest) return;
    const white = pieceModel(manifest, whiteSet3d);
    const black = pieceModel(manifest, blackSet3d);
    if (!white || !black) {
      setLoad("error");
      return;
    }
    let alive = true;
    setLoad("loading");
    Promise.all([loadModel(white.url), loadModel(black.url)])
      .then(([w, b]) => {
        if (!alive) return;
        const set = mergeSets(
          buildTemplates(w, white.nodes, WHITE_CODES),
          buildTemplates(b, black.nodes, BLACK_CODES),
        );
        // A set missing any piece would leave invisible pieces; treat it as a load failure.
        if (set.missing.length > 0) throw new Error(`missing piece nodes: ${set.missing.join()}`);
        scene.setTemplates(set);
        setLoad("ready");
      })
      .catch(() => {
        if (alive) setLoad("error");
      });
    return () => {
      alive = false;
    };
  }, [scene, manifest, whiteSet3d, blackSet3d]);

  useEffect(() => {
    scene?.setTheme(theme);
  }, [scene, theme]);

  useEffect(() => {
    scene?.setOrientation(orientation);
  }, [scene, orientation]);

  useEffect(() => {
    scene?.setPieces(pieces);
  }, [scene, pieces]);

  // lastMove is a fresh tuple each render; depend on its squares instead.
  const [lastFrom, lastTo] = lastMove ?? [];
  useEffect(() => {
    scene?.setHighlights({
      selected,
      legalTargets,
      lastMove: lastFrom && lastTo ? [lastFrom, lastTo] : undefined,
      checkSquare,
      occupied: pieces,
    });
  }, [scene, selected, legalTargets, lastFrom, lastTo, checkSquare, pieces]);

  const failed = load === "error" || manifestError;
  return (
    <div
      className={`${BOARD_BOX} relative overflow-hidden rounded-md`}
      style={{
        background:
          "radial-gradient(circle at 50% 40%, var(--color-card) 0%, var(--color-background) 75%)",
      }}
    >
      {/* The canvas goes in here; status messages are siblings so screen readers announce them. */}
      <div ref={boxRef} role="img" aria-label="Bàn cờ 3D" className="absolute inset-0" />
      {failed ? (
        <p
          role="alert"
          className="absolute inset-x-4 top-1/2 -translate-y-1/2 rounded-md bg-background/85 p-3 text-center text-sm text-destructive"
        >
          Không tải được bộ quân 3D
        </p>
      ) : load === "loading" ? (
        <p
          role="status"
          className="pointer-events-none absolute inset-x-0 bottom-3 text-center text-xs text-muted-foreground"
        >
          Đang tải quân cờ 3D…
        </p>
      ) : null}
    </div>
  );
}
