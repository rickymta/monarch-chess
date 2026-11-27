import {
  AnimationAction,
  AnimationClip,
  AnimationMixer,
  Color,
  DataTexture,
  Group,
  LinearFilter,
  LoopOnce,
  LoopRepeat,
  Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type MeshStandardMaterial,
  type Object3D,
  type SkinnedMesh,
  PlaneGeometry,
  Quaternion,
  RGBAFormat,
  Vector3,
  type BufferGeometry,
} from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import type { AvatarLook, BodyType } from "../avatar";
import {
  createCharacter as createProceduralCharacter,
  type Character as Procedural,
} from "../hall/character";
import { adaptClip, pelvisScaleFor, splitArms } from "./clip-adapt";
import { BodyRegionFilter, regionAttribute, shallowGeometryClone } from "./body-regions";
import { acquireGltf, cloneCharacterScene, loadGltf, release } from "./model-loader";
import {
  ANIMS_URL,
  BODY_HAIR,
  CAPE_SHADE,
  CLIP_NAMES,
  CLIP_SPEED,
  DEFAULT_HAIR,
  HAIR_GAIN,
  MESH,
  ONE_SHOT_CLIPS,
  SKIN_GAIN,
  characterUrl,
  npcUrl,
  type ClipName,
  type HairStyle,
  type Lod,
} from "./model-spec";

/**
 * glTF lobby character (spec: docs/superpowers/specs/2026-11-27-character-model-standard.md).
 * A superset of the procedural `hall/character.ts` API: `root` is usable at once (blob shadow),
 * the skinned model attaches when its files have loaded, and a load failure falls back to the
 * procedural character so the hall never shows nothing.
 */

/** Extra pose layered over idle / walk. All fields optional; absent = plain idle / walk. */
export interface CharacterPose {
  /** Head turn relative to the body, radians about the up axis (positive turns towards +x). */
  headYaw?: number;
  /** 0..1 blend of the right arm waving. */
  wave?: number;
  /** 0..1 blend of the whole body cheering. */
  cheer?: number;
  /** 0..1 blend of the talking gesture (only while standing). */
  talk?: number;
  /** 0..1 blend of the left arm holding something in front (cheer wins). */
  hold?: number;
}

/**
 * Rig parts accessories can be parented to. Each is a Group parented to a bone, with a local
 * rotation cancelling the bone's bind-pose rotation so in bind pose its axes match the character
 * root (+Y up, +Z forward). NOTE: the podium branch's accessory offsets were written against
 * the procedural parts and will be revisited after merge.
 */
export interface CharacterParts {
  rig: Group;
  upper: Group;
  head: Group;
  armL: Group;
  armR: Group;
  handL: Group;
  handR: Group;
}

export interface Character {
  root: Group;
  /** Resolves when the model is attached (or the fallback is in place). Never rejects. */
  ready: Promise<void>;
  setLook(look: AvatarLook): void;
  /** Replaces the visible hair style(s). */
  setHair(styles: HairStyle | readonly HairStyle[]): void;
  update(dt: number, speed: number, pose?: CharacterPose): void;
  /** Plays a one-off (or looping, with `once: false`) gesture; `play("idle")` stops it. */
  play(clip: ClipName, opts?: { fade?: number; once?: boolean }): void;
  /** Rig parts of the current instance; undefined until loaded (and for the fallback). */
  parts(): CharacterParts | undefined;
  faceToward(yaw: number, dt: number): void;
  /** Current action weights by name (diagnostics and tests). */
  debugWeights(): Record<string, number>;
  /** Visible skinned meshes and the triangles drawn for them (perf tooling). */
  debugStats(): { meshes: number; visibleMeshes: number; triangles: number };
  dispose(): void;
}

export interface CharacterOptions {
  quality?: "low" | "high";
  lod?: Lod;
  /** Hair style(s) shown; all listed are visible. */
  hair?: HairStyle | readonly HairStyle[];
  /** Default LOD when `lod` is not given: high quality uses 0 for the player, 1 otherwise. */
  role?: "player" | "npc" | "figure";
  /** Imported NPC model id (e.g. "npc-le-tan"): loads that file instead of char-<body>. */
  model?: string;
  onReady?: () => void;
}

