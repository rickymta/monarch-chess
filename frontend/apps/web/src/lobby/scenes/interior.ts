import {
  ACESFilmicToneMapping,
  AmbientLight,
  NoToneMapping,
  type ToneMapping,
  BoxGeometry,
  CanvasTexture,
  CapsuleGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
  type BufferGeometry,
  type WebGLRenderer,
  type Material,
  type Texture,
} from "three";
import type { AvatarLook } from "../avatar";
import {
  acquireEnvironmentMap,
  releaseEnvironmentMap,
  type EnvAssets,
  type Quality,
} from "../env/env-assets";
import { buildInteriorEnv, retainEnvAssets } from "../env/interior-env";
import { createNpc, type Npc } from "../hall/npc";
import { createCharacter, type Character } from "../models/character-model";
import type { LobbyZone, ZoneProp } from "../zones";

/**
 * A zone's own room: a `Scene` drawn by the hall's renderer while the player is "inside". The
 * zone's NPC stands in the middle facing the camera, a large electronic board behind it (the
 * zone's DOM panel is laid over the board's screen), and the player's character stands in the
 * foreground with its back to the camera. Built when the zone is entered, freed on leave.
 */

export interface Point {
  x: number;
  y: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface InteriorLayout {
  /** Board screen in CSS pixels. */
  board: Rect;
  /** Where the dialog box can attach: just right of the NPC's chest. */
  npc: Point;
}

export interface Interior {
  scene: Scene;
  camera: PerspectiveCamera;
  /** World corners of the board's screen: top-left, top-right, bottom-right, bottom-left. */
  boardCorners: readonly [Vector3, Vector3, Vector3, Vector3];
  /** Tone mapping to draw this scene with (the kit room is tuned for ACES, the flat-box room is not). */
  readonly toneMapping: ToneMapping;
  readonly toneMappingExposure: number;
  /** The NPC and the player stand here (for look-at). */
  playerAt: { x: number; z: number };
  setAspect(aspect: number): void;
  /** Layout of the DOM overlays for a canvas of `width` x `height` CSS pixels. */
  layout(width: number, height: number): InteriorLayout;
  setLook(look: AvatarLook): void;
  greet(): void;
  /** `dolly` 0..1 moves the camera in towards the board (used by the transition's fly). */
  update(dt: number, dolly?: number): void;
  dispose(): void;
}

const NPC_AT = { x: 0, z: -1.6 };
const GREETING_TALK_SECONDS = 4;
const PLAYER_AT = { x: -2.4, z: 1.2 };
const BOARD = { w: 10, h: 5.6, y: 5.4, z: -4.5 };
/** Fraction of the view height the picture moves up on portrait screens. */
const PORTRAIT_LIFT = 0.1;
const CAM = { x: 0, y: 2.0, z: 7.4, pitch: 0.078 };
/** Narrowest horizontal and vertical view the framing needs (radians). */
const MIN_HFOV = (46 * Math.PI) / 180;
const MIN_VFOV = 54;

/** Strength of the image-based lighting (the key and fill lights are tuned against it). */
const ENV_INTENSITY = 0.7;

const dark = (hex: number, k: number) => new Color(hex).multiplyScalar(k);

const TITLE_FONT = '"Cinzel", Georgia, serif';

/** Canvas width: 1024 px on low (1536 on a DPR >= 2.5 phone), 1536 on high (2048 at DPR >= 2). */
export function boardCanvasWidth(quality: Quality, dpr: number): number {
  if (quality === "high") return dpr >= 2 ? 2048 : 1536;
  return dpr >= 2.5 ? 1536 : 1024;
}

function drawBoard(c: HTMLCanvasElement, zone: LobbyZone): void {
  const w = c.width;
  const h = c.height;
  const k = w / 1024;
  const g = c.getContext("2d");
  if (g) {
    const hex = `#${zone.color.toString(16).padStart(6, "0")}`;
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, "#0d1a1c");
    bg.addColorStop(1, "#0a1213");
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = hex;
    g.globalAlpha = 0.35;
    g.lineWidth = k;
    for (let x = 0; x <= w; x += 64 * k) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, h);
      g.stroke();
    }
    for (let y = 0; y <= h; y += 64 * k) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
    }
    g.globalAlpha = 1;
    g.fillStyle = hex;
    g.fillRect(0, 0, w, 14 * k);
    g.fillRect(0, h - 14 * k, w, 14 * k);
    g.fillStyle = "#f4efe3";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = `700 ${88 * k}px ${TITLE_FONT}`;
    g.fillText(zone.title, w / 2, h * 0.4, w - 80 * k);
    g.fillStyle = "#e0b44c";
    g.font = `500 ${46 * k}px sans-serif`;
    g.fillText(zone.board?.headline ?? zone.summary, w / 2, h * 0.64, w - 80 * k);
  }
}

