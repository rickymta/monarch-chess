import { Group, type Mesh, type Object3D, type Raycaster } from "three";
import type { AvatarLook } from "../avatar";
import type { LobbyZone } from "../zones";
import { createCharacter, type Character } from "./character";
import { envelope } from "./npc";
import { PAD_HEIGHT, PODIUM_STEPS, PODIUM_Z, padToWorld, padYaw } from "./props";

/** One of the top three, as the hall shows them on the podium. */
export interface PodiumFigure {
  userId: string;
  name: string;
  rank: 1 | 2 | 3;
  look: AvatarLook;
  /** Already formatted, e.g. "1850 Elo". */
  score: string;
}

export interface PodiumSpot {
  rank: 1 | 2 | 3;
  x: number;
  y: number;
  z: number;
  /** World yaw of a character standing here, facing the hall. */
  yaw: number;
}

/** Where each rank stands, in world space, on top of its step. */
export function podiumSpots(zone: LobbyZone): PodiumSpot[] {
  const yaw = padYaw(zone);
  return PODIUM_STEPS.map((s) => {
    const at = padToWorld(zone, s.x, PODIUM_Z);
    return { rank: s.rank, x: at.x, y: PAD_HEIGHT + s.h, z: at.z, yaw };
  });
}

const lookKey = (f: PodiumFigure) => `${f.userId}|${JSON.stringify(f.look)}`;

interface Standing {
  figure: PodiumFigure;
  key: string;
  character: Character;
  spot: PodiumSpot;
  /** Seconds since the last cheer ended; the champion cheers every 6-8 s. */
  nextCheer: number;
  cheerT: number;
}

const CHEER_SECONDS = 1.6;
const HEAD_ABOVE = 2.15;

export interface Podium {
  root: Group;
  /** Replaces the figures; only the ones whose user or look changed are rebuilt. */
  setFigures(figures: readonly PodiumFigure[]): void;
  update(dt: number): void;
  /**
   * Index (into the array last given to `setFigures`) of the figure the ray reaches first among
   * everything in `scene`, or -1 when something else is nearer. Shadow blobs never count.
   */
  pick(raycaster: Raycaster, scene: Object3D): number;
  /** World point above figure `i`'s head, or undefined. */
  anchor(i: number): { x: number; y: number; z: number } | undefined;
  /** Centre of the podium, for distance checks. */
  centre: { x: number; z: number };
  dispose(): void;
}

export function createPodium(zone: LobbyZone, quality: "low" | "high"): Podium {
  const root = new Group();
  root.name = "podium-figures";
  const spots = podiumSpots(zone);
  const standing = new Map<number, Standing>();
  let order: PodiumFigure[] = [];

  const drop = (rank: number) => {
    const s = standing.get(rank);
    if (!s) return;
    root.remove(s.character.root);
    s.character.dispose();
    standing.delete(rank);
  };

  return {
    root,
    centre: { x: zone.center[0], z: zone.center[1] },
    setFigures(figures) {
      order = [...figures];
      const wanted = new Set<number>();
      for (const f of figures) {
        wanted.add(f.rank);
        const key = lookKey(f);
        const cur = standing.get(f.rank);
        if (cur && cur.key === key) {
          cur.figure = f;
          continue;
        }
        drop(f.rank);
        const spot = spots.find((s) => s.rank === f.rank);
        if (!spot) continue;
        const character = createCharacter(f.look);
        character.root.position.set(spot.x, spot.y, spot.z);
        character.root.rotation.y = spot.yaw;
        if (quality === "low") {
          character.root.traverse((o) => {
            (o as Mesh).castShadow = false;
          });
        }
        // Out of step with its neighbours.
        character.update(Math.random() * 6, 0);
        root.add(character.root);
        standing.set(f.rank, {
          figure: f,
          key,
          character,
          spot,
          nextCheer: 4 + Math.random() * 4,
          cheerT: -1,
        });
      }
      for (const rank of [...standing.keys()]) if (!wanted.has(rank)) drop(rank);
    },
    update(dt) {
      for (const s of standing.values()) {
        let cheer = 0;
        if (s.figure.rank === 1) {
          if (s.cheerT >= 0) {
            s.cheerT += dt;
            cheer = envelope(s.cheerT, CHEER_SECONDS);
            if (s.cheerT >= CHEER_SECONDS) {
              s.cheerT = -1;
              s.nextCheer = 6 + Math.random() * 2;
            }
          } else {
            s.nextCheer -= dt;
            if (s.nextCheer <= 0) s.cheerT = 0;
          }
        }
        s.character.update(dt, 0, { cheer });
      }
    },
    pick(raycaster, scene) {
      const roots = [...standing.values()].map((s) => s.character.root);
      if (roots.length === 0) return -1;
      for (const hit of raycaster.intersectObject(scene, true)) {
        let hidden = false;
        for (let o: Object3D | null = hit.object; o; o = o.parent) {
          if (!o.visible || o.userData.noPick) hidden = true;
        }
        if (hidden) continue;
        // The first real surface decides: a figure, or something in front of it.
        for (const s of standing.values()) {
          for (let o: Object3D | null = hit.object; o; o = o.parent) {
            if (o === s.character.root) return order.indexOf(s.figure);
          }
        }
        return -1;
      }
      return -1;
    },
    anchor(i) {
      const f = order[i];
      const s = f ? standing.get(f.rank) : undefined;
      return s ? { x: s.spot.x, y: s.spot.y + HEAD_ABOVE, z: s.spot.z } : undefined;
    },
    dispose() {
      for (const rank of [...standing.keys()]) drop(rank);
    },
  };
}
