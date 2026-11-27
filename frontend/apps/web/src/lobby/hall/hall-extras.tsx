import { Link } from "@tanstack/react-router";
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from "react";
import type { PodiumFigure } from "./podium";

type Spot = { x: number; y: number } | null;

export interface HallExtrasFrame {
  /** Screen positions above the figures' heads, indexed like `figures`. */
  podium: Spot[];
}

export interface HallExtrasHandle {
  /** Called every drawn frame by the hall; positions elements without re-rendering. */
  onFrame(frame: HallExtrasFrame): void;
}

function place(el: HTMLElement | null, p: Spot | undefined) {
  if (!el) return;
  if (p) {
    el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
    el.style.visibility = "visible";
  } else el.style.visibility = "hidden";
}

/**
 * HTML on top of the hall that follows 3D points: name plates over the podium figures, linking
 * to their profiles.
 */
export const HallExtras = forwardRef<HallExtrasHandle, { figures: readonly PodiumFigure[] }>(
  function HallExtras({ figures }, ref) {
    const plates = useRef<(HTMLAnchorElement | null)[]>([]);
    const last = useRef<HallExtrasFrame | undefined>(undefined);

    const apply = () => {
      const f = last.current;
      if (f) plates.current.forEach((el, i) => place(el, f.podium[i]));
    };
    useImperativeHandle(ref, () => ({
      onFrame(f) {
        last.current = f;
        apply();
      },
    }));
    // A newly mounted plate waits for the next frame otherwise.
    useLayoutEffect(apply);

    return (
      <>
        {figures.map((f, i) => (
          <Link
            key={f.userId}
            ref={(el) => {
              plates.current[i] = el;
            }}
            to="/nguoi-choi/$id"
            params={{ id: f.userId }}
            className="lobby-hall__plate"
            data-rank={f.rank}
            style={{ visibility: "hidden" }}
          >
            <span className="lobby-hall__plate-rank">#{f.rank}</span>
            <strong>{f.name}</strong>
            <span className="lobby-hall__plate-score">{f.score}</span>
          </Link>
        ))}
      </>
    );
  },
);
