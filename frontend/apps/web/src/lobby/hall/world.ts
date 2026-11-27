import {
  ACESFilmicToneMapping,
  AmbientLight,
  Box3,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  MOUSE,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  Plane,
  PointLight,
  Raycaster,
  RingGeometry,
  Scene,
  TOUCH,
  Vector2,
  Vector3,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
  type Object3D,
  type Texture,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { PieceCode } from "@/catalog/types";
import { buildTemplates, loadModel, type PieceResources } from "@/board/three/pieces";
import type { AvatarLook } from "../avatar";
import { zoneAt, type LobbyZone } from "../zones";
import { createCharacter } from "../models/character-model";
import { createActors } from "./actors";
import {
  clampToHall,
  isTap,
  keyToDir,
  moveVector,
  resolveObstacles,
  steerAround,
  angleDelta,
  zoneViewYaw,
  stepToward,
  type Dir,
  type Keys,
  type Obstacle,
  type PointerSample,
} from "./controls";
import { doorSpot } from "../scenes/door";
import { mayEnterZone } from "../scenes/hall-nav";
import { createSceneSwitch, type InteriorInfo } from "../scenes/scene-switch";
import { planExit, planWalk } from "../scenes/transition";
import type { PodiumFigure } from "./podium";
import { STATUE } from "./layout";
import { PAD_HEIGHT, padYaw } from "./props";
import { buildLegacyHall, type LegacyHall } from "./legacy-hall";
import { createEnvLoader } from "./env-state";
import { buildHallEnv, type HallEnv } from "../env/hall-env";
import {
  acquireEnvironmentMap,
  loadEnvAssets,
  releaseEnvironmentMap,
  type EnvAssets,
} from "../env/env-assets";

export interface HallOptions {
  zones: readonly LobbyZone[];
  look: AvatarLook;
  playerName: string;
  /** Optional catalog piece model for the centre statue (king). */
  statue?: { url: string; nodes: Record<PieceCode, string> };
  quality: "low" | "high";
  onZoneChange(id: string | null): void;
  /**
   * A walk target went away: arrival, giving up against an obstacle, a movement key, or a floor
   * click replacing it. Not fired when `walkTo` replaces a target.
   */
  onWalkEnd?(): void;
  /**
   * Each drawn frame: CSS-pixel positions (relative to host) of zone labels, the player's name
   * tag and the podium figures' heads (indexed like the figures given to `setPodium`); null when
   * off-screen or behind the camera.
   */
  onOverlay(frame: {
    zones: Record<string, { x: number; y: number } | null>;
    player: { x: number; y: number } | null;
    podium: ({ x: number; y: number } | null)[];
  }): void;
  /** A podium figure was tapped. */
  onPodiumPick?(userId: string): void;
  /**
   * The player is inside an interior zone scene (after the fade, with where the board and the NPC
   * are on screen), or back in the hall (null). Also fired when the layout changes (resize).
   */
  onInterior?(info: InteriorInfo | null): void;
  /** The hall (kit or fallback) is built and its first frame is drawn. */
  onEnvReady?(): void;
  /** The GPU dropped the WebGL context (the hall stops drawing). */
  onContextLost?(): void;
}

export interface HallHandle {
  setLook(look: AvatarLook): void;
  walkTo(zoneId: string): void;
  /**
   * CSS pixels of the hall covered by an overlay on the right (desktop drawer) and bottom
   * (mobile sheet). The view slides so the player stays centred in the uncovered part.
   */
  setInset(right: number, bottom: number): void;
  /** Sets who stands on the leaderboard podium (no-op if the hall has no podium zone). */
  setPodium(figures: readonly PodiumFigure[]): void;
  /** Leaves the interior scene of the current zone (fade back to the hall); no-op elsewhere. */
  exitZone(): void;
  focus(): void;
  dispose(): void;
}

/** Units: 1 = 1 metre-ish; the character is 1.75 tall. Everything below is in those units. */
const SPEED = 4.2;
const PLAYER_RADIUS = 0.45;
const CAMERA = {
  fov: 45,
  start: 13,
  startPolar: 0.82,
  min: 6,
  max: 20,
  minPolar: 0.45,
  maxPolar: 1.2,
} as const;
const TARGET_HEIGHT = 1.2;
const IDLE_FRAME_MS = 66;
/** How long the hall waits for the environment kit before building the procedural hall. */
const ENV_TIMEOUT_MS = 12000;
const LABEL_Y = 3.4;
const HEAD_Y = 2.2;
const ARIA_LABEL =
  "Đại sảnh 3D. Dùng phím W A S D hoặc mũi tên để đi, bấm lên sàn để đi tới, kéo chuột phải để xoay camera.";

const floorPlane = new Plane(new Vector3(0, 1, 0), 0);

function shouldIgnoreKeys(e: KeyboardEvent, host: HTMLElement): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return true;
  const t = e.target;
  if (!(t instanceof HTMLElement)) return !(t === document || t === window);
  if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return true;
  if (t.closest("[data-hall-ignore-keys]")) return true;
  return !(t === document.body || host.contains(t));
}