/** The board's canvas texture; the title is redrawn once the heading font has loaded. */
function boardTexture(zone: LobbyZone, quality: Quality): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = boardCanvasWidth(quality, window.devicePixelRatio || 1);
  c.height = Math.round((c.width * BOARD.h) / BOARD.w);
  drawBoard(c, zone);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  void document.fonts?.load(`700 48px ${TITLE_FONT}`).then(
    () => {
      drawBoard(c, zone);
      t.needsUpdate = true;
    },
    () => undefined,
  );
  return t;
}

/** Tracks what the room creates so it can be freed together. */
class Stuff {
  readonly geos: BufferGeometry[] = [];
  readonly mats: Material[] = [];
  readonly texs: Texture[] = [];
  private readonly lit = new Map<string, MeshStandardMaterial>();

  std(color: number | Color, emissive = 0, key?: string) {
    const id = key ?? `${new Color(color).getHexString()}-${emissive}`;
    let m = this.lit.get(id);
    if (!m) {
      m = new MeshStandardMaterial({
        color,
        flatShading: true,
        roughness: 0.75,
        metalness: 0.06,
        emissive,
        emissiveIntensity: emissive ? 0.9 : 0,
      });
      this.lit.set(id, m);
      this.mats.push(m);
    }
    return m;
  }

  basic(color: number, opacity = 1, map?: Texture) {
    const m = new MeshBasicMaterial({ color, map: map ?? null, transparent: opacity < 1, opacity });
    this.mats.push(m);
    return m;
  }

  mesh(
    parent: Group | Scene,
    geo: BufferGeometry,
    mat: Material,
    x: number,
    y: number,
    z: number,
    shadow = false,
  ) {
    this.geos.push(geo);
    const m = new Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = shadow;
    m.receiveShadow = shadow;
    parent.add(m);
    return m;
  }

  dispose() {
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
    this.texs.forEach((t) => t.dispose());
  }
}

type Decor = (s: Stuff, root: Group, zone: LobbyZone) => void;

const WOOD = 0x6a4a30;
const GOLD = 0xe0b44c;

