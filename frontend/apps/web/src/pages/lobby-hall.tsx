import { useEffect, useRef, useState } from "react";
import { hasWebGL } from "@/board/use-board-mode";
import { pieceModel, useCatalogManifest } from "@/catalog/assets";
import "./lobby.css";

export function LobbyHall({ pieceSet }: { pieceSet?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const { data: manifest } = useCatalogManifest();
  useEffect(() => {
    const container = host.current;
    if (!container || !manifest || !hasWebGL()) return;
    const model = pieceModel(manifest, pieceSet || "regalia");
    if (!model) return;
    let active = true;
    let dispose: (() => void) | undefined;
    setReady(false);
    void import("./lobby-scene")
      .then(async ({ mountHall }) => {
        if (!active) return;
        const stop = await mountHall(container, model);
        if (!active) stop();
        else {
          dispose = stop;
          setReady(true);
        }
      })
      .catch(() => {
        if (active) setReady(false);
      });
    return () => {
      active = false;
      dispose?.();
    };
  }, [manifest, pieceSet]);
  return (
    <div className="lobby-hall">
      {!ready && (
        <div className="hall-still" aria-hidden="true">
          <div className="hall-floor" />
          {["bn", "wk", "wq"].map((code) => (
            <img key={code} alt="" src={`/catalog-assets/pieces2d/ink-regalia/v1/${code}.webp`} />
          ))}
        </div>
      )}
      <div
        className="hall-stage"
        ref={host}
        role="img"
        aria-label="Quân cờ trong đại sảnh Monarch"
      />
      {ready && <span className="hall-hint">Kéo để xoay góc nhìn</span>}
    </div>
  );
}
