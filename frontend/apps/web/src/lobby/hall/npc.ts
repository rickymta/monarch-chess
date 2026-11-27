import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
} from "three";
import type { AvatarLook } from "../avatar";
import type { LobbyZone, NpcRole } from "../zones";
import { createCharacter, type CharacterParts } from "./character";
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
  /** Waves for about 2.2 s. */
  greet(): void;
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

// ---- Looks and accessories -----------------------------------------------------------------

const ROLE_LOOKS: Record<NpcRole, AvatarLook> = {
  "le-tan": {
    body: "nu",
    outfit: "thuong-phuc",
    colors: { top: "#2f8f7c", bottom: "#2b3440", hair: "#1c1714", skin: "#f2d3b3" },
  },
  "trong-tai": {
    body: "nam",
    outfit: "thuong-phuc",
    colors: { top: "#f1ede4", bottom: "#1a1d24", hair: "#1c1714", skin: "#c68b5e" },
  },
  "binh-luan": {
    body: "nam",
    outfit: "le-phuc",
    colors: { top: "#4a64b8", bottom: "#1a1d24", hair: "#4a2f1d", skin: "#e3b48d" },
  },
  "ban-hang": {
    body: "nu",
    outfit: "thuong-phuc",
    colors: { top: "#d8553f", bottom: "#2b3440", hair: "#8a5a2b", skin: "#f2d3b3" },
  },
  "tho-may": {
    body: "nam",
    outfit: "thuong-phuc",
    colors: { top: "#6a5a9a", bottom: "#5b4636", hair: "#b8b2a8", skin: "#c68b5e" },
  },
};

/** Tracks what accessories create so they can be freed with the NPC. */
class Gear {
  readonly geos: BufferGeometry[] = [];
  private readonly mats = new Map<string, Material>();

  mat(color: number, emissive = 0) {
    const key = `${color}-${emissive}`;
    let m = this.mats.get(key);
    if (!m) {
      m = new MeshStandardMaterial({
        color,
        flatShading: true,
        roughness: 0.7,
        metalness: 0.05,
        emissive,
        emissiveIntensity: emissive ? 0.8 : 0,
      });
      this.mats.set(key, m);
    }
    return m;
  }

  add(
    parent: Group,
    geo: BufferGeometry,
    color: number,
    x = 0,
    y = 0,
    z = 0,
    rot: [number, number, number] = [0, 0, 0],
    emissive = 0,
  ) {
    this.geos.push(geo);
    const m = new Mesh(geo, this.mat(color, emissive));
    m.position.set(x, y, z);
    m.rotation.set(...rot);
    m.castShadow = true;
    parent.add(m);
    return m;
  }

  /** Thin cylinder from point a to point b. */
  rod(parent: Group, a: Vector3, b: Vector3, r: number, color: number) {
    const dir = b.clone().sub(a);
    const len = dir.length();
    const m = this.add(parent, new CylinderGeometry(r, r, len, 5), color);
    m.position.copy(a).addScaledVector(dir, 0.5);
    m.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), dir.normalize()));
    return m;
  }

  dispose() {
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
  }
}

/** Builds a role's accessories; may return a resting angle (x rotation) for the left arm. */
type Builder = (g: Gear, p: CharacterParts) => { armL?: number } | void;

const BLACK = 0x15161a;
const GOLD = 0xe0b44c;
const HALF_PI = Math.PI / 2;

function headband(g: Gear, p: CharacterParts, color: number, cup: number) {
  g.add(p.head, new TorusGeometry(0.225, 0.017, 4, 14, Math.PI), color, 0, 0.01, 0);
  for (const s of [-1, 1]) {
    g.add(p.head, new CylinderGeometry(cup, cup, 0.06, 8), color, s * 0.225, 0, 0, [0, 0, HALF_PI]);
  }
}