/** A few low-poly pieces per prop kind, beside the NPC so the board stays clear. */
const DECOR: Record<ZoneProp, Decor> = {
  tables(s, root) {
    for (const x of [-5.4, 5.4]) {
      s.mesh(root, new CylinderGeometry(0.15, 0.3, 0.75, 8), s.std(WOOD), x, 0.375, 0.2);
      s.mesh(root, new BoxGeometry(1.6, 0.1, 1.6), s.std(0xe9dcc0), x, 0.78, 0.2);
    }
  },
  portals(s, root) {
    for (const x of [-5.6, 5.6]) {
      const stone = s.std(0x2b3037);
      for (const d of [-1, 1])
        s.mesh(root, new BoxGeometry(0.4, 3, 0.5), stone, x + d * 1.0, 1.5, -3);
      s.mesh(root, new BoxGeometry(2.4, 0.5, 0.6), stone, x, 3.1, -3);
      s.mesh(root, new PlaneGeometry(1.6, 2.9), s.basic(0x4cc9a0, 0.4), x, 1.5, -3);
    }
  },
  screens(s, root) {
    for (const x of [-5.2, 5.2]) {
      s.mesh(root, new BoxGeometry(2.4, 0.2, 0.7), s.std(WOOD), x, 0.5, 0);
      s.mesh(root, new BoxGeometry(2.4, 0.5, 0.1), s.std(WOOD), x, 0.85, -0.35);
    }
  },
  kiosk(s, root) {
    s.mesh(root, new BoxGeometry(2.6, 1.1, 0.9), s.std(0x4a2f38), 5.2, 0.55, -0.4);
    s.mesh(root, new BoxGeometry(2.8, 0.1, 1.0), s.std(GOLD), 5.2, 1.15, -0.4);
    const gems = [0x5ad1c0, 0xd85b7a, 0x6aa7ff];
    gems.forEach((c, i) =>
      s.mesh(root, new OctahedronGeometry(0.2), s.std(c, c), 4.5 + i * 0.7, 1.45, -0.4),
    );
  },
  wardrobe(s, root) {
    for (const x of [-6.6, 6.6]) {
      s.mesh(root, new BoxGeometry(1.7, 3.0, 0.14), s.std(0x6b5a2e), x, 1.7, -4.3);
      s.mesh(root, new PlaneGeometry(1.4, 2.6), s.basic(0xb7d4de, 0.95), x, 1.7, -4.2);
    }
    s.mesh(root, new CapsuleGeometry(0.24, 0.5, 3, 8), s.std(0xcdbfa6), 5.0, 1.35, -0.6);
    s.mesh(root, new SphereGeometry(0.17, 8, 6), s.std(0xcdbfa6), 5.0, 2.0, -0.6);
  },
  // The open zone has no room of its own.
  podium() {},
};

/** What a room's look is made of: swapped as a unit when the environment kit arrives. */
interface Room {
  group: Group;
  lights: Group;
  dispose(): void;
}

/** The pre-kit room (flat boxes): used until the kit is loaded and if it fails to load. */
function legacyRoom(zone: LobbyZone, quality: Quality, tex: Texture): Room {
  const high = quality === "high";
  const stuff = new Stuff();
  const root = new Group();
  const lights = new Group();

  lights.add(new HemisphereLight(0xcfe8e4, 0x182321, 1.0));
  lights.add(new AmbientLight(0x6f8f8c, 0.3));
  const sun = new DirectionalLight(0xffefd2, 1.9);
  sun.position.set(4, 10, 8);
  sun.target.position.set(0, 0, -1);
  if (high) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 7, bottom: -7, near: 1, far: 30 });
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.03;
  }
  lights.add(sun, sun.target);
  const glowLight = new PointLight(zone.color, 18, 14, 1.6);
  glowLight.position.set(0, 4, -2.5);
  lights.add(glowLight);

  // Room: floor and three walls in the zone's colour.
  const floorMat = stuff.std(dark(zone.color, 0.55), 0, "floor");
  const wallMat = stuff.std(dark(zone.color, 0.38), 0, "wall");
  const floor = stuff.mesh(root, new PlaneGeometry(22, 16), floorMat, 0, 0, 0);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = high;
  stuff.mesh(root, new PlaneGeometry(22, 10), wallMat, 0, 5, -4.6);
  for (const s of [-1, 1]) {
    const side = stuff.mesh(root, new PlaneGeometry(16, 10), wallMat, s * 11, 5, 3.4);
    side.rotation.y = -s * (Math.PI / 2);
  }
  // Round rug under the NPC.
  const rug = stuff.mesh(
    root,
    new CircleGeometry(2.1, 24),
    stuff.basic(new Color(zone.color).lerp(new Color(0xffffff), 0.45).getHex(), 0.3),
    NPC_AT.x,
    0.012,
    NPC_AT.z,
  );
  rug.rotation.x = -Math.PI / 2;

  // Electronic board: dark frame and a glowing face with the title and headline.
  stuff.mesh(
    root,
    new BoxGeometry(BOARD.w + 0.5, BOARD.h + 0.5, 0.25),
    stuff.std(0x15191f),
    0,
    BOARD.y,
    BOARD.z - 0.1,
  );
  stuff.mesh(
    root,
    new PlaneGeometry(BOARD.w, BOARD.h),
    stuff.basic(0xffffff, 1, tex),
    0,
    BOARD.y,
    BOARD.z + 0.05,
  );
  stuff.mesh(
    root,
    new BoxGeometry(BOARD.w + 0.5, 0.08, 0.3),
    stuff.std(zone.color, zone.color),
    0,
    BOARD.y - BOARD.h / 2 - 0.3,
    BOARD.z,
  );
  if (high) DECOR[zone.prop](stuff, root, zone);
  return {
    group: root,
    lights,
    dispose() {
      sun.shadow.dispose();
      stuff.dispose();
      root.removeFromParent();
      lights.removeFromParent();
    },
  };
}

