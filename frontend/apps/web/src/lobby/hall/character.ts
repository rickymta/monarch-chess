import {
  BoxGeometry,
  CapsuleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DataTexture,
  DoubleSide,
  Group,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  RGBAFormat,
  SphereGeometry,
  TorusGeometry,
  type BufferGeometry,
  type Material,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { AvatarLook } from "../avatar";

/**
 * Procedural low-poly humanoid, about 1.75 units tall, feet on y = 0, front facing +z.
 * Built only from three.js primitives so it needs no assets. Parts that depend on body or
 * outfit are rebuilt by `setLook`; colours are updated in place on shared materials.
 */

/** Extra pose layered over idle / walk. All fields optional; absent = plain idle / walk. */
export interface CharacterPose {
  /** Head turn relative to the body, radians about y (positive turns towards the character's +x). */
  headYaw?: number;
  /** 0..1 blend of the right arm waving (about 3 Hz). */
  wave?: number;
  /** 0..1 blend of both arms raised, cheering. */
  cheer?: number;
}

/** Rig parts accessories can be parented to. */
export interface CharacterParts {
  rig: Group;
  upper: Group;
  head: Group;
  armL: Group;
  armR: Group;
}

export interface Character {
  root: Group;
  setLook(look: AvatarLook): void;
  /** Advances the idle / walk animation. `speed` is the current ground speed in units per second. */
  update(dt: number, speed: number, pose?: CharacterPose): void;
  /**
   * The current rig's parts. `setLook` rebuilds the rig when body or outfit changes and drops
   * anything parented to these, so attach accessories only to characters whose look never changes
   * (NPCs, podium figures).
   */
  parts(): CharacterParts | undefined;
  /** Turns `root` smoothly towards `yaw` (radians about y; 0 faces +z). */
  faceToward(yaw: number, dt: number): void;
  dispose(): void;
}

const HIP_Y = 0.9;
const SHOULDER_Y = 1.36;
const HEAD_Y = 1.55;
const SHOE = "#1b1a1f";
const GOLD = "#e0b44c";
const CREAM = "#f1ede4";
/** Radians per unit of distance walked (one full leg cycle every ~2.9 units). */
const STRIDE = 2.2;
const WAVE_HZ = 3;

interface Build {
  group: Group;
  geos: BufferGeometry[];
  upper: Group;
  head: Group;
  legL: Group;
  legR: Group;
  armL: Group;
  armR: Group;
  cape?: Group;
}

/**
 * Merges the direct child meshes of `part` into one mesh per material (one draw call each).
 * Geometry is baked with each child's local transform; the source geometries are freed.
 */
function mergeByMaterial(part: Group, geos: Set<BufferGeometry>) {
  const byMat = new Map<Material, Mesh[]>();
  for (const child of part.children) {
    const m = child as Mesh;
    if (!m.isMesh) continue;
    const list = byMat.get(m.material as Material);
    if (list) list.push(m);
    else byMat.set(m.material as Material, [m]);
  }
  for (const [material, list] of byMat) {
    const baked = list.map((m) => {
      m.updateMatrix();
      return m.geometry.clone().applyMatrix4(m.matrix);
    });
    const merged = mergeGeometries(baked);
    baked.forEach((g) => g.dispose());
    if (!merged) continue;
    for (const m of list) {
      part.remove(m);
      m.geometry.dispose();
      geos.delete(m.geometry);
    }
    geos.add(merged);
    const out = new Mesh(merged, material);
    out.castShadow = true;
    part.add(out);
  }
}

function shade(hex: string, k: number): Color {
  return new Color(hex).multiplyScalar(k);
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/** Soft round shadow texture, written straight into a DataTexture (no canvas needed). */
function blobTexture(): DataTexture {
  const n = 32;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const d = Math.hypot((x + 0.5) / n - 0.5, (y + 0.5) / n - 0.5) * 2;
      const a = Math.max(0, 1 - d);
      const i = (y * n + x) * 4;
      data[i + 3] = Math.round(255 * a * a);
    }
  }
  const tex = new DataTexture(data, n, n, RGBAFormat);
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function createCharacter(initial: AvatarLook): Character {
  const root = new Group();
  root.name = "character";

  const std = (color: string) =>
    new MeshStandardMaterial({ color, flatShading: true, roughness: 0.82, metalness: 0.02 });
  const mats = {
    skin: std(initial.colors.skin),
    top: std(initial.colors.top),
    bottom: std(initial.colors.bottom),
    hair: std(initial.colors.hair),
    shoe: std(SHOE),
    gold: new MeshStandardMaterial({
      color: GOLD,
      flatShading: true,
      roughness: 0.35,
      metalness: 0.6,
    }),
    cream: std(CREAM),
    eye: new MeshBasicMaterial({ color: "#14110f" }),
    cape: new MeshStandardMaterial({
      color: shade(initial.colors.top, 0.75),
      flatShading: true,
      roughness: 0.9,
      side: DoubleSide,
    }),
  };
  const materials: Material[] = Object.values(mats);

  const shadowTex = blobTexture();
  const shadowMat = new MeshBasicMaterial({
    map: shadowTex,
    color: "#000000",
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  const shadowGeo = new PlaneGeometry(1.2, 1.2);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadow = new Mesh(shadowGeo, shadowMat);
  shadow.position.y = 0.02;
  shadow.renderOrder = 1;
  // Never a click target: it would make the ground around a figure pick the figure.
  shadow.userData.noPick = true;
  root.add(shadow);

  let look = initial;
  let built: Build | undefined;

  function build(l: AvatarLook): Build {
    const female = l.body === "nu";
    const geos = new Set<BufferGeometry>();
    const group = new Group();
    group.name = "rig";
    const mesh = <G extends BufferGeometry>(
      geo: G,
      mat: Material,
      parent: Group,
      x = 0,
      y = 0,
      z = 0,
    ) => {
      geos.add(geo);
      const m = new Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      parent.add(m);
      return m;
    };

    const outfit = l.outfit;
    const shoulderX = female ? 0.265 : 0.325;
    const hipX = female ? 0.105 : 0.1;
    const torsoTop = female ? 0.235 : 0.31;
    const torsoBottom = female ? 0.18 : 0.245;
    const torsoDepth = female ? 0.55 : 0.6;
    const torsoH = 0.52;
    const torsoY = HIP_Y + torsoH / 2 - 0.02;

    // Torso and the garments that sit on it, all under `upper` (origin at the hips).
    const upper = new Group();
    upper.name = "garments";
    upper.position.y = HIP_Y;
    group.add(upper);
    const torsoGeo = new CylinderGeometry(torsoTop, torsoBottom, torsoH, 8);
    torsoGeo.scale(1, 1, torsoDepth);
    mesh(torsoGeo, mats.top, upper, 0, torsoY - HIP_Y);
    mesh(new CylinderGeometry(0.075, 0.085, 0.1, 6), mats.skin, upper, 0, 0.56);

    if (outfit === "the-thao") {
      // Chest stripe wrapped around the torso.
      const r = (torsoTop + torsoBottom) / 2 + 0.012;
      const g = new CylinderGeometry(r + 0.006, r - 0.004, 0.07, 8);
      g.scale(1, 1, torsoDepth);
      mesh(g, mats.cream, upper, 0, 0.3);
    }
    if (outfit === "le-phuc") {
      const coat = new CylinderGeometry(torsoTop + 0.02, female ? 0.33 : 0.38, 0.98, 8);
      coat.scale(1, 1, 0.62);
      mesh(coat, mats.top, upper, 0, 0.01);
      // Collar ring and a centre seam.
      const ring = new TorusGeometry(0.14, 0.04, 5, 10);
      ring.rotateX(Math.PI / 2);
      mesh(ring, mats.cream, upper, 0, 0.56);
      mesh(new BoxGeometry(0.035, 0.8, 0.02), mats.gold, upper, 0, 0.1, 0.225);
    }
    if (outfit === "hoang-gia") {
      const tunic = new CylinderGeometry(torsoTop + 0.015, female ? 0.34 : 0.37, 0.62, 8);
      tunic.scale(1, 1, 0.62);
      mesh(tunic, mats.top, upper, 0, 0.19);
      const belt = new CylinderGeometry(torsoBottom + 0.03, torsoBottom + 0.03, 0.06, 8);
      belt.scale(1, 1, torsoDepth);
      mesh(belt, mats.gold, upper, 0, 0.2);
    }
    if (outfit === "thuong-phuc" && female) {
      // Knee-length skirt.
      mesh(new CylinderGeometry(0.2, 0.32, 0.45, 8), mats.bottom, upper, 0, -0.2).scale.z = 0.8;
    }

    // Legs (pivot at the hip).
    const shorts = outfit === "the-thao";
    const skirt = outfit === "thuong-phuc" && female;
    const mkLeg = (side: 1 | -1) => {
      const leg = new Group();
      leg.position.set(side * hipX, HIP_Y, 0);
      const bare = shorts || skirt;
      if (bare) {
        mesh(new CylinderGeometry(0.075, 0.062, 0.74, 6), mats.skin, leg, 0, -0.45);
      }
      if (shorts) {
        mesh(new CylinderGeometry(0.115, 0.125, 0.34, 6), mats.bottom, leg, 0, -0.17);
      } else if (!skirt) {
        mesh(new CylinderGeometry(0.1, 0.085, 0.8, 6), mats.bottom, leg, 0, -0.42);
      }
      mesh(new BoxGeometry(0.15, 0.1, 0.27), mats.shoe, leg, 0, -HIP_Y + 0.05, 0.04);
      group.add(leg);
      return leg;
    };
    const legL = mkLeg(1);
    const legR = mkLeg(-1);

    // Arms (pivot at the shoulder).
    const shortSleeve = outfit === "the-thao";
    const mkArm = (side: 1 | -1) => {
      const arm = new Group();
      arm.position.set(side * shoulderX, SHOULDER_Y, 0);
      mesh(new CapsuleGeometry(0.06, 0.42, 3, 6), mats.skin, arm, 0, -0.3);
      mesh(new SphereGeometry(0.068, 6, 5), mats.skin, arm, 0, -0.58);
      const sleeveH = shortSleeve ? 0.22 : 0.46;
      const sleeve = mesh(
        new CylinderGeometry(0.082, shortSleeve ? 0.088 : 0.07, sleeveH, 6),
        mats.top,
        arm,
        0,
        -sleeveH / 2 + 0.04,
      );
      sleeve.castShadow = true;
      mesh(new SphereGeometry(0.088, 6, 5), mats.top, arm, 0, 0.02);
      group.add(arm);
      return arm;
    };
    const armL = mkArm(1);
    const armR = mkArm(-1);

    // Head with face, hair and extras.
    const head = new Group();
    head.position.y = HEAD_Y;
    group.add(head);
    mesh(new SphereGeometry(0.21, 10, 8), mats.skin, head);
    mesh(new SphereGeometry(0.03, 5, 4), mats.eye, head, 0.075, 0.02, 0.19);
    mesh(new SphereGeometry(0.03, 5, 4), mats.eye, head, -0.075, 0.02, 0.19);
    const cap = new SphereGeometry(0.228, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58);
    cap.rotateX(-0.28);
    mesh(cap, mats.hair, head, 0, 0.01, -0.01);
    if (female) {
      // Long hair: a flat curtain down the back plus side locks.
      const back = new CapsuleGeometry(0.17, 0.42, 3, 8);
      back.scale(1, 1, 0.5);
      mesh(back, mats.hair, head, 0, -0.23, -0.12);
      mesh(new BoxGeometry(0.05, 0.3, 0.12), mats.hair, head, 0.2, -0.12, -0.02);
      mesh(new BoxGeometry(0.05, 0.3, 0.12), mats.hair, head, -0.2, -0.12, -0.02);
    }
    if (outfit === "hoang-gia") {
      const band = new CylinderGeometry(0.165, 0.175, 0.06, 10);
      mesh(band, mats.gold, head, 0, 0.21, 0);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        mesh(
          new ConeGeometry(0.035, 0.1, 4),
          mats.gold,
          head,
          Math.sin(a) * 0.155,
          0.29,
          Math.cos(a) * 0.155,
        );
      }
    }

    // Cape hangs behind the shoulders and swings a little when walking.
    let cape: Group | undefined;
    if (outfit === "hoang-gia") {
      cape = new Group();
      cape.position.set(0, SHOULDER_Y + 0.03, -0.17);
      mesh(new BoxGeometry(female ? 0.5 : 0.62, 1.0, 0.04), mats.cape, cape, 0, -0.5, -0.02);
      mesh(new BoxGeometry(female ? 0.5 : 0.62, 0.05, 0.05), mats.gold, cape, 0, -1.0, -0.02);
      group.add(cape);
    }

    for (const part of [upper, legL, legR, armL, armR, head, cape]) {
      if (part) mergeByMaterial(part, geos);
    }

    return { group, geos: [...geos], upper, head, legL, legR, armL, armR, cape };
  }

  function applyColors(l: AvatarLook) {
    mats.skin.color.set(l.colors.skin);
    mats.top.color.set(l.colors.top);
    mats.bottom.color.set(l.colors.bottom);
    mats.hair.color.set(l.colors.hair);
    mats.cape.color.copy(shade(l.colors.top, 0.75));
  }

  function rebuild(l: AvatarLook) {
    if (built) {
      root.remove(built.group);
      built.geos.forEach((g) => g.dispose());
    }
    built = build(l);
    root.add(built.group);
  }

  rebuild(look);

  let phase = 0;
  let blend = 0;
  let clock = 0;

  return {
    root,
    setLook(next) {
      const shapeChanged = next.body !== look.body || next.outfit !== look.outfit;
      look = next;
      applyColors(next);
      if (shapeChanged) rebuild(next);
    },
    parts() {
      return built
        ? {
            rig: built.group,
            upper: built.upper,
            head: built.head,
            armL: built.armL,
            armR: built.armR,
          }
        : undefined;
    },
    update(dt, speed, pose) {
      if (!built) return;
      clock += dt;
      const target = Math.min(1, speed / 1.5);
      blend += (target - blend) * Math.min(1, dt * 10);
      if (blend < 0.001) blend = 0;
      phase += dt * speed * STRIDE;

      const swing = Math.sin(phase) * 0.85 * blend;
      const idle = 1 - blend;
      const sway = Math.sin(clock * 1.4) * 0.05 * idle;
      const breath = Math.sin(clock * 2) * idle;

      built.legL.rotation.x = swing;
      built.legR.rotation.x = -swing;
      built.armL.rotation.x = -swing * 0.9 + sway;
      built.armR.rotation.x = swing * 0.9 - sway;
      let lz = 0.04 + 0.02 * breath;
      let rz = -0.04 - 0.02 * breath;

      // Pose layers: head turn, right-arm wave, both-arms cheer (each blended 0..1).
      built.head.rotation.y = pose?.headYaw ?? 0;
      const wave = clamp01(pose?.wave ?? 0);
      const cheer = clamp01(pose?.cheer ?? 0);
      if (wave > 0) {
        const a = -2.35 + Math.sin(clock * WAVE_HZ * Math.PI * 2) * 0.25;
        rz += (a - rz) * wave;
        built.armR.rotation.x *= 1 - wave;
      }
      if (cheer > 0) {
        const jitter = Math.sin(clock * 9) * 0.12;
        lz += (2.7 + jitter - lz) * cheer;
        rz += (-2.7 - jitter - rz) * cheer;
        built.armL.rotation.x *= 1 - cheer;
        built.armR.rotation.x *= 1 - cheer;
      }
      built.armL.rotation.z = lz;
      built.armR.rotation.z = rz;

      built.group.position.y =
        Math.abs(Math.sin(phase)) * 0.055 * blend + Math.abs(Math.sin(clock * 6)) * 0.04 * cheer;
      built.group.rotation.x = 0.13 * blend;
      built.upper.scale.set(1 + 0.012 * breath, 1 + 0.018 * breath, 1 + 0.012 * breath);
      built.head.position.y = HEAD_Y + 0.006 * breath;
      if (built.cape)
        built.cape.rotation.x = 0.05 + 0.3 * blend + Math.sin(phase * 2) * 0.05 * blend;
    },
    faceToward(yaw, dt) {
      const diff = wrapAngle(yaw - root.rotation.y);
      root.rotation.y += diff * (1 - Math.exp(-14 * dt));
    },
    dispose() {
      if (built) built.geos.forEach((g) => g.dispose());
      built = undefined;
      materials.forEach((m) => m.dispose());
      shadowMat.dispose();
      shadowGeo.dispose();
      shadowTex.dispose();
      root.clear();
    },
  };
}