const LOCO = ["idle", "walk", "run", "talk"] as const;
type Loco = (typeof LOCO)[number];
const WALK_ON = 0.3;
const RUN_FROM = 1.6;
const RUN_FULL = 2.2;
const WEIGHT_TAU = 0.2;
const MAX_HEAD_YAW = (65 * Math.PI) / 180;
const LOW_STEP = 1 / 30;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const clamp01 = (v: number) => clamp(v, 0, 1);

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

interface ClipBundle {
  full: AnimationClip;
  body: AnimationClip;
  armR: AnimationClip;
  armL: AnimationClip;
}

/** Adapted clips are shared by every instance of the same character file. */
const bundleCache = new WeakMap<GLTF, Map<ClipName, ClipBundle>>();

function bundlesFor(chars: GLTF, anims: GLTF): Map<ClipName, ClipBundle> {
  let hit = bundleCache.get(chars);
  if (hit) return hit;
  hit = new Map();
  // Clips embedded in the character file already fit its rig.
  const scale = anims === chars ? 1 : pelvisScaleFor(chars.scene);
  for (const name of CLIP_NAMES) {
    const src = anims.animations.find((c) => c.name === name);
    if (!src) continue;
    const full = adaptClip(src, scale);
    const { armR, armL, rest } = splitArms(full);
    hit.set(name, { full, body: rest, armR, armL });
  }
  bundleCache.set(chars, hit);
  return hit;
}

interface Action2 {
  body?: AnimationAction;
  arm?: AnimationAction;
  armL?: AnimationAction;
}

interface Instance {
  body: BodyType;
  url: string;
  model: Group;
  mixer: AnimationMixer;
  bundles: Map<ClipName, ClipBundle>;
  clones: Material[];
  geos: BufferGeometry[];
  filters: BodyRegionFilter[];
  outfits: Object3D[];
  hairs: Map<string, Object3D>;
  loco: Record<Loco, Action2>;
  waveArm?: AnimationAction;
  holdArm?: AnimationAction;
  cheer?: AnimationAction;
  armSpread: number;
  armL?: Object3D;
  armR?: Object3D;
  holdW: number;
  neck?: Object3D;
  head?: Object3D;
  parts: CharacterParts;
}

/** Top-most objects whose name matches; their subtrees are not searched again. */
function collect(root: Object3D, match: (name: string) => boolean): Object3D[] {
  const out: Object3D[] = [];
  const visit = (o: Object3D) => {
    if (o !== root && match(o.name)) {
      out.push(o);
      return;
    }
    o.children.forEach(visit);
  };
  visit(root);
  return out;
}

function meshesOf(o: Object3D): Mesh[] {
  const out: Mesh[] = [];
  o.traverse((c) => {
    if ((c as Mesh).isMesh) out.push(c as Mesh);
  });
  return out;
}

function hideRegionsOf(o: Object3D): number[] {
  const out: number[] = [];
  o.traverse((c) => {
    const h = c.userData?.hideRegions as unknown;
    if (Array.isArray(h)) out.push(...(h as number[]));
  });
  return out;
}

function armSpreadOf(o: Object3D): number {
  let m = 0;
  o.traverse((c) => {
    const v = c.userData?.armSpread as unknown;
    if (typeof v === "number" && v > m) m = v;
  });
  return m;
}

function makeAnchor(model: Group, bone: Object3D, name: string): Group {
  const rel = new Matrix4().copy(model.matrixWorld).invert().multiply(bone.matrixWorld);
  const q = new Quaternion();
  const s = new Vector3();
  rel.decompose(new Vector3(), q, s);
  const g = new Group();
  g.name = name;
  g.quaternion.copy(q).invert();
  g.scale.set(1 / s.x, 1 / s.y, 1 / s.z);
  bone.add(g);
  return g;
}

function tintMaterial(m: Material, look: AvatarLook): void {
  const c = (m as MeshStandardMaterial).color as Color | undefined;
  if (!c) return;
  const { colors } = look;
  switch (m.name) {
    case "M_Skin":
      c.set(colors.skin).multiplyScalar(SKIN_GAIN);
      break;
    case "M_Hair":
      c.set(colors.hair).multiplyScalar(HAIR_GAIN);
      break;
    case "M_Top":
      c.set(colors.top);
      break;
    case "M_Bottom":
      c.set(colors.bottom);
      break;
    case "M_Cape":
      c.set(colors.top).multiplyScalar(CAPE_SHADE);
      break;
  }
}