const BUILDERS: Record<NpcRole, Builder> = {
  "le-tan"(g, p) {
    headband(g, p, BLACK, 0.06);
    // Mic boom from the left ear cup to the mouth.
    g.rod(p.head, new Vector3(0.23, -0.02, 0.03), new Vector3(0.09, -0.09, 0.19), 0.008, BLACK);
    g.add(p.head, new SphereGeometry(0.02, 5, 4), 0xd85b7a, 0.09, -0.09, 0.19);
    // Tablet held in front of the left hand.
    const tablet = new Group();
    tablet.position.set(0, -0.6, 0.1);
    tablet.rotation.x = 0.4;
    p.armL.add(tablet);
    g.add(tablet, new BoxGeometry(0.22, 0.3, 0.025), 0x23262d);
    g.add(tablet, new BoxGeometry(0.19, 0.26, 0.01), 0x6ad0ff, 0, 0, 0.014, [0, 0, 0], 0x6ad0ff);
    return { armL: -0.55 };
  },

  "trong-tai"(g, p) {
    // Black rings over the white shirt (torso: y -0.02..0.5, radius 0.245 -> 0.31, depth 0.6).
    for (const y of [0.08, 0.2, 0.32, 0.44]) {
      const r = 0.245 + ((y + 0.02) / 0.52) * 0.065 + 0.012;
      const ring = new CylinderGeometry(r + 0.003, r - 0.003, 0.055, 8);
      ring.scale(1, 1, 0.6);
      g.add(p.upper, ring, BLACK, 0, y, 0);
    }
    // Whistle on a lanyard.
    const lanyard = new TorusGeometry(0.12, 0.011, 4, 10);
    lanyard.rotateX(HALF_PI);
    g.add(p.upper, lanyard, BLACK, 0, 0.5, 0.01);
    g.rod(p.upper, new Vector3(0, 0.5, 0.13), new Vector3(0, 0.36, 0.2), 0.008, BLACK);
    g.add(p.upper, new CylinderGeometry(0.022, 0.022, 0.07, 6), GOLD, 0, 0.35, 0.21, [
      0,
      0,
      HALF_PI,
    ]);
    g.add(p.upper, new SphereGeometry(0.03, 6, 4), GOLD, 0.03, 0.35, 0.21);
    // Flat cap with a brim.
    const crown = new SphereGeometry(0.238, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5);
    crown.rotateX(-0.2);
    g.add(p.head, crown, 0x1a1d24, 0, 0.05, -0.005);
    const brim = new CylinderGeometry(0.21, 0.21, 0.025, 10, 1, false, -HALF_PI, Math.PI);
    g.add(p.head, brim, 0x1a1d24, 0, 0.09, 0.15, [0.18, 0, 0]);
  },

  "binh-luan"(g, p) {
    headband(g, p, 0xd8553f, 0.075);
    // Handheld mic, the left arm lifted (the right arm waves).
    const mic = new Group();
    mic.position.set(0, -0.58, 0.04);
    mic.rotation.x = 0.7;
    p.armL.add(mic);
    g.add(mic, new CylinderGeometry(0.018, 0.022, 0.17, 6), BLACK, 0, 0.07, 0);
    g.add(mic, new SphereGeometry(0.04, 7, 5), 0x9aa3ad, 0, 0.18, 0);
    return { armL: -0.7 };
  },

  "ban-hang"(g, p) {
    // Apron: bib and skirt panel over the front.
    g.add(p.upper, new BoxGeometry(0.2, 0.26, 0.025), 0xf1ede4, 0, 0.38, 0.168);
    g.add(p.upper, new BoxGeometry(0.34, 0.6, 0.03), 0xf1ede4, 0, -0.02, 0.19);
    g.add(p.upper, new BoxGeometry(0.34, 0.04, 0.035), GOLD, 0, 0.27, 0.19);
    // Bow tie.
    for (const s of [-1, 1]) {
      g.add(p.upper, new ConeGeometry(0.05, 0.1, 4), 0x23262d, s * 0.06, 0.5, 0.12, [
        0,
        0,
        (-s * Math.PI) / 2,
      ]);
    }
    g.add(p.upper, new SphereGeometry(0.026, 5, 4), 0x23262d, 0, 0.5, 0.125);
    // Gift box held in the left hand.
    const box = new Group();
    box.position.set(0, -0.62, 0.1);
    p.armL.add(box);
    g.add(box, new BoxGeometry(0.17, 0.14, 0.17), 0xd85b7a);
    g.add(box, new BoxGeometry(0.03, 0.145, 0.18), GOLD);
    g.add(box, new BoxGeometry(0.18, 0.145, 0.03), GOLD);
    g.add(box, new SphereGeometry(0.04, 5, 4), GOLD, 0, 0.1, 0);
    return { armL: -0.6 };
  },

  "tho-may"(g, p) {
    // Yellow tape measure draped round the neck.
    const ring = new TorusGeometry(0.135, 0.02, 4, 10);
    ring.rotateX(HALF_PI);
    g.add(p.upper, ring, 0xf2c94c, 0, 0.5, 0.01);
    for (const s of [-1, 1]) {
      g.add(p.upper, new BoxGeometry(0.05, 0.3, 0.012), 0xf2c94c, s * 0.045, 0.34, 0.165);
      g.add(p.upper, new BoxGeometry(0.052, 0.012, 0.014), 0x23262d, s * 0.045, 0.28, 0.168);
      g.add(p.upper, new BoxGeometry(0.052, 0.012, 0.014), 0x23262d, s * 0.045, 0.37, 0.168);
    }
    // Red pincushion strapped to the right wrist, with two pins.
    const cushion = new SphereGeometry(0.06, 6, 5);
    cushion.scale(1, 0.7, 1);
    g.add(p.armR, cushion, 0xc0392b, -0.075, -0.5, 0);
    for (const [x, z] of [
      [-0.1, 0.02],
      [-0.12, -0.02],
    ] as const) {
      g.add(p.armR, new CylinderGeometry(0.004, 0.004, 0.08, 4), 0xdfe3e8, x, -0.46, z);
      g.add(p.armR, new SphereGeometry(0.01, 4, 3), GOLD, x, -0.42, z);
    }
    // Round glasses.
    for (const s of [-1, 1]) {
      g.add(p.head, new TorusGeometry(0.058, 0.009, 4, 10), BLACK, s * 0.085, 0.03, 0.195);
    }
    g.add(p.head, new BoxGeometry(0.05, 0.01, 0.01), BLACK, 0, 0.04, 0.2);
  },
};

