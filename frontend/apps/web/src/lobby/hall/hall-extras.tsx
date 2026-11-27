import { Link } from "@tanstack/react-router";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { LOBBY_ZONES, type LobbyZone } from "../zones";
import type { PodiumFigure } from "./podium";

type Spot = { x: number; y: number } | null;

export interface HallExtrasFrame {
  podium: Spot[];
  npcs: Record<string, Spot>;
}

export interface HallExtrasHandle {
  /** Called every drawn frame by the hall; positions elements without re-rendering. */
  onFrame(frame: HallExtrasFrame): void;
}

/** How long an NPC's greeting stays up after the player steps onto the pad. */
export const BUBBLE_MS = 5000;

function place(el: HTMLElement | null, p: Spot | undefined) {
  if (!el) return;
  if (p) {
    el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
    el.style.visibility = "visible";
  } else el.style.visibility = "hidden";
}

/**
 * HTML on top of the hall that follows 3D points: name plates over the podium figures (links to
 * their profiles) and the greeting bubble of the active zone's NPC.
 */
export const HallExtras = forwardRef<
  HallExtrasHandle,
  { figures: readonly PodiumFigure[]; activeId: string | null }
>(function HallExtras({ figures, activeId }, ref) {
  const plates = useRef<(HTMLAnchorElement | null)[]>([]);
  const bubble = useRef<HTMLDivElement>(null);
  const last = useRef<HallExtrasFrame | undefined>(undefined);
  const zones: readonly LobbyZone[] = LOBBY_ZONES;
  const npc = zones.find((z) => z.id === activeId)?.npc;

  const [bubbleFor, setBubbleFor] = useState<string | null>(null);
  useEffect(() => {
    if (!activeId || !npc) {
      setBubbleFor(null);
      return;
    }
    setBubbleFor(activeId);
    const t = window.setTimeout(() => setBubbleFor(null), BUBBLE_MS);
    return () => window.clearTimeout(t);
  }, [activeId, npc]);
  const showBubble = !!npc && bubbleFor === activeId;

  const apply = () => {
    const f = last.current;
    if (!f) return;
    plates.current.forEach((el, i) => place(el, f.podium[i]));
    if (activeId) place(bubble.current, f.npcs[activeId]);
  };
  useImperativeHandle(ref, () => ({
    onFrame(f) {
      last.current = f;
      apply();
    },
  }));
  // A newly mounted plate or bubble waits for the next frame otherwise.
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
      {showBubble && npc ? (
        <div
          ref={bubble}
          className="lobby-hall__bubble"
          aria-hidden="true"
          style={{ visibility: "hidden" }}
        >
          <strong>{npc.name}</strong>
          <span>{npc.greeting}</span>
        </div>
      ) : null}
    </>
  );
});