export function createCharacter(initial: AvatarLook, opts: CharacterOptions = {}): Character {
  const quality = opts.quality ?? "high";
  const role = opts.role ?? "player";
  const lod: Lod = opts.lod ?? (quality === "low" || role !== "player" ? 1 : 0);
  const npcModel = opts.model;
  const high = quality === "high";

  const root = new Group();
  root.name = "character-gltf";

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
  let shadowDisposed = false;
  const disposeShadow = () => {
    if (shadowDisposed) return;
    shadowDisposed = true;
    shadow.removeFromParent();
    shadowMat.dispose();
    shadowGeo.dispose();
    shadowTex.dispose();
  };

  let look = initial;
  let disposed = false;
  let inst: Instance | undefined;
  let fallback: Procedural | undefined;
  let loadingBody: BodyType | undefined;
  let settled = false;
  let resolveReady!: () => void;
  const ready = new Promise<void>((r) => (resolveReady = r));

  // Locomotion weights (smoothed), gesture state.
  const sm = { idle: 1, walk: 0, run: 0 };
  let gestureAction: AnimationAction | undefined;
  let gestureActive = false;
  let gestureFade = 0.25;
  let gestureW = 0;
  let pendingGesture: { name: ClipName; fade?: number; once?: boolean } | undefined;
  let acc = 0;

  function settle() {
    if (settled) return;
    settled = true;
    resolveReady();
    opts.onReady?.();
  }

  let hairWant: readonly HairStyle[] | undefined =
    opts.hair === undefined ? undefined : typeof opts.hair === "string" ? [opts.hair] : opts.hair;

  function hairStyles(l: AvatarLook): HairStyle[] {
    const ok = (hairWant ?? []).filter((h) => BODY_HAIR[l.body].includes(h));
    return ok.length ? ok : [DEFAULT_HAIR[l.body]];
  }

  function applyLook(i: Instance, l: AvatarLook) {
    // Outfit: only the chosen one is visible; its hide regions cut the body.
    const prefix = MESH.outfitPrefix(l.outfit);
    const hidden = new Set<number>();
    for (const o of i.outfits) {
      const on = o.name.startsWith(prefix);
      o.visible = on;
      if (on) hideRegionsOf(o).forEach((r) => hidden.add(r));
    }
    i.filters.forEach((f) => f.apply(hidden));
    i.armSpread = Math.max(0, ...i.outfits.filter((o) => o.visible).map(armSpreadOf));
    const styles = new Set(hairStyles(l).map((h) => MESH.hair(h)));
    for (const [name, o] of i.hairs) o.visible = styles.has(name);
    for (const m of i.clones) tintMaterial(m, l);
  }

  function buildInstance(chars: GLTF, anims: GLTF, body: BodyType, url: string): Instance {
    const model = cloneCharacterScene(chars);
    model.name = "rig";

    // Per-instance material clones (shared originals stay untouched) and Body geometry
    // (its index is rewritten per outfit).
    const matMap = new Map<Material, Material>();
    const clones: Material[] = [];
    const geos: BufferGeometry[] = [];
    const filters: BodyRegionFilter[] = [];
    const bodyNodes = collect(model, (n) => n === MESH.body);
    const bodyMeshes = new Set<Mesh>(bodyNodes.flatMap(meshesOf));
    for (const mesh of meshesOf(model)) {
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const next = list.map((m) => {
        let c = matMap.get(m);
        if (!c) {
          c = m.clone();
          matMap.set(m, c);
          clones.push(c);
        }
        return c;
      });
      mesh.material = Array.isArray(mesh.material) ? next : next[0]!;
      if (bodyMeshes.has(mesh) && regionAttribute(mesh.geometry)) {
        const g = shallowGeometryClone(mesh.geometry);
        geos.push(g);
        mesh.geometry = g;
        filters.push(new BodyRegionFilter(g));
      }
      // Skinned meshes keep a bounding sphere from the bind pose that does not follow the
      // animation; with one character on screen the cost of always drawing is negligible, so
      // culling is turned off rather than maintaining a padded sphere per mesh.
      mesh.frustumCulled = false;
      mesh.castShadow = high;
    }

    const outfits = collect(model, (n) => n.startsWith("Outfit_"));
    const hairs = new Map(collect(model, (n) => n.startsWith("Hair_")).map((o) => [o.name, o]));

    const mixer = new AnimationMixer(model);
    const bundles = bundlesFor(chars, anims);
    const mk = (c?: AnimationClip) => {
      if (!c) return undefined;
      const a = mixer.clipAction(c);
      a.setEffectiveWeight(0);
      a.play();
      return a;
    };
    const loco = {} as Record<Loco, Action2>;
    for (const n of LOCO) {
      const b = bundles.get(n);
      loco[n] = { body: mk(b?.body), arm: mk(b?.armR), armL: mk(b?.armL) };
    }
    const waveArm = mk(bundles.get("wave")?.armR);
    const holdArm = mk(bundles.get("hold")?.armL);
    const cheer = bundles.get("cheer") ? mixer.clipAction(bundles.get("cheer")!.full) : undefined;
    mixer.addEventListener("finished", (e) => {
      if ((e as unknown as { action: AnimationAction }).action === gestureAction)
        gestureActive = false;
    });

    // Rest pose anchors, captured before any animation runs.
    model.updateWorldMatrix(true, true);
    const bone = (n: string) => model.getObjectByName(n);
    const need = (n: string) => bone(n) ?? model;
    const parts: CharacterParts = {
      rig: model,
      upper: makeAnchor(model, need("spine_03"), "upper"),
      head: makeAnchor(model, need("Head"), "head"),
      armL: makeAnchor(model, need("upperarm_l"), "armL"),
      armR: makeAnchor(model, need("upperarm_r"), "armR"),
      handL: makeAnchor(model, need("hand_l"), "handL"),
      handR: makeAnchor(model, need("hand_r"), "handR"),
    };

    const i: Instance = {
      body,
      url,
      model,
      mixer,
      bundles,
      clones,
      geos,
      filters,
      outfits,
      hairs,
      loco,
      waveArm,
      holdArm,
      holdW: 0,
      cheer,
      armSpread: 0,
      armL: bone("upperarm_l"),
      armR: bone("upperarm_r"),
      neck: bone("neck_01"),
      head: bone("Head"),
      parts,
    };
    return i;
  }

  function destroyInstance(i: Instance) {
    i.mixer.stopAllAction();
    i.mixer.uncacheRoot(i.model);
    i.model.removeFromParent();
    i.clones.forEach((m) => m.dispose());
    // Disposing the per-instance geometry also drops the shared attribute buffers from the
    // renderer; they are re-uploaded on the next draw by whoever still uses them.
    i.geos.forEach((g) => g.dispose());
    release(i.url);
  }

  function useFallback() {
    if (disposed || fallback || inst) return;
    fallback = createProceduralCharacter(look);
    disposeShadow();
    root.add(fallback.root);
    settle();
  }

  function startGesture(i: Instance, g: { name: ClipName; fade?: number; once?: boolean }) {
    if (g.name === "idle") {
      gestureActive = false;
      return;
    }
    const bundle = i.bundles.get(g.name);
    if (!bundle) return;
    const once = g.once ?? ONE_SHOT_CLIPS.includes(g.name);
    const action = i.mixer.clipAction(bundle.full);
    if (gestureAction && gestureAction !== action) gestureAction.stop();
    gestureAction = action;
    action.setLoop(once ? LoopOnce : LoopRepeat, once ? 1 : Infinity);
    action.clampWhenFinished = once;
    action.reset();
    action.setEffectiveWeight(gestureW);
    action.play();
    gestureFade = Math.max(0.01, g.fade ?? 0.25);
    gestureActive = true;
  }

  function attach(chars: GLTF, anims: GLTF, body: BodyType, url: string) {
    const old = inst;
    const i = buildInstance(chars, anims, body, url);
    inst = i;
    root.add(i.model);
    if (old) destroyInstance(old);
    applyLook(i, look);
    if (pendingGesture) {
      startGesture(i, pendingGesture);
      pendingGesture = undefined;
    }
    settle();
  }

  /** Makes sure the instance matches `look.body`, loading the other file when needed. */
  function ensureBody() {
    if (disposed) return;
    if (inst && (npcModel || inst.body === look.body)) return;
    if (loadingBody === look.body) return;
    const body = look.body;
    const url = npcModel ? npcUrl(npcModel, lod) : characterUrl(body, lod);
    loadingBody = body;
    const p1 = acquireGltf(url);
    const both = p1.then(async (chars) => {
      const own = !!npcModel && chars.animations.length > 0;
      return [chars, own ? chars : await loadGltf(ANIMS_URL)] as const;
    });
    void both.then(
      ([chars, anims]) => {
        if (loadingBody === body) loadingBody = undefined;
        if (disposed || (!npcModel && look.body !== body)) {
          release(url);
          ensureBody();
          return;
        }
        try {
          attach(chars, anims, body, url);
        } catch {
          release(url);
          useFallback();
        }
      },
      () => {
        // If only the animations failed, the character file still holds a reference.
        void p1.then(
          () => release(url),
          () => undefined,
        );
        if (loadingBody === body) loadingBody = undefined;
        if (!inst) useFallback();
        else settle();
      },
    );
  }

  ensureBody();

  const q1 = new Quaternion();
  const q2 = new Quaternion();
  const qDelta = new Quaternion();
  const q3 = new Quaternion();
  const fwd = new Vector3();
  const UP = new Vector3(0, 1, 0);

  function turnBone(bone: Object3D | undefined, axis: Vector3, angle: number) {
    if (!bone?.parent) return;
    bone.parent.updateWorldMatrix(true, false);
    bone.parent.getWorldQuaternion(q1); // parent frame
    q2.setFromAxisAngle(axis, angle); // rotation in world space
    // delta = parent⁻¹ · R · parent, so the bone turns about the world up axis.
    qDelta.copy(q1).invert().multiply(q2).multiply(q1);
    bone.quaternion.premultiply(qDelta);
  }

  function step(i: Instance, dt: number, speed: number, pose?: CharacterPose) {
    // Locomotion targets sum to 1: idle -> walk -> run, continuously.
    const a = clamp01(speed / WALK_ON);
    const b = clamp01((speed - RUN_FROM) / (RUN_FULL - RUN_FROM));
    const k = 1 - Math.exp(-dt / WEIGHT_TAU);
    sm.idle += (1 - a - sm.idle) * k;
    sm.walk += (a * (1 - b) - sm.walk) * k;
    sm.run += (a * b - sm.run) * k;

    if (gestureAction) {
      const target = gestureActive ? 1 : 0;
      gestureW = clamp01(gestureW + clamp(target - gestureW, -dt / gestureFade, dt / gestureFade));
      if (!gestureActive && gestureW <= 0) {
        gestureAction.stop();
        gestureAction = undefined;
      } else gestureAction.setEffectiveWeight(gestureW);
    }
    const g = gestureAction ? gestureW : 0;
    const c = i.cheer ? clamp01(pose?.cheer ?? 0) : 0;
    const w = i.waveArm ? clamp01(pose?.wave ?? 0) : 0;
    const tk = clamp01(pose?.talk ?? 0);
    const h = i.holdArm ? clamp01(pose?.hold ?? 0) : 0;
    i.holdW = h;
    const f = (1 - g) * (1 - c);

    const shares: Record<Loco, number> = {
      idle: sm.idle * (1 - tk),
      talk: sm.idle * tk,
      walk: sm.walk,
      run: sm.run,
    };
    for (const n of LOCO) {
      i.loco[n].body?.setEffectiveWeight(f * shares[n]);
      i.loco[n].arm?.setEffectiveWeight(f * shares[n] * (1 - w));
      i.loco[n].armL?.setEffectiveWeight(f * shares[n] * (1 - h));
    }
    i.loco.walk.body?.setEffectiveTimeScale(clamp(speed / CLIP_SPEED.walk, 0.6, 1.6));
    i.loco.walk.arm?.setEffectiveTimeScale(clamp(speed / CLIP_SPEED.walk, 0.6, 1.6));
    i.loco.run.body?.setEffectiveTimeScale(clamp(speed / CLIP_SPEED.run, 0.6, 1.4));
    i.loco.run.arm?.setEffectiveTimeScale(clamp(speed / CLIP_SPEED.run, 0.6, 1.4));

    const drive = (act: AnimationAction | undefined, weight: number) => {
      if (!act) return;
      if (weight > 0.001) {
        if (!act.isRunning()) {
          act.reset();
          act.play();
        }
        act.setEffectiveWeight(weight);
      } else if (act.isRunning()) act.stop();
    };
    drive(i.waveArm, f * w);
    drive(i.holdArm, f * h);
    drive(i.cheer, c * (1 - g));

    i.mixer.update(dt);

    if (i.armSpread > 0 && c < 1) {
      const a = i.armSpread * (1 - c);
      i.model.updateWorldMatrix(true, true);
      i.model.getWorldQuaternion(q3);
      fwd.set(0, 0, 1).applyQuaternion(q3);
      turnBone(i.armL, fwd, a * (1 - h));
      turnBone(i.armR, fwd, -a);
    }

    const yaw = clamp(pose?.headYaw ?? 0, -MAX_HEAD_YAW, MAX_HEAD_YAW);
    if (yaw !== 0) {
      i.model.updateWorldMatrix(true, true);
      turnBone(i.neck, UP, yaw * 0.4);
      turnBone(i.head, UP, yaw * 0.6);
    }
  }

  return {
    root,
    ready,
    setLook(next) {
      look = next;
      if (disposed) return;
      if (fallback) {
        fallback.setLook(next);
        return;
      }
      if (!inst) return; // applied on attach
      if (npcModel) return; // imported models have a fixed look
      if (inst.body !== next.body) ensureBody();
      else applyLook(inst, next);
    },
    setHair(styles) {
      hairWant = typeof styles === "string" ? [styles] : styles;
      if (inst) applyLook(inst, look);
    },
    update(dt, speed, pose) {
      if (fallback) {
        fallback.update(dt, speed);
        return;
      }
      if (!inst) return;
      if (!high) {
        acc += dt;
        if (acc < LOW_STEP) return;
        dt = acc;
        acc = 0;
      }
      step(inst, dt, speed, pose);
    },
    play(name, o) {
      const g = { name, ...o };
      if (inst) startGesture(inst, g);
      else pendingGesture = g;
    },
    parts() {
      return inst?.parts;
    },
    faceToward(yaw, dt) {
      const diff = wrapAngle(yaw - root.rotation.y);
      root.rotation.y += diff * (1 - Math.exp(-14 * dt));
    },
    debugWeights() {
      const out: Record<string, number> = {};
      if (!inst) return out;
      for (const n of LOCO) {
        out[n] = inst.loco[n].body?.getEffectiveWeight() ?? 0;
        out[`${n}.armL`] = inst.loco[n].armL?.getEffectiveWeight() ?? 0;
        out[`${n}.armR`] = inst.loco[n].arm?.getEffectiveWeight() ?? 0;
      }
      out.hold = inst.holdArm?.isRunning() ? inst.holdArm.getEffectiveWeight() : 0;
      out.wave = inst.waveArm?.isRunning() ? inst.waveArm.getEffectiveWeight() : 0;
      out.cheer = inst.cheer?.isRunning() ? inst.cheer.getEffectiveWeight() : 0;
      out.gesture = gestureAction ? gestureW : 0;
      return out;
    },
    debugStats() {
      const out = { meshes: 0, visibleMeshes: 0, triangles: 0 };
      if (!inst) return out;
      const shown = (o: Object3D) => {
        for (let p: Object3D | null = o; p && p !== inst!.model.parent; p = p.parent)
          if (!p.visible) return false;
        return true;
      };
      inst.model.traverse((o) => {
        if (!(o as SkinnedMesh).isSkinnedMesh) return;
        out.meshes++;
        if (!shown(o)) return;
        out.visibleMeshes++;
        const g = (o as SkinnedMesh).geometry;
        out.triangles += (g.index ? g.index.count : g.getAttribute("position").count) / 3;
      });
      return out;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (inst) destroyInstance(inst);
      inst = undefined;
      fallback?.dispose();
      fallback = undefined;
      disposeShadow();
      root.removeFromParent();
      root.clear();
      settle();
    },
  };
}