export function createNpc(role: NpcRole, quality: "low" | "high" = "high"): Npc {
  const character = createCharacter(ROLE_LOOKS[role]);
  const root = character.root;
  const gear = new Gear();
  const parts = character.parts();
  const rest = parts ? BUILDERS[role](gear, parts) : undefined;
  const leftRest = rest?.armL;
  if (quality === "low") {
    root.traverse((o) => {
      (o as Mesh).castShadow = false;
    });
  }

  // Each NPC breathes out of step with the others.
  character.update(Math.random() * 6, 0);
  let headYaw = 0;
  let waveT = -1;
  let nextAuto = 9 + Math.random() * 6;
  const here = new Vector3();

  return {
    root,
    greet() {
      waveT = 0;
    },
    update(dt, ctx) {
      root.getWorldPosition(here);
      const range = ctx.inZone ? LOOK_RANGE_IN_ZONE : LOOK_RANGE;
      const goal = lookAtYaw(here, root.rotation.y, ctx.player, range);
      headYaw += (goal - headYaw) * (1 - Math.exp(-6 * dt));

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
      character.update(dt, 0, { headYaw, wave: waveEnvelope(waveT) });
      if (leftRest !== undefined && parts) parts.armL.rotation.x = leftRest;
    },
    dispose() {
      character.dispose();
      gear.dispose();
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
