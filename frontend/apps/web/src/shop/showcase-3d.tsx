import { useEffect, useRef, useState } from "react";
import { pieceModel, useCatalogManifest } from "@/catalog/assets";
import { PIECE_CODES } from "@/catalog/types";
import { buildTemplates, loadModel } from "@/board/three/pieces";
import { ShowcaseScene } from "./three/showcase-scene";

type LoadState = "loading" | "ready" | "error";

interface Props {
  setId: string;
  autoRotate: boolean;
  className?: string;
}

/**
 * Pedestal showcase of one 3D piece set. Fills its positioned parent. Loaded with React.lazy by
 * the shop so three.js stays out of the entry chunk.
 */
export default function Showcase3D({ setId, autoRotate, className }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<ShowcaseScene>();
  const [load, setLoad] = useState<LoadState>("loading");
  const { data: manifest, isError: manifestError } = useCatalogManifest();

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const s = new ShowcaseScene(box);
    const ro = new ResizeObserver(([entry]) => {
      if (entry) s.resize(entry.contentRect.width, entry.contentRect.height);
    });
    ro.observe(box);
    s.resize(box.clientWidth, box.clientHeight);
    setScene(s);
    return () => {
      ro.disconnect();
      s.dispose();
      setScene(undefined);
    };
  }, []);

  useEffect(() => {
    if (!scene || !manifest) return;
    const model = pieceModel(manifest, setId);
    if (!model) {
      setLoad("error");
      return;
    }
    let alive = true;
    setLoad("loading");
    loadModel(model.url)
      .then((gltf) => {
        if (!alive) return;
        const set = buildTemplates(gltf, model.nodes, PIECE_CODES);
        if (set.missing.length > 0) {
          for (const m of set.resources.materials) m.dispose();
          throw new Error(`missing piece nodes: ${set.missing.join()}`);
        }
        scene.setPieceSet(set);
        setLoad("ready");
      })
      .catch(() => {
        if (alive) setLoad("error");
      });
    return () => {
      alive = false;
    };
  }, [scene, manifest, setId]);

  useEffect(() => {
    scene?.setAutoRotate(autoRotate);
  }, [scene, autoRotate]);

  const failed = load === "error" || manifestError;
  return (
    <div className={`absolute inset-0 ${className ?? ""}`}>
      <div ref={boxRef} role="img" aria-label="Trưng bày bộ quân 3D" className="absolute inset-0" />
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
