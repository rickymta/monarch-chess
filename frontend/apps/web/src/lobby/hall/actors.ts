import { Group, type Mesh, type Object3D, type Raycaster } from "three";
import type { LobbyZone } from "../zones";
import type { Obstacle } from "./controls";
import { createHallNpc, type HallNpc } from "./npc";
import { createPodium, type Podium, type PodiumFigure } from "./podium";

/**
 * The people standing in the hall: zone NPCs and the podium figures. `world.ts` only calls the
 * small surface below, so the scene around it can change without touching this.
 */

type Point = { x: number; y: number; z: number };
export type Projected = { x: number; y: number } | null;

export interface Actors {
  root: Group;
  /** World circles the player cannot walk into. */
  obstacles: Obstacle[];
  /** Advances animations. `dt` is the time since the last drawn frame. */
  update(dt: number, player: { x: number; z: number }, zoneId: string | null): void;
  setFigures(figures: readonly PodiumFigure[]): void;
  /**
   * Index into the figures last set that the ray hits, or -1. The nearest thing in `scene` wins,
   * so a figure behind a column or another figure's prop cannot be clicked through it.
   */
  pickFigure(raycaster: Raycaster, scene: Object3D): number;
  figureId(index: number): string | undefined;
  /** Screen positions above the figures' heads, indexed like the figures. */
  overlay(project: (p: Point) => Projected): { podium: Projected[] };
  dispose(): void;
}

/** With low quality, characters farther than this from the player freeze (still drawn). */
const FREEZE_DISTANCE = 16;

export function createActors(zones: readonly LobbyZone[], quality: "low" | "high"): Actors {
  const root = new Group();
  root.name = "actors";
  const obstacles: Obstacle[] = [];
  const npcs = new Map<string, HallNpc>();
  for (const zone of zones) {
    const npc = createHallNpc(zone, quality);
    if (!npc) continue;
    npcs.set(zone.id, npc);
    root.add(npc.root);
    obstacles.push(npc.obstacle);
  }
  const podiumZone = zones.find((z) => z.prop === "podium");
  const podium: Podium | undefined = podiumZone ? createPodium(podiumZone, quality) : undefined;
  if (podium) root.add(podium.root);
  let figures: PodiumFigure[] = [];

  const frozen =
    quality === "low"
      ? (p: { x: number; z: number }, x: number, z: number) =>
          Math.hypot(p.x - x, p.z - z) > FREEZE_DISTANCE
      : () => false;

  return {
    root,
    obstacles,
    update(dt, player, zoneId) {
      for (const [id, npc] of npcs) {
        if (frozen(player, npc.obstacle.x, npc.obstacle.z)) continue;
        npc.update(dt, { player, inZone: id === zoneId });
      }
      if (podium && !frozen(player, podium.centre.x, podium.centre.z)) podium.update(dt);
    },
    setFigures(next) {
      figures = [...next];
      podium?.setFigures(figures);
      if (quality === "low") {
        podium?.root.traverse((o) => {
          (o as Mesh).castShadow = false;
        });
      }
    },
    pickFigure: (raycaster, scene) => podium?.pick(raycaster, scene) ?? -1,
    figureId: (i) => figures[i]?.userId,
    overlay(project) {
      return {
        podium: figures.map((_, i) => {
          const a = podium?.anchor(i);
          return a ? project(a) : null;
        }),
      };
    },
    dispose() {
      for (const npc of npcs.values()) npc.dispose();
      npcs.clear();
      podium?.dispose();
      root.clear();
    },
  };
}