export async function mountHall(host: HTMLElement, opts: HallOptions): Promise<HallHandle> {
  const high = opts.quality === "high";
  const renderer = new WebGLRenderer({
    antialias: high,
    powerPreference: "high-performance",
  });
  const canvas = renderer.domElement;
  const maxPixelRatio = high ? 2 : 1.5;

  // Everything created below is registered here and freed in dispose().
  const geos: BufferGeometry[] = [];
  const mats: Material[] = [];
  const texs: Texture[] = [];
  const geo = <G extends BufferGeometry>(g: G) => (geos.push(g), g);
  const mat = <M extends Material>(m: M) => (mats.push(m), m);

  const scene = new Scene();
  scene.background = new Color(0x0a1213);
  scene.fog = new Fog(0x0a1213, 28, 75);

  const camera = new PerspectiveCamera(CAMERA.fov, 1, 0.1, 140);
  const controls = new OrbitControls(camera, canvas);
  controls.mouseButtons = { LEFT: null, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE };
  controls.touches = { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_ROTATE };
  controls.enablePan = false;
  controls.enableDamping = false;
  controls.rotateSpeed = 0.6;
  controls.minDistance = CAMERA.min;
  controls.maxDistance = CAMERA.max;
  controls.minPolarAngle = CAMERA.minPolar;
  controls.maxPolarAngle = CAMERA.maxPolar;
  controls.target.set(0, TARGET_HEIGHT, 0);
  camera.position.set(
    0,
    TARGET_HEIGHT + CAMERA.start * Math.cos(CAMERA.startPolar),
    CAMERA.start * Math.sin(CAMERA.startPolar),
  );
  controls.update();

  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", ARIA_LABEL);
  canvas.setAttribute("role", "application");
  canvas.style.cssText = "display:block;width:100%;height:100%;outline:none;touch-action:none";
  host.prepend(canvas);

  if (high) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
  }

  // ---- Lights -------------------------------------------------------------------------------
  // Legacy values; `applyLighting(true)` re-tunes them for the kit, whose IBL adds ambient light.
  const hemi = new HemisphereLight(0xcfe8e4, 0x182321, 1.05);
  const ambient = new AmbientLight(0x6f8f8c, 0.25);
  scene.add(hemi, ambient);
  const sun = new DirectionalLight(0xffefd2, 2.1);
  sun.position.set(8, 16, 6);
  if (high) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    const s = 13;
    Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: 50 });
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.03;
  }
  scene.add(sun, sun.target);
  const statueLight = new PointLight(0xffd9a3, 15, 12, 1.6);
  statueLight.position.set(STATUE.x, 4.5, STATUE.z);
  const portalLight = new PointLight(0x5fd6b8, 14, 12, 1.8);
  portalLight.position.set(0, 4.2, -9);
  scene.add(statueLight, portalLight);
  /**
   * Warm palace lighting for the kit. Until the IBL has loaded the fill lights keep their legacy
   * strength (the hall must not be dark meanwhile); with it they drop, since IBL carries ambient.
   */
  function applyLighting(ibl: boolean) {
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    scene.background = new Color(0x17110d);
    scene.fog = new Fog(0x17110d, 32, 85);
    hemi.color.set(0xfff0dc);
    hemi.groundColor.set(0x2a1f18);
    hemi.intensity = ibl ? 0.35 : 1.0;
    ambient.color.set(0xb89c80);
    ambient.intensity = ibl ? 0.08 : 0.3;
    sun.color.set(0xffe2b8);
    sun.intensity = 2.6;
    if (high) sun.shadow.mapSize.set(2048, 2048);
    statueLight.color.set(0xffd9a3);
    statueLight.intensity = 6;
    scene.remove(portalLight);
  }

  const obstacles: Obstacle[] = [];

  // ---- Zone NPCs and podium figures -----------------------------------------------------------
  const actors = createActors(opts.zones, opts.quality);
  scene.add(actors.root);
  obstacles.push(...actors.obstacles);

  // ---- Centre statue (the pedestal is part of the environment, built when it is ready) ---------
  const statueHolder = new Group();
  statueHolder.position.set(STATUE.x, 0.78, STATUE.z);
  scene.add(statueHolder);
  let statueResources: PieceResources | undefined;
  let statueModel: Object3D | undefined;
  /** Materials made for the kit look of the statue (freed with the hall). */
  const statueStyle: Material[] = [];
  let statueStyled = false;
  let disposed = false;

  function addObelisk() {
    const gold = mat(
      new MeshStandardMaterial({
        color: 0xe0b44c,
        roughness: 0.3,
        metalness: 0.7,
        flatShading: true,
      }),
    );
    const stone = mat(
      new MeshStandardMaterial({ color: 0x3a4c4d, roughness: 0.6, flatShading: true }),
    );
    const shaft = new Mesh(geo(new CylinderGeometry(0.3, 0.55, 2.2, 4)), stone);
    shaft.position.y = 1.1;
    shaft.rotation.y = Math.PI / 4;
    const band = new Mesh(geo(new CylinderGeometry(0.34, 0.34, 0.14, 12)), gold);
    band.position.y = 2.28;
    statueHolder.add(shaft, band);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const spike = new Mesh(geo(new ConeGeometry(0.07, 0.34, 4)), gold);
      spike.position.set(Math.sin(a) * 0.26, 2.52, Math.cos(a) * 0.26);
      statueHolder.add(spike);
    }
  }

  if (opts.statue) {
    const { url, nodes } = opts.statue;
    // Never blocks startup: the statue is added when (and if) the model arrives.
    loadModel(url)
      .then((src) => {
        if (disposed) return;
        const set = buildTemplates(src, nodes, ["wk"]);
        const king = set.templates.wk;
        if (!king) {
          addObelisk();
          return;
        }
        statueResources = set.resources;
        const inst = king.clone(true);
        const box = new Box3().setFromObject(inst);
        const h = box.max.y - box.min.y;
        const k = h > 0 ? 3.1 / h : 3;
        inst.scale.multiplyScalar(k);
        inst.traverse((o) => {
          (o as Mesh).castShadow = high;
        });
        statueHolder.add(inst);
        statueModel = inst;
        restyleStatue();
        needsDraw = true;
        kick();
      })
      .catch(() => {
        if (!disposed) {
          addObelisk();
          needsDraw = true;
          kick();
        }
      });
  } else {
    addObelisk();
  }

  // ---- Environment: kit visuals, or the procedural hall when the kit cannot load ----------------
  // The hall does not draw until one of the two is in place (a swap of floor, walls and lighting
  // after the first frame would be a visible pop), and `onEnvReady` tells the page when it does.
  // The IBL (hall.hdr, the biggest file) never blocks that: it is applied when it lands. If the kit
  // fails or takes over ENV_TIMEOUT_MS, the procedural hall is built; a kit arriving later upgrades
  // the hall in place.
  let env: HallEnv | undefined;
  let legacy: LegacyHall | undefined;
  let envAssets: EnvAssets | undefined;
  let envDrawn = false;
  scene.visible = false;
  const envReady = () => {
    scene.visible = true;
    needsDraw = true;
    kick();
  };
  /** The catalog king restyled with the kit's marble and gold (its own materials are freed later). */
  function restyleStatue() {
    if (statueStyled || !statueModel || !envAssets) return;
    statueStyled = true;
    const marble = envAssets.material("M_Marble").clone();
    const gold = envAssets.material("M_Gold").clone();
    for (const m of [marble, gold]) {
      // Catalog meshes carry no colour attribute / second UV set the kit materials expect.
      m.vertexColors = false;
      m.aoMap = null;
      statueStyle.push(m);
    }
    const hsl = { h: 0, s: 0, l: 0 };
    statueModel.traverse((o) => {
      const mesh = o as Mesh;
      const m = mesh.material as MeshStandardMaterial | undefined;
      if (!mesh.isMesh || !m || Array.isArray(m) || !m.color) return;
      m.color.getHSL(hsl);
      mesh.material = hsl.s > 0.5 ? gold : marble;
    });
  }
  const loader = createEnvLoader<EnvAssets>({
    load: () => loadEnvAssets(opts.quality),
    timeoutMs: ENV_TIMEOUT_MS,
    discard: (assets) => assets.dispose(),
    onLegacy() {
      legacy = buildLegacyHall(scene, opts.zones, high, {
        geo,
        mat,
        tex: (t) => texs.push(t),
      });
      obstacles.push(...legacy.obstacles);
      statueHolder.position.y = legacy.statueY;
      envReady();
    },
    onKit(assets, upgrade) {
      const built = buildHallEnv(assets, opts.zones, opts.quality, () => {
        needsDraw = true;
        kick();
      });
      if (upgrade && legacy) {
        for (const o of legacy.obstacles) {
          const i = obstacles.indexOf(o);
          if (i >= 0) obstacles.splice(i, 1);
        }
        legacy.dispose();
        legacy = undefined;
      }
      env = built;
      envAssets = assets;
      scene.add(built.root);
      scene.userData.occluders = built.occluders;
      if (iblMap) scene.environment = iblMap;
      applyLighting(iblMap !== undefined);
      obstacles.push(...built.obstacles);
      statueHolder.position.y = built.statueY;
      restyleStatue();
      envReady();
    },
  });
  let iblMap: Texture | undefined;
  const envMapAcquired = true;
  acquireEnvironmentMap(renderer, opts.quality).then(
    (map) => {
      if (disposed) return;
      iblMap = map;
      // Only the kit is built for image-based light; the fallback keeps its flat look.
      if (loader.state() === "kit") {
        scene.environment = map;
        applyLighting(true);
      }
      needsDraw = true;
      kick();
    },
    () => undefined,
  );

  // ---- Character and move marker ------------------------------------------------------------
  // The glTF model streams in after this call; `onReady` redraws once it (or the procedural
  // fallback) is attached. It always fires asynchronously, after `needsDraw` / `kick` exist.
  // The character sets its own `castShadow` from `quality`.
  const character = createCharacter(opts.look, {
    quality: opts.quality,
    onReady: () => {
      needsDraw = true;
      kick();
    },
  });
  character.root.rotation.y = Math.PI;
  scene.add(character.root);

  const markerMat = mat(
    new MeshBasicMaterial({ color: 0xf1d79a, transparent: true, opacity: 0, depthWrite: false }),
  );
  const marker = new Mesh(geo(new RingGeometry(0.28, 0.4, 24)), markerMat);
  marker.rotation.x = -Math.PI / 2;
  marker.visible = false;
  marker.renderOrder = 2;
  scene.add(marker);

  // ---- State --------------------------------------------------------------------------------
  const pos = { x: 0, z: 0 };
  let facing = Math.PI;
  let target: { x: number; z: number } | null = null;
  let markerAge = 1;
  let markerFade = 0;
  let stuck = 0;
  let speedNow = 0;
  let padY = 0;
  let zoneId: string | null = null;
  /** A zone to walk to once the hall is showing again (asked for while inside another). */
  let pendingWalk: string | null = null;
  /** Leave the interior as soon as its fade-in is over (asked for while fading in). */
  let pendingExit = false;
  /** Zone a requested walk is heading for; null for free walking and click-to-floor. */
  let destination: string | null = null;
  const keys: Keys = { forward: false, back: false, left: false, right: false };

  let needsDraw = true;
  let interacting = false;
  /** Yaw the camera is turning to after a click/zone walk; null when the player steers it. */
  let camGoal: number | null = null;
  let width = 1;
  let height = 1;
  const inset = { x: 0, y: 0, goalX: 0, goalY: 0 };
  const applyInset = () => {
    if (inset.x === 0 && inset.y === 0) camera.clearViewOffset();
    else camera.setViewOffset(width, height, inset.x / 2, inset.y / 2, width, height);
  };

  const camYaw = () =>
    Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z);

  function endWalk() {
    destination = null;
    if (!target) return;
    target = null;
    opts.onWalkEnd?.();
  }

  function setTarget(x: number, z: number) {
    const c = clampToHall(x, z, PLAYER_RADIUS);
    const p = resolveObstacles(c.x, c.z, PLAYER_RADIUS, obstacles);
    target = p;
    stuck = 0;
    markerAge = 0;
    markerFade = 1;
    marker.position.set(p.x, 0.03, p.z);
    marker.visible = true;
    needsDraw = true;
    kick();
  }

  let visible = true;

  // ---- Input --------------------------------------------------------------------------------
  const clearKeys = () => {
    keys.forward = keys.back = keys.left = keys.right = false;
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey) clearKeys();
    const dir = keyToDir(e.code);
    if (!dir || shouldIgnoreKeys(e, host)) return;
    // Keys aimed at the page body only drive the hall while it is on screen.
    if (e.target === document.body && (document.hidden || !visible)) return;
    if (sw.locked) return;
    e.preventDefault();
    keys[dir as Dir] = true;
    endWalk();
    camGoal = null;
    needsDraw = true;
    kick();
  };
  const onKeyUp = (e: KeyboardEvent) => {
    // macOS swallows keyup for keys released while Meta is held.
    if (e.code === "MetaLeft" || e.code === "MetaRight") clearKeys();
    const dir = keyToDir(e.code);
    if (dir) keys[dir as Dir] = false;
  };
  const onVisibility = () => {
    if (document.hidden) clearKeys();
    updateRunning();
  };
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", clearKeys);
  document.addEventListener("visibilitychange", onVisibility);

  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const hit = new Vector3();
  let down: (PointerSample & { button: number; id: number }) | null = null;
  const onPointerDown = (e: PointerEvent) => {
    down = { x: e.clientX, y: e.clientY, t: performance.now(), button: e.button, id: e.pointerId };
  };
  const onPointerUp = (e: PointerEvent) => {
    const d = down;
    down = null;
    if (!d || d.id !== e.pointerId || d.button !== 0) return;
    if (!isTap(d, { x: e.clientX, y: e.clientY, t: performance.now() })) return;
    if (sw.locked) return;
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const figure = actors.figureId(actors.pickFigure(raycaster, scene));
    if (figure) {
      opts.onPodiumPick?.(figure);
      return;
    }
    if (raycaster.ray.intersectPlane(floorPlane, hit)) {
      endWalk();
      setTarget(hit.x, hit.z);
    }
  };
  let hoverAt = 0;
  let hovering = false;
  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType === "touch" || e.buttons !== 0 || sw.locked) return;
    const t = performance.now();
    if (t - hoverAt < 80) return;
    hoverAt = t;
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const over = actors.pickFigure(raycaster, scene) >= 0;
    if (over !== hovering) {
      hovering = over;
      canvas.style.cursor = over ? "pointer" : "";
    }
  };
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", () => (down = null));
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  const onContextLost = (e: Event) => {
    e.preventDefault();
    opts.onContextLost?.();
  };
  canvas.addEventListener("webglcontextlost", onContextLost);

  controls.addEventListener("change", () => (needsDraw = true));
  controls.addEventListener("start", () => {
    interacting = true;
    camGoal = null;
    distGoal = null;
    kick();
  });
  controls.addEventListener("end", () => (interacting = false));

  // ---- Size ---------------------------------------------------------------------------------
  const resize = () => {
    width = Math.max(1, host.clientWidth);
    height = Math.max(1, host.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPixelRatio));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    applyInset();
    camera.updateProjectionMatrix();
    resizeHooks.forEach((h) => h());
    needsDraw = true;
    kick();
  };
  const resizeHooks: (() => void)[] = [];
  const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : undefined;
  ro?.observe(host);

  // ---- Zone interiors (scene switch) -----------------------------------------------------------
  let currentLook = opts.look;
  // Live `prefers-reduced-motion`: no camera fly, zoom or swing, and short fades.
  const motionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  let reduced = motionQuery?.matches ?? false;
  const onMotionChange = () => {
    reduced = motionQuery?.matches ?? false;
    sw.setReduced(reduced);
  };
  motionQuery?.addEventListener?.("change", onMotionChange);
  const fly = {
    cam: new Vector3(),
    tgt: new Vector3(),
    goal: new Vector3(),
    offset: new Vector3(),
  };
  /** Remembers the camera so the fly can be played over it, aimed at `zone`'s pad. */
  function beginFly(z: LobbyZone) {
    fly.cam.copy(camera.position);
    fly.tgt.copy(controls.target);
    fly.offset.copy(camera.position).sub(controls.target);
    fly.goal.set(z.center[0], 1.4, z.center[1]);
  }
  function applyFly(k: number) {
    if (k <= 0) return;
    camera.position.lerpVectors(fly.cam, fly.goal, 0.45 * k);
    controls.target.lerpVectors(fly.tgt, fly.goal, k * 0.8);
    camera.lookAt(controls.target);
  }
  const sw = createSceneSwitch({
    renderer,
    host,
    quality: opts.quality,
    getLook: () => currentLook,
    getSize: () => ({ w: width, h: height }),
    onInterior: (info) => opts.onInterior?.(info),
    onLeave: (z) => {
      // Back in the hall: stand at the zone's door, facing the hall, camera right behind.
      const door = doorSpot(z);
      pos.x = door.x;
      pos.z = door.z;
      facing = door.yaw;
      character.root.rotation.y = door.yaw;
      padY = 0;
      character.root.position.set(pos.x, 0, pos.z);
      controls.target.set(pos.x, TARGET_HEIGHT, pos.z);
      camera.position.copy(controls.target).add(fly.offset);
      beginFly(z);
      camGoal = null;
      zoneId = null;
      opts.onZoneChange(null);
    },
  });
  function startEnter(z: LobbyZone) {
    clearKeys();
    hovering = false;
    canvas.style.cursor = "";
    endWalk();
    camGoal = null;
    beginFly(z);
    sw.enter(z);
    needsDraw = true;
  }
  resizeHooks.push(() => sw.resize());

  /** Swings the camera round its target by `step` radians of yaw. */
  function rotateCamera(step: number) {
    const ox = camera.position.x - controls.target.x;
    const oz = camera.position.z - controls.target.z;
    const cos = Math.cos(step);
    const sin = Math.sin(step);
    camera.position.x = controls.target.x + ox * cos + oz * sin;
    camera.position.z = controls.target.z + oz * cos - ox * sin;
  }
  /** Turns to `yaw`: smoothly, or at once with reduced motion. */
  function turnCameraTo(yaw: number) {
    if (!reduced) {
      camGoal = yaw;
      return;
    }
    rotateCamera(angleDelta(camYaw(), yaw));
    camGoal = null;
    needsDraw = true;
  }
  function setDistance(goal: number) {
    if (!reduced) {
      distGoal = goal;
      return;
    }
    const off = camera.position.clone().sub(controls.target);
    const len = off.length();
    if (len > 1e-6) camera.position.copy(controls.target).addScaledVector(off, goal / len);
    distGoal = null;
    needsDraw = true;
  }

  // ---- Open zone camera -------------------------------------------------------------------------
  /** Distance to restore when leaving an open zone; null while not zoomed in. */
  let distBefore: number | null = null;
  let distGoal: number | null = null;
  const aim = { x: 0, z: 0, goalX: 0, goalZ: 0 };
  const OPEN_DISTANCE = 8;
  function enterOpenZone(z: LobbyZone | undefined) {
    if (z && z.scene === "open") {
      if (distBefore === null) {
        distBefore = camera.position.distanceTo(controls.target);
      }
      // Narrow (portrait) views see less of the podium's width: back off in proportion.
      setDistance(
        Math.min(CAMERA.max, OPEN_DISTANCE * Math.max(1, 1.1 / Math.max(0.3, camera.aspect))),
      );
      // Look a little past the player, at the podium behind them.
      const yaw = padYaw(z);
      // Portrait: the panel sheet leaves a short strip, so centre the podium rather than the player.
      const past = camera.aspect < 1 ? 3.4 : 1.6;
      aim.goalX = -Math.sin(yaw) * past;
      aim.goalZ = -Math.cos(yaw) * past;
      if (reduced) {
        aim.x = aim.goalX;
        aim.z = aim.goalZ;
      }
    } else if (distBefore !== null) {
      setDistance(distBefore);
      distBefore = null;
      aim.goalX = aim.goalZ = 0;
      if (reduced) aim.x = aim.z = 0;
    }
  }

  // ---- Loop ---------------------------------------------------------------------------------
  const io =
    typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver((entries) => {
          visible = entries[entries.length - 1]?.isIntersecting ?? true;
          updateRunning();
        })
      : undefined;
  io?.observe(host);

  let raf = 0;
  let running = true;
  let last = performance.now();
  let lastDraw = 0;
  let acc = 0;
  const v3 = new Vector3();

  function kick() {
    if (running && !raf && !disposed) raf = requestAnimationFrame(frame);
  }
  function updateRunning() {
    running = !document.hidden && visible;
    if (!running) {
      cancelAnimationFrame(raf);
      raf = 0;
    } else if (!raf) {
      last = performance.now();
      needsDraw = true;
      kick();
    }
  }

  function project(x: number, y: number, z: number) {
    v3.set(x, y, z).project(camera);
    if (v3.z > 1) return null;
    const px = (v3.x * 0.5 + 0.5) * width;
    const py = (-v3.y * 0.5 + 0.5) * height;
    if (px < -80 || px > width + 80 || py < -80 || py > height + 80) return null;
    return { x: px, y: py };
  }

  /** Whether the zone's sign (above its door) is inside the view. */
  function gateSignOnScreen(z: LobbyZone): boolean {
    const d = doorSpot(z);
    return project(d.x, 5.2, d.z) !== null;
  }

  function frame(now: number) {
    raf = 0;
    if (disposed || !running) return;
    if (loader.state() === "pending") {
      last = now;
      kick();
      return;
    }
    // Capped so a stalled tab does not teleport the player; 0.1 keeps slow phones at full speed.
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    acc += dt;

    // Scene switch: the transition clock runs on real frames; swaps happen under the black cover.
    const wasLocked = sw.locked;
    const stepped = sw.step(dt);
    controls.enabled = !sw.locked;
    if (sw.locked !== wasLocked || stepped.finished) needsDraw = true;
    if (stepped.finished && (pendingWalk || pendingExit) && sw.state.phase === "interior") {
      pendingExit = false;
      sw.exit();
    }
    if (stepped.finished && pendingWalk) {
      if (sw.state.phase === "hall") {
        const id = pendingWalk;
        pendingWalk = null;
        const z = opts.zones.find((x) => x.id === id);
        if (z) setTarget(z.center[0], z.center[1]);
      }
    }
    if (sw.visible() === "interior") {
      // Inside a zone's room: same idle cadence as the hall.
      if (!sw.busy && !needsDraw && now - lastDraw < IDLE_FRAME_MS) {
        kick();
        return;
      }
      sw.draw(acc);
      acc = 0;
      lastDraw = now;
      needsDraw = false;
      kick();
      return;
    }
    const hallBusy = sw.busy;

    // Movement.
    const dir = hallBusy ? { x: 0, z: 0 } : moveVector(keys, camYaw());
    let dx = 0;
    let dz = 0;
    let want = false;
    if (dir.x !== 0 || dir.z !== 0) {
      dx = dir.x;
      dz = dir.z;
      want = true;
    } else if (target && !hallBusy) {
      // Bend the path around the statue, columns and props instead of walking into them.
      const goal = steerAround(pos, target, PLAYER_RADIUS, obstacles);
      const s = stepToward(pos, goal, SPEED * dt);
      const len = Math.hypot(s.dx, s.dz);
      if (len > 1e-6) {
        dx = s.dx / len;
        dz = s.dz / len;
        want = true;
      }
      if (s.arrived && goal === target) endWalk();
    }
    let moved = 0;
    if (want && dt > 0) {
      const toTarget = target ? Math.hypot(target.x - pos.x, target.z - pos.z) : Infinity;
      const step = Math.min(SPEED * dt, toTarget);
      const c = clampToHall(pos.x + dx * step, pos.z + dz * step, PLAYER_RADIUS);
      const p = resolveObstacles(c.x, c.z, PLAYER_RADIUS, obstacles);
      const q = clampToHall(p.x, p.z, PLAYER_RADIUS);
      moved = Math.hypot(q.x - pos.x, q.z - pos.z);
      pos.x = q.x;
      pos.z = q.z;
      facing = Math.atan2(dx, dz);
      // Give up on a click target the player keeps pushing against.
      if (target && moved < step * 0.3) {
        stuck += dt;
        if (stuck > 0.35) endWalk();
      } else stuck = 0;
    }
    speedNow = dt > 0 ? moved / dt : 0;
    const id = hallBusy ? zoneId : (zoneAt(pos.x, pos.z, opts.zones)?.id ?? null);
    // The player stands on the pad's surface (the dais edge is level with it): ease up and down.
    const padGoal = id ? PAD_HEIGHT : 0;
    padY += (padGoal - padY) * (1 - Math.exp(-16 * dt));
    if (Math.abs(padGoal - padY) < 0.002) padY = padGoal;
    character.root.position.set(pos.x, padY, pos.z);
    if (id !== zoneId) {
      zoneId = id;
      opts.onZoneChange(id);
      const entered = id ? opts.zones.find((z) => z.id === id) : undefined;
      // A requested walk only acts on its destination, not on pads it crosses on the way.
      if (!entered) enterOpenZone(undefined);
      else if (mayEnterZone(entered.id, { target: target !== null, destination })) {
        enterOpenZone(entered);
        if (entered.scene === "interior") startEnter(entered);
        // Walking in by click: swing the camera round to face the zone's props (an open zone's
        // podium faces the camera). Never while the keys steer, since they move relative to it.
        else if (target) {
          turnCameraTo(entered.scene === "open" ? padYaw(entered) : zoneViewYaw(entered.center));
        }
      }
    }

    // Camera follows the character, keeping its offset.
    const k = 1 - Math.exp(-9 * dt);
    aim.x += (aim.goalX - aim.x) * k;
    aim.z += (aim.goalZ - aim.z) * k;
    const fx = (pos.x + aim.x - controls.target.x) * k;
    const fy = (TARGET_HEIGHT - controls.target.y) * k;
    const fz = (pos.z + aim.z - controls.target.z) * k;
    const following = !hallBusy && Math.abs(fx) + Math.abs(fz) > 1e-4;
    if (following) {
      controls.target.x += fx;
      controls.target.y += fy;
      controls.target.z += fz;
      camera.position.x += fx;
      camera.position.y += fy;
      camera.position.z += fz;
    }
    let turning = false;
    if (camGoal !== null && !hallBusy) {
      const d = angleDelta(camYaw(), camGoal);
      if (Math.abs(d) < 0.004) camGoal = null;
      else {
        rotateCamera(d * (1 - Math.exp(-3.2 * dt)));
        turning = true;
      }
    }
    if (distGoal !== null && !hallBusy) {
      const ox = camera.position.x - controls.target.x;
      const oy = camera.position.y - controls.target.y;
      const oz = camera.position.z - controls.target.z;
      const len = Math.hypot(ox, oy, oz);
      let next = len + (distGoal - len) * (1 - Math.exp(-3 * dt));
      if (Math.abs(next - distGoal) < 0.02) {
        next = distGoal;
        distGoal = null;
      }
      const f = len > 1e-6 ? next / len : 1;
      camera.position.set(
        controls.target.x + ox * f,
        controls.target.y + oy * f,
        controls.target.z + oz * f,
      );
      turning = true;
    }
    if (inset.x !== inset.goalX || inset.y !== inset.goalY) {
      const ki = 1 - Math.exp(-8 * dt);
      inset.x += (inset.goalX - inset.x) * ki;
      inset.y += (inset.goalY - inset.y) * ki;
      if (Math.abs(inset.goalX - inset.x) < 0.5) inset.x = inset.goalX;
      if (Math.abs(inset.goalY - inset.y) < 0.5) inset.y = inset.goalY;
      applyInset();
      camera.updateProjectionMatrix();
      turning = true;
    }
    if (hallBusy) applyFly(sw.fly());
    else controls.update();

    // Marker: pulses while walking to a click target, fades out after arrival.
    if (marker.visible) {
      markerAge += dt;
      markerFade = target ? 1 : Math.max(0, markerFade - dt * 2.5);
      markerMat.opacity = 0.9 * markerFade;
      marker.scale.setScalar(1 + 0.12 * Math.sin(markerAge * 8));
      if (markerFade <= 0) marker.visible = false;
    }
    const markerActive = marker.visible;

    const active =
      want ||
      moved > 0 ||
      following ||
      turning ||
      interacting ||
      markerActive ||
      needsDraw ||
      hallBusy;
    if (!active && now - lastDraw < IDLE_FRAME_MS) {
      kick();
      return;
    }

    character.faceToward(facing, acc);
    character.update(acc, speedNow);
    actors.update(acc, pos, zoneId);
    acc = 0;
    lastDraw = now;
    needsDraw = false;

    if (high) {
      sun.target.position.set(pos.x, 0, pos.z);
      sun.position.set(pos.x + 8, 16, pos.z + 6);
    }
    env?.update(camera, pos);
    renderer.render(scene, camera);
    if (!envDrawn) {
      envDrawn = true;
      opts.onEnvReady?.();
    }

    const zonesOut: Record<string, { x: number; y: number } | null> = {};
    for (const z of opts.zones) {
      // A zone with a 3D sign on screen needs no second name tag.
      const signShown =
        z.scene === "interior" && env?.gateVisible(z.id) === true && gateSignOnScreen(z);
      zonesOut[z.id] = signShown ? null : project(z.center[0], LABEL_Y, z.center[1]);
    }
    const people = actors.overlay((p) => project(p.x, p.y, p.z));
    opts.onOverlay({
      zones: zonesOut,
      player: project(pos.x, HEAD_Y, pos.z),
      podium: people.podium,
    });
    kick();
  }
  resize();
  kick();
  if (import.meta.env.DEV) {
    // Dev only: lets visual checks (frontend/tools/models/src/perf) aim the camera and read stats.
    (window as unknown as { __hall?: unknown }).__hall = {
      camera,
      controls,
      scene,
      renderer,
      pos,
      draw: () => {
        needsDraw = true;
        kick();
      },
      get env() {
        return loader.state();
      },
    };
  }

  return {
    setLook(look) {
      if (disposed) return;
      character.setLook(look);
      currentLook = look;
      sw.setLook(look);
      needsDraw = true;
      kick();
    },
    walkTo(id) {
      if (disposed) return;
      const z = opts.zones.find((x) => x.id === id);
      if (!z) return;
      clearKeys();
      const plan = planWalk(sw.state);
      if (plan === "walk") {
        pendingWalk = null;
        setTarget(z.center[0], z.center[1]);
        destination = id;
        return;
      }
      // Inside (or fading into or out of) a zone: get back to the hall first, then walk.
      pendingWalk = id;
      pendingExit = false;
      if (plan === "exit") sw.exit();
      else if (plan === "reverse") sw.reverse();
      needsDraw = true;
      kick();
    },
    exitZone() {
      if (disposed) return;
      const plan = planExit(sw.state);
      if (plan === "exit") sw.exit();
      else if (plan === "reverse") sw.reverse();
      else if (plan === "queue") pendingExit = true;
      else return;
      needsDraw = true;
      kick();
    },
    setInset(right, bottom) {
      if (disposed) return;
      inset.goalX = Math.max(0, right);
      inset.goalY = Math.max(0, bottom);
      needsDraw = true;
      kick();
    },
    setPodium(figures) {
      if (disposed) return;
      actors.setFigures(figures);
      needsDraw = true;
      kick();
    },
    focus() {
      canvas.focus({ preventScroll: true });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (import.meta.env.DEV) delete (window as unknown as { __hall?: unknown }).__hall;
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", clearKeys);
      document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      ro?.disconnect();
      io?.disconnect();
      controls.dispose();
      character.dispose();
      motionQuery?.removeEventListener?.("change", onMotionChange);
      sw.dispose();
      actors.dispose();
      loader.dispose();
      env?.dispose();
      legacy?.dispose();
      statueStyle.forEach((m) => m.dispose());
      envAssets?.dispose();
      scene.environment = null;
      if (envMapAcquired) releaseEnvironmentMap(renderer);
      if (statueResources) {
        statueResources.materials.forEach((m) => m.dispose());
        statueResources.geometries.forEach((g) => g.dispose());
        statueResources.textures.forEach((t) => t.dispose());
      }
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
      texs.forEach((t) => t.dispose());
      sun.shadow.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
