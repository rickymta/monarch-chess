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
  CapsuleGeometry,
  PlaneGeometry,
  Sphere,
  Quaternion,
  type SkinnedMesh,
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
import type { Retarget } from "./clip-adapt";
import { adaptClip, pelvisScaleFor, restPoseOf, splitArms } from "./clip-adapt";
import { BodyRegionFilter, regionAttribute, shallowGeometryClone } from "./body-regions";
import { acquireGltf, cloneCharacterScene, loadGltf, release } from "./model-loader";
import {
  ANIMS_URL,
  ANIM_REST_PELVIS,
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
  /** Invisible capsule for picking; the skinned meshes themselves are not raycastable. */
  pickProxy: Object3D;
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
  /**
   * Real shadow-map casting. Defaults to high quality + player only: NPCs and podium figures keep
   * their blob shadow, which saves a shadow pass per skinned mesh.
   */
  castShadow?: boolean;
  /** Imported NPC model id (e.g. "npc-le-tan"): loads that file instead of char-<body>. */
  model?: string;
  /** Seconds to seek looping clips to on attach, so characters do not animate in lockstep. */
  phase?: number;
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

/** Blob shadow and pick-proxy resources, shared by every character and freed with the last. */
let shared:
  | {
      tex: DataTexture;
      mat: MeshBasicMaterial;
      geo: PlaneGeometry;
      proxyGeo: BufferGeometry;
      proxyMat: MeshBasicMaterial;
      refs: number;
    }
  | undefined;

function acquireShared() {
  if (!shared) {
    const tex = blobTexture();
    const geo = new PlaneGeometry(1.2, 1.2);
    geo.rotateX(-Math.PI / 2);
    // Radius 0.35 + cylinder 1.1 = 1.8 m tall; centred 0.9 above the feet.
    const proxyGeo = new CapsuleGeometry(0.35, 1.1, 2, 8);
    proxyGeo.translate(0, 0.9, 0);
    shared = {
      tex,
      geo,
      proxyGeo,
      // `visible = false` on the material: never drawn, never casts a shadow, but still
      // raycastable (Raycaster ignores `material.visible` and checks no layers beyond 0).
      proxyMat: Object.assign(new MeshBasicMaterial(), { visible: false }),
      mat: new MeshBasicMaterial({
        map: tex,
        color: "#000000",
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      }),
      refs: 0,
    };
  }
  shared.refs++;
  return shared;
}

function releaseShared() {
  if (!shared || --shared.refs > 0) return;
  shared.tex.dispose();
  shared.mat.dispose();
  shared.geo.dispose();
  shared.proxyGeo.dispose();
  shared.proxyMat.dispose();
  shared = undefined;
}

const TINTED = new Set(["M_Skin", "M_Hair", "M_Top", "M_Bottom", "M_Cape"]);
const noRaycast = () => undefined;
const BOUND_CENTER = new Vector3(0, 0.95, 0);
const BOUND_RADIUS = 1.3;

// Scratch objects for `step` (no allocation per frame).
const q1 = new Quaternion();
const q2 = new Quaternion();
const qDelta = new Quaternion();
const q3 = new Quaternion();
const fwd = new Vector3();
const tmpV = new Vector3();
const tmpV2 = new Vector3();
const UP = new Vector3(0, 1, 0);
const SHARES: Record<Loco, number> = { idle: 0, walk: 0, run: 0, talk: 0 };

function drive(act: AnimationAction | undefined, weight: number) {
  if (!act) return;
  if (weight > 0.001) {
    if (!act.isRunning()) {
      act.reset();
      act.play();
    }
    act.setEffectiveWeight(weight);
  } else if (act.isRunning()) act.stop();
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
  let scale = 1;
  let retarget: Retarget | undefined;
  // Clips embedded in the character file already fit its rig.
  if (anims !== chars) {
    scale = pelvisScaleFor(chars.scene);
    const animRest = restPoseOf(anims.scene);
    if (animRest.quats.size > 0) {
      animRest.pelvis ??= new Vector3(...ANIM_REST_PELVIS);
      retarget = { anim: animRest, char: restPoseOf(chars.scene) };
    }
  }
  for (const name of CLIP_NAMES) {
    const src = anims.animations.find((c) => c.name === name);
    if (!src) continue;
    const full = adaptClip(src, scale, retarget);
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
  /** Bones that get pose offsets (neck, head, arms) and the animated rotation to restore. */
  offBones: Object3D[];
  saved: Quaternion[];
  offsetApplied: boolean;
  gestureClips: Map<ClipName, AnimationClip>;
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
  const castShadow = opts.castShadow ?? (high && role === "player");

  const root = new Group();
  root.name = "character-gltf";

  const res = acquireShared();
  let resReleased = false;
  const shadow = new Mesh(res.geo, res.mat);
  shadow.position.y = 0.02;
  shadow.renderOrder = 1;
  // Never a click target: it would make the ground around a figure pick the figure.
  shadow.userData.noPick = true;
  root.add(shadow);
  const pickProxy = new Mesh(res.proxyGeo, res.proxyMat);
  pickProxy.name = "pick-proxy";
  pickProxy.userData.pickProxy = true;
  root.add(pickProxy);
  const dropShared = () => {
    if (resReleased) return;
    resReleased = true;
    releaseShared();
  };

  let look = initial;
  let disposed = false;
  let inst: Instance | undefined;
  let fallback: Procedural | undefined;
  let loadingBody: BodyType | undefined;
  let settled = false;
  let resolveReady!: () => void;
  const ready = new Promise<void>((r) => (resolveReady = r));

  // Locomotion weights (smoothed), gesture state. A gesture switch crossfades from `prevAction`
  // (share 1 - xf) to `gestureAction` (share xf); the pair's total weight is `gestureW`.
  const sm = { idle: 1, walk: 0, run: 0 };
  let gestureAction: AnimationAction | undefined;
  let prevAction: AnimationAction | undefined;
  let xf = 1;
  let gestureActive = false;
  let gestureFade = 0.25;
  let gestureW = 0;
  type GestureReq = { name: ClipName; fade?: number; once?: boolean };
  let pendingGesture: GestureReq | undefined;
  let lastGesture: GestureReq | undefined;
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
    let spread = 0;
    for (const o of i.outfits) {
      const on = o.name.startsWith(prefix);
      o.visible = on;
      if (on) {
        hideRegionsOf(o).forEach((r) => hidden.add(r));
        spread = Math.max(spread, armSpreadOf(o));
      }
    }
    i.filters.forEach((f) => f.apply(hidden));
    i.armSpread = spread;
    const styles = new Set(hairStyles(l).map((h) => MESH.hair(h)));
    for (const [name, o] of i.hairs) o.visible = styles.has(name);
    for (const m of i.clones) tintMaterial(m, l);
  }

  function buildInstance(chars: GLTF, anims: GLTF, body: BodyType, url: string): Instance {
    const model = cloneCharacterScene(chars);
    model.name = "rig";
    model.updateWorldMatrix(true, true);
    const modelInv = new Matrix4().copy(model.matrixWorld).invert();

    // Only the tinted materials are cloned per instance; the rest are shared. The Body geometry
    // is cloned shallowly because its index is rewritten per outfit.
    const matMap = new Map<Material, Material>();
    const clones: Material[] = [];
    const filters: BodyRegionFilter[] = [];
    const bodyNodes = collect(model, (n) => n === MESH.body);
    const bodyMeshes = new Set<Mesh>(bodyNodes.flatMap(meshesOf));
    for (const mesh of meshesOf(model)) {
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const next = list.map((m) => {
        if (!TINTED.has(m.name)) return m;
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
        filters.push(new BodyRegionFilter(g, mesh.geometry));
        mesh.geometry = g;
      }
      // Picking goes through `pickProxy`; the skinned meshes never take part.
      mesh.raycast = noRaycast;
      // Culling stays on, but three would derive a bounding sphere from the pose at the time of
      // the first draw: `Frustum.intersectsObject` uses `SkinnedMesh.boundingSphere` and only
      // calls `computeBoundingSphere()` while it is null. A padded sphere (1.3 m around the
      // body centre, expressed in the mesh's local space) is set up front, so it is never
      // recomputed and covers every pose including raised arms.
      const sk = mesh as SkinnedMesh;
      if (sk.isSkinnedMesh) {
        const inv = new Matrix4().copy(modelInv).multiply(mesh.matrixWorld).invert();
        const scale = tmpV.setFromMatrixScale(inv);
        sk.boundingSphere = new Sphere(
          BOUND_CENTER.clone().applyMatrix4(inv),
          BOUND_RADIUS * Math.max(scale.x, scale.y, scale.z),
        );
      }
      mesh.frustumCulled = true;
      mesh.castShadow = castShadow;
    }

    const outfits = collect(model, (n) => n.startsWith("Outfit_"));
    const hairs = new Map(collect(model, (n) => n.startsWith("Hair_")).map((o) => [o.name, o]));

    const mixer = new AnimationMixer(model);
    const bundles = bundlesFor(chars, anims);
    const phase = opts.phase ?? 0;
    const mk = (c?: AnimationClip) => {
      if (!c) return undefined;
      const a = mixer.clipAction(c);
      a.setEffectiveWeight(0);
      a.play();
      if (phase > 0 && c.duration > 0) a.time = phase % c.duration;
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
    const offBones = ["neck_01", "Head", "upperarm_l", "upperarm_r"]
      .map(bone)
      .filter((b): b is Object3D => !!b);

    return {
      body,
      url,
      model,
      mixer,
      bundles,
      clones,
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
      offBones,
      saved: offBones.map((b) => b.quaternion.clone()),
      offsetApplied: false,
      gestureClips: new Map(),
    };
  }

  function destroyInstance(i: Instance) {
    i.mixer.stopAllAction();
    i.mixer.uncacheRoot(i.model);
    i.model.removeFromParent();
    i.clones.forEach((m) => m.dispose());
    // Only the per-instance index buffers are freed; the vertex buffers are shared.
    i.filters.forEach((f) => f.dispose());
    release(i.url);
  }

  function switchToFallback() {
    if (disposed || fallback || inst) return;
    fallback = createProceduralCharacter(look);
    shadow.removeFromParent(); // the procedural character has its own blob
    root.add(fallback.root);
    settle();
  }

  function startGesture(i: Instance, g: GestureReq) {
    if (g.name === "idle") {
      gestureActive = false;
      return;
    }
    const bundle = i.bundles.get(g.name);
    if (!bundle) return;
    const once = g.once ?? ONE_SHOT_CLIPS.includes(g.name);
    // A private clip copy, so a gesture never shares its action with a pose layer
    // (`play("cheer")` vs `pose.cheer`).
    let clip = i.gestureClips.get(g.name);
    if (!clip) i.gestureClips.set(g.name, (clip = bundle.full.clone()));
    const action = i.mixer.clipAction(clip);
    if (gestureAction && gestureAction !== action && gestureW > 0) {
      prevAction?.stop();
      prevAction = gestureAction;
      xf = 0;
    } else {
      if (gestureAction && gestureAction !== action) gestureAction.stop();
      xf = 1;
    }
    gestureAction = action;
    action.setLoop(once ? LoopOnce : LoopRepeat, once ? 1 : Infinity);
    action.clampWhenFinished = once;
    action.reset();
    action.setEffectiveWeight(gestureW * xf);
    action.play();
    gestureFade = Math.max(0.01, g.fade ?? 0.25);
    gestureActive = true;
    lastGesture = g;
  }

  function attach(chars: GLTF, anims: GLTF, body: BodyType, url: string) {
    let i: Instance;
    try {
      i = buildInstance(chars, anims, body, url);
    } catch {
      // Nothing was committed: drop the reference taken for this file only.
      release(url);
      if (!inst) switchToFallback();
      else settle();
      return;
    }
    const old = inst;
    // Gesture actions belonged to the old mixer: restart the running gesture on the new one.
    const resume = pendingGesture ?? (old && gestureActive ? lastGesture : undefined);
    gestureAction = undefined;
    prevAction = undefined;
    gestureActive = false;
    gestureW = 0;
    xf = 1;
    pendingGesture = undefined;
    inst = i;
    root.add(i.model);
    if (old) destroyInstance(old);
    applyLook(i, look);
    if (resume) startGesture(i, resume);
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
        attach(chars, anims, body, url);
      },
      () => {
        // Only the animations failed: the character file's reference (taken by `p1`) is ours
        // alone to drop. If `p1` itself failed, `acquireGltf` already released it.
        void p1.then(
          () => release(url),
          () => undefined,
        );
        if (loadingBody === body) loadingBody = undefined;
        if (!inst) switchToFallback();
        else settle();
      },
    );
  }

  ensureBody();

  /**
   * Turns `bone` by `angle` about the world `axis`. `pw` is the bone parent's world rotation
   * (read from the single world-matrix update of this step).
   */
  function turn(bone: Object3D, pw: Quaternion, axis: Vector3, angle: number) {
    q2.setFromAxisAngle(axis, angle);
    // delta = parent⁻¹ · R · parent, so the bone turns about the world axis.
    qDelta.copy(pw).invert().multiply(q2).multiply(pw);
    bone.quaternion.premultiply(qDelta);
  }

  function parentWorld(bone: Object3D, out: Quaternion): Quaternion {
    if (!bone.parent) return out.identity();
    bone.parent.matrixWorld.decompose(tmpV, out, fwd);
    return out;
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
      if (prevAction) {
        xf = Math.min(1, xf + dt / gestureFade);
        if (xf >= 1) {
          prevAction.stop();
          prevAction = undefined;
        }
      }
      if (!gestureActive && gestureW <= 0) {
        gestureAction.stop();
        prevAction?.stop();
        gestureAction = undefined;
        prevAction = undefined;
      } else {
        gestureAction.setEffectiveWeight(gestureW * xf);
        prevAction?.setEffectiveWeight(gestureW * (1 - xf));
      }
    }
    const g = gestureAction ? gestureW : 0;
    const c = i.cheer ? clamp01(pose?.cheer ?? 0) : 0;
    const w = i.waveArm ? clamp01(pose?.wave ?? 0) : 0;
    const tk = clamp01(pose?.talk ?? 0);
    const h = i.holdArm ? clamp01(pose?.hold ?? 0) : 0;
    i.holdW = h;
    const f = (1 - g) * (1 - c);

    SHARES.idle = sm.idle * (1 - tk);
    SHARES.talk = sm.idle * tk;
    SHARES.walk = sm.walk;
    SHARES.run = sm.run;
    for (const n of LOCO) {
      const l = i.loco[n];
      l.body?.setEffectiveWeight(f * SHARES[n]);
      l.arm?.setEffectiveWeight(f * SHARES[n] * (1 - w));
      l.armL?.setEffectiveWeight(f * SHARES[n] * (1 - h));
    }
    const ws = clamp(speed / CLIP_SPEED.walk, 0.6, 1.6);
    const rs = clamp(speed / CLIP_SPEED.run, 0.6, 1.4);
    const lw = i.loco.walk;
    const lr = i.loco.run;
    lw.body?.setEffectiveTimeScale(ws);
    lw.arm?.setEffectiveTimeScale(ws);
    lw.armL?.setEffectiveTimeScale(ws);
    lr.body?.setEffectiveTimeScale(rs);
    lr.arm?.setEffectiveTimeScale(rs);
    lr.armL?.setEffectiveTimeScale(rs);

    drive(i.waveArm, f * w);
    drive(i.holdArm, f * h);
    drive(i.cheer, c * (1 - g));

    // Offsets (head turn, arm spread) are applied on top of the animated pose after the mixer.
    // The mixer does not rewrite a bone whose animated value did not change, so the previous
    // offset is undone first (back to the saved animated rotation) to keep offsets from
    // stacking.
    if (i.offsetApplied) {
      i.offBones.forEach((bn, n) => bn.quaternion.copy(i.saved[n]!));
      i.offsetApplied = false;
    }
    i.mixer.update(dt);

    const spread = i.armSpread > 0 && c < 1 ? i.armSpread * (1 - c) : 0;
    const yaw = clamp(pose?.headYaw ?? 0, -MAX_HEAD_YAW, MAX_HEAD_YAW);
    if (spread === 0 && yaw === 0) return;
    i.offBones.forEach((bn, n) => i.saved[n]!.copy(bn.quaternion));
    i.offsetApplied = true;
    i.model.updateWorldMatrix(true, true);
    if (spread > 0) {
      i.model.matrixWorld.decompose(tmpV, q3, fwd);
      fwd.set(0, 0, 1).applyQuaternion(q3);
      const axis = tmpV2.copy(fwd);
      if (i.armL) turn(i.armL, parentWorld(i.armL, q1), axis, spread * (1 - h));
      if (i.armR) turn(i.armR, parentWorld(i.armR, q1), axis, -spread);
    }
    if (yaw !== 0 && i.neck && i.head) {
      // The head's parent is the neck, which turns first: rotate its world frame accordingly.
      const pn = parentWorld(i.neck, q1);
      turn(i.neck, pn, UP, yaw * 0.4);
      i.neck.matrixWorld.decompose(tmpV, q3, fwd);
      q3.premultiply(q2.setFromAxisAngle(UP, yaw * 0.4)); // neck world rotation after its turn
      turn(i.head, q3, UP, yaw * 0.6);
    }
  }

  return {
    root,
    ready,
    pickProxy,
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
      shadow.removeFromParent();
      pickProxy.removeFromParent();
      dropShared();
      root.removeFromParent();
      root.clear();
      settle();
    },
  };
}