/** Starts loading the room kit and image-based lighting early (the hall calls this once). */
export function preloadInterior(renderer: WebGLRenderer | undefined, quality: Quality): () => void {
  const assets = retainEnvAssets(quality);
  let released = false;
  if (renderer) {
    void acquireEnvironmentMap(renderer, quality).catch(() => undefined);
  }
  return () => {
    if (released) return;
    released = true;
    assets.release();
    if (renderer) releaseEnvironmentMap(renderer);
  };
}

/**
 * Builds the zone's room. `quality: "low"` drops decorations and shadows. With the environment
 * kit already loaded (see `preloadInterior`) the room is built from it at once; otherwise the
 * flat-box room stands in and is replaced when the kit arrives (and stays if it never does).
 * `renderer` supplies the shared image-based lighting.
 */
export function buildInterior(
  zone: LobbyZone,
  look: AvatarLook,
  quality: Quality,
  renderer?: WebGLRenderer,
): Interior {
  const high = quality === "high";
  const scene = new Scene();
  scene.background = new Color(0x080e0f);

  // One texture for the flat-box room and the kit room (the swap reuses it).
  const boardTex = boardTexture(zone, quality);
  let disposed = false;
  const assets = retainEnvAssets(quality);
  let envMap = false;
  if (renderer) {
    envMap = true;
    void acquireEnvironmentMap(renderer, quality).then(
      (t) => {
        if (!disposed) scene.environment = t;
      },
      () => undefined,
    );
  }

  const mountLegacy = (): Room => {
    return legacyRoom(zone, quality, boardTex);
  };
  const mountEnv = (a: EnvAssets): Room => {
    return buildInteriorEnv({ assets: a, zone, quality, board: BOARD, boardTexture: boardTex });
  };
  let kitRoom = !!assets.ready();
  let room: Room;
  const ready = assets.ready();
  try {
    room = ready ? mountEnv(ready) : mountLegacy();
    kitRoom = !!ready;
  } catch {
    room = mountLegacy();
    kitRoom = false;
  }
  scene.add(room.group, room.lights);
  scene.environmentIntensity = ENV_INTENSITY;
  if (!ready) {
    assets.whenReady().then(
      (a) => {
        if (disposed) return;
        try {
          const next = mountEnv(a);
          room.dispose();
          room = next;
          kitRoom = true;
          scene.add(room.group, room.lights);
        } catch {
          // keep the flat-box room
        }
      },
      () => undefined,
    );
  }

  const bz = BOARD.z + 0.06;
  const boardCorners = [
    new Vector3(-BOARD.w / 2, BOARD.y + BOARD.h / 2, bz),
    new Vector3(BOARD.w / 2, BOARD.y + BOARD.h / 2, bz),
    new Vector3(BOARD.w / 2, BOARD.y - BOARD.h / 2, bz),
    new Vector3(-BOARD.w / 2, BOARD.y - BOARD.h / 2, bz),
  ] as const;

  // The people.
  let npc: Npc | undefined;
  if (zone.npc) {
    // Close-up: the full-detail model.
    npc = createNpc(zone.npc.role, quality, {
      lod: quality === "low" ? 1 : 0,
      castShadow: quality === "high",
    });
    npc.root.position.set(NPC_AT.x, 0, NPC_AT.z);
    scene.add(npc.root);
  }
  const player: Character = createCharacter(look, { quality });
  player.root.position.set(PLAYER_AT.x, 0, PLAYER_AT.z);
  player.root.rotation.y = Math.PI;
  scene.add(player.root);
  if (!high) {
    scene.traverse((o) => {
      (o as Mesh).castShadow = false;
    });
  }

  // Two cameras with the same framing: `layoutCamera` stays still so the DOM overlays sit on
  // fixed positions; `camera` sways a little.
  const mk = () => new PerspectiveCamera(MIN_VFOV, 1, 0.1, 80);
  const camera = mk();
  const layoutCamera = mk();
  const target = new Vector3(0, CAM.y + Math.tan(CAM.pitch) * (CAM.z - BOARD.z), BOARD.z);
  const aim = (c: PerspectiveCamera, dx = 0) => {
    c.position.set(CAM.x + dx, CAM.y, CAM.z);
    c.lookAt(target);
    c.updateMatrixWorld();
  };
  aim(camera);
  aim(layoutCamera);

  let clock = Math.random() * 10;
  /** Seconds the NPC keeps talking after greeting (the dialog's first line). */
  let talkLeft = 0;
  const v = new Vector3();
  const toCss = (cam: PerspectiveCamera, p: Vector3, w: number, h: number): Point => {
    v.copy(p).project(cam);
    return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h };
  };

  return {
    scene,
    camera,
    boardCorners,
    get toneMapping() {
      return kitRoom ? ACESFilmicToneMapping : NoToneMapping;
    },
    toneMappingExposure: 1,
    playerAt: PLAYER_AT,
    setAspect(aspect) {
      const a = Math.max(0.1, aspect);
      const vfov = Math.min(
        80,
        Math.max(MIN_VFOV, 2 * Math.atan(Math.tan(MIN_HFOV / 2) / a) * (180 / Math.PI)),
      );
      // Portrait phones dock the dialog at the bottom: slide the picture up a little (the board
      // keeps a margin above it) so the NPC stays clear of the dialog.
      const lift = a < 1 ? PORTRAIT_LIFT : 0;
      for (const c of [camera, layoutCamera]) {
        c.aspect = a;
        c.fov = vfov;
        if (lift) c.setViewOffset(100, 100, 0, lift * 100, 100, 100);
        else c.clearViewOffset();
        c.updateProjectionMatrix();
      }
    },
    layout(width, height) {
      layoutCamera.updateMatrixWorld();
      const [tl, , br] = boardCorners.map((p) => toCss(layoutCamera, p, width, height)) as [
        Point,
        Point,
        Point,
      ];
      const chest = toCss(layoutCamera, new Vector3(NPC_AT.x + 0.9, 1.25, NPC_AT.z), width, height);
      return { board: { x: tl.x, y: tl.y, w: br.x - tl.x, h: br.y - tl.y }, npc: chest };
    },
    setLook(next) {
      player.setLook(next);
    },
    greet() {
      npc?.greet();
      npc?.talk(true);
      talkLeft = GREETING_TALK_SECONDS;
    },
    update(dt, dolly = 0) {
      clock += dt;
      if (talkLeft > 0) {
        talkLeft -= dt;
        if (talkLeft <= 0) npc?.talk(false);
      }
      npc?.update(dt, { player: PLAYER_AT, inZone: true });
      player.update(dt, 0);
      camera.position.x = CAM.x + Math.sin(clock * 0.45) * 0.07;
      camera.position.y = CAM.y + Math.sin(clock * 0.31) * 0.025;
      camera.position.z = CAM.z - dolly * 2.2;
      camera.lookAt(target);
    },
    dispose() {
      disposed = true;
      npc?.dispose();
      player.dispose();
      room.dispose();
      boardTex.dispose();
      assets.release();
      if (renderer && envMap) releaseEnvironmentMap(renderer);
      scene.clear();
    },
  };
}
