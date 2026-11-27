import { Vector3, type Group } from "three";
import type { LobbyZone, NpcRole } from "../zones";
import { createCharacter, type Character } from "../models/character-model";
import { NPC_PRESETS } from "../models/npc-presets";
import { attachProps, type NpcProps } from "../models/npc-props";
import type { Lod } from "../models/model-spec";
import type { Obstacle } from "./controls";
import { PAD_HEIGHT, padToWorld, padYaw } from "./props";

/**
 * Staff characters. `createNpc(role)` builds the rig at the origin facing +z (role look,
 * accessories, procedural animation) and knows nothing about the hall; `createHallNpc` places
 * one on a zone's pad. The interior scenes reuse `createNpc` with their own placement.
 */

export interface NpcContext {
  /** World position of the player, in the same frame `root` lives in. */
  player: { x: number; z: number };
  inZone: boolean;
}

export interface Npc {
  /** Place and turn this in the scene (parents must not rotate); the NPC faces local +z. */
  root: Group;
  update(dt: number, ctx: NpcContext): void;
  /** Resolves once the model and its props are in place (or the fallback is). Never rejects. */
  ready: Promise<void>;
  /** The underlying character (rig parts, clips); for tools and tests. */
  character: Character;
  /** Waves for about 2.2 s. */
  greet(): void;
  /** Starts or stops the talking gesture (while the NPC is speaking in a dialog). */
  talk(on: boolean): void;
  dispose(): void;
}

export const LOOK_RANGE = 5;
export const LOOK_RANGE_IN_ZONE = 7;
export const WAVE_RANGE = 6;
export const HEAD_LIMIT = (65 * Math.PI) / 180;
export const WAVE_SECONDS = 2.2;
const NPC_RADIUS = 0.45;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Head yaw (relative to the body) that looks at the player, clamped to ±limit.
 * `bodyYaw` is the NPC's world yaw (0 faces +z). Returns 0 when the player is farther than `range`.
 */
export function lookAtYaw(
  npc: { x: number; z: number },
  bodyYaw: number,
  player: { x: number; z: number },
  range = LOOK_RANGE,
  limit = HEAD_LIMIT,
): number {
  const dx = player.x - npc.x;
  const dz = player.z - npc.z;
  if (Math.hypot(dx, dz) > range) return 0;
  const rel = wrap(Math.atan2(dx, dz) - bodyYaw);
  return Math.max(-limit, Math.min(limit, rel));
}

/** Strength 0..1 `t` seconds into a gesture of `duration`: quick ramp up, hold, ramp down. */
export function envelope(t: number, duration: number): number {
  if (t < 0 || t >= duration) return 0;
  const ramp = 0.3;
  return Math.min(1, t / ramp, (duration - t) / ramp);
}

export const waveEnvelope = (t: number): number => envelope(t, WAVE_SECONDS);

export interface NpcOptions {
  /** Model detail; defaults to the runtime's NPC choice (LOD 1). Close-ups pass 0. */
  lod?: Lod;
  /** Cast real shadows (close-ups); the hall keeps the blob only. */
  castShadow?: boolean;
}

export function createNpc(
  role: NpcRole,
  quality: "low" | "high" = "high",
  opts: NpcOptions = {},
): Npc {
  const preset = NPC_PRESETS[role];
  const character = createCharacter(preset.look, {
    quality,
    lod: opts.lod,
    role: "npc",
    castShadow: opts.castShadow ?? false,
    hair: preset.hair,
    // Each NPC breathes out of step with the others.
    phase: Math.random() * 6,
  });
  const root = character.root;
  let props: NpcProps | undefined;
  let disposed = false;
  const ready = character.ready.then(() => {
    const parts = character.parts();
    // The procedural fallback has no parts: it simply goes without props.
    if (disposed || !parts) return;
    props = attachProps(parts, preset.props);
  });

  let headYaw = 0;
  let waveT = -1;
  let nextAuto = 9 + Math.random() * 6;
  let talking = false;
  let talkW = 0;
  const hold = preset.pose.hold ?? 0;
  const here = new Vector3();

  return {
    root,
    character,
    ready,
    greet() {
      waveT = 0;
    },
    talk(on) {
      talking = on;
    },
    update(dt, ctx) {
      root.getWorldPosition(here);
      const range = ctx.inZone ? LOOK_RANGE_IN_ZONE : LOOK_RANGE;
      const goal = lookAtYaw(here, root.rotation.y, ctx.player, range);
      headYaw += (goal - headYaw) * (1 - Math.exp(-6 * dt));
      talkW += ((talking ? 1 : 0) - talkW) * (1 - Math.exp(-5 * dt));

      const near = Math.hypot(ctx.player.x - here.x, ctx.player.z - here.z) <= WAVE_RANGE;
      if (waveT >= 0) {
        waveT += dt;
        if (waveT >= WAVE_SECONDS) waveT = -1;
      } else if (near) {
        nextAuto -= dt;
        if (nextAuto <= 0) {
          waveT = 0;
          nextAuto = 9 + Math.random() * 6;
        }
      }
      character.update(dt, 0, { headYaw, wave: waveEnvelope(waveT), hold, talk: talkW });
    },
    dispose() {
      disposed = true;
      props?.dispose();
      props = undefined;
      character.dispose();
    },
  };
}

// ---- Hall placement ------------------------------------------------------------------------

export interface HallNpc extends Npc {
  /** Blocks the player in world space. */
  obstacle: Obstacle;
  /** World point just above the head, for the overlay. */
  anchor: { x: number; y: number; z: number };
}

/** Stands the zone's NPC on its pad, at `zone.npc.spot` in the pad's prop frame, facing the hall. */
export function createHallNpc(zone: LobbyZone, quality: "low" | "high"): HallNpc | undefined {
  const cfg = zone.npc;
  if (!cfg) return undefined;
  const npc = createNpc(cfg.role, quality);
  const at = padToWorld(zone, cfg.spot[0], cfg.spot[1]);
  npc.root.position.set(at.x, PAD_HEIGHT, at.z);
  npc.root.rotation.y = padYaw(zone);
  return {
    ...npc,
    obstacle: { x: at.x, z: at.z, r: NPC_RADIUS },
    anchor: { x: at.x, y: PAD_HEIGHT + 2.15, z: at.z },
  };
}
