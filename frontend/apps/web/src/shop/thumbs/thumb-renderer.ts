import {
  BoxGeometry,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  type Material,
  type Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  Texture,
  Vector3,
  WebGLRenderer,
  type WebGLRenderTarget,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { buildTemplates } from "@/board/three/pieces";
import type { BoardTheme, PieceCode } from "@/catalog/types";
import { boxCorners, fitDistance, viewDirection, type V3 } from "./thumb-frame";

/**
 * Thumbnail renderer. Only load it with `import()`: it pulls in three.js. One WebGLRenderer is
 * shared by all jobs (created lazily, jobs run one after another) and released after idle time.
 */

const IDLE_MS = 20_000;
const FOV = 30;

// Same warm light as the board scene.
const LIGHTS = {
  skyColor: "#fff1da",
  groundColor: "#3b2318",
  hemiIntensity: 1.1,
  keyColor: "#ffd9a3",
  keyIntensity: 2.4,
  keyPosition: [4, 11, 6] as const,
  rimColor: "#ff9a5c",
  rimIntensity: 0.7,
  rimPosition: [-6, 5, -7] as const,
  environmentIntensity: 0.45,
} as const;

let renderer: WebGLRenderer | undefined;
let envTarget: WebGLRenderTarget | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let chain: Promise<unknown> = Promise.resolve();

function getRenderer(): WebGLRenderer {
  if (!renderer) {
    const canvas = document.createElement("canvas");
    renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    const lost = renderer;
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      if (renderer === lost) releaseRenderer();
    });
    renderer.setPixelRatio(1);
    renderer.setClearColor(0x000000, 0);
    const pmrem = new PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    envTarget = pmrem.fromScene(room, 0.04);
    room.dispose();
    pmrem.dispose();
  }
  return renderer;
}

function releaseRenderer() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = undefined;
  if (!renderer) return;
  envTarget?.dispose();
  envTarget = undefined;
  renderer.dispose();
  renderer.forceContextLoss();
  renderer = undefined;
}

/**
 * Runs jobs strictly one after another; a failed job does not block the next. The renderer (and
 * its environment map) exists before a job starts, and the idle timer only runs while the queue
 * is empty, so waiting for the network never keeps it alive.
 */
let queued = 0;
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  queued++;
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = undefined;
  const run = chain.then(async () => {
    try {
      getRenderer();
      return await job();
    } finally {
      if (--queued === 0) idleTimer = setTimeout(releaseRenderer, IDLE_MS);
    }
  });
  chain = run.catch(() => undefined);
  return run;
}

function addLights(scene: Scene) {
  const hemi = new HemisphereLight(LIGHTS.skyColor, LIGHTS.groundColor, LIGHTS.hemiIntensity);
  const key = new DirectionalLight(LIGHTS.keyColor, LIGHTS.keyIntensity);
  key.position.set(...LIGHTS.keyPosition);
  const rim = new DirectionalLight(LIGHTS.rimColor, LIGHTS.rimIntensity);
  rim.position.set(...LIGHTS.rimPosition);
  scene.add(hemi, key, rim);
  scene.environment = envTarget?.texture ?? null;
  scene.environmentIntensity = LIGHTS.environmentIntensity;
}

/** Frees geometry, materials and their textures under `root` (and closes decoded bitmaps). */
function disposeTree(root: Object3D) {
  const textures = new Set<Texture>();
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const mats: Material[] = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      for (const v of Object.values(m)) if (v instanceof Texture) textures.add(v);
      m.dispose();
    }
  });
  for (const t of textures) {
    const img = t.image as unknown;
    t.dispose();
    if (typeof ImageBitmap !== "undefined" && img instanceof ImageBitmap) img.close();
  }
}

function toBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  const encode = (type: string, quality?: number) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  return encode("image/webp", 0.9).then(
    async (b) => b ?? (await encode("image/png")) ?? Promise.reject(new Error("toBlob failed")),
  );
}

/** Frames `points` from `dir`, renders, and returns the encoded image. */
async function shoot(
  scene: Scene,
  points: V3[],
  center: V3,
  dir: V3,
  px: number,
  fill: number,
): Promise<Blob> {
  const r = getRenderer();
  r.setSize(px, px, false);
  const camera = new PerspectiveCamera(FOV, 1, 0.1, 200);
  const dist = fitDistance(points, center, dir, FOV, 1, fill);
  camera.position.set(
    center[0] + dir[0] * dist,
    center[1] + dir[1] * dist,
    center[2] + dir[2] * dist,
  );
  camera.lookAt(new Vector3(...center));
  camera.updateMatrixWorld(true);
  r.render(scene, camera);
  if (r.getContext().isContextLost()) {
    releaseRenderer();
    throw new Error("WebGL context lost");
  }
  return toBlob(r.domElement);
}

function worldBox(root: Object3D): { min: V3; max: V3 } {
  const min = new Vector3(Infinity, Infinity, Infinity);
  const max = new Vector3(-Infinity, -Infinity, -Infinity);
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.computeBoundingBox();
    const bb = mesh.geometry.boundingBox;
    if (!bb) return;
    for (const c of boxCorners([bb.min.x, bb.min.y, bb.min.z], [bb.max.x, bb.max.y, bb.max.z])) {
      const v = new Vector3(...c).applyMatrix4(mesh.matrixWorld);
      min.min(v);
      max.max(v);
    }
  });
  return { min: [min.x, min.y, min.z], max: [max.x, max.y, max.z] };
}

export function renderPiecesThumb(args: {
  url: string;
  nodes: Record<PieceCode, string>;
  px: number;
}): Promise<Blob> {
  // Download outside the queue so several models load in parallel.
  return new GLTFLoader().loadAsync(args.url).then((gltf) =>
    enqueue(async () => {
      const scene = new Scene();
      try {
        gltf.scene.updateMatrixWorld(true);
        const set = buildTemplates(gltf.scene, args.nodes, ["wk", "bq"]);
        const wk = set.templates.wk;
        const bq = set.templates.bq;
        if (!wk || !bq) throw new Error("missing piece nodes");

        const stage = new Group();
        const baseMat = new MeshStandardMaterial({
          color: "#101b1b",
          roughness: 0.5,
          metalness: 0.4,
        });
        const base = new Mesh(new CylinderGeometry(0.82, 0.86, 0.08, 48), baseMat);
        base.position.y = -0.04;
        const pair = new Group();
        const left = wk.clone(true);
        left.position.set(-0.32, 0, -0.22);
        const right = bq.clone(true);
        right.position.set(0.32, 0, 0.22);
        pair.add(left, right);
        stage.add(base, pair);
        scene.add(stage);
        addLights(scene);

        // Frame the pieces only: the base may run off the edges, the pieces should fill the tile.
        const box = worldBox(pair);
        const center: V3 = [0, (box.min[1] + box.max[1]) / 2, 0];
        return await shoot(
          scene,
          boxCorners(box.min, box.max),
          center,
          viewDirection(0.35, 0.3),
          args.px,
          0.94,
        );
      } finally {
        // Scene holds the cloned materials; the GLB holds the shared geometry and textures.
        disposeTree(scene);
        disposeTree(gltf.scene);
      }
    }).catch((e: unknown) => {
      disposeTree(gltf.scene);
      throw e;
    }),
  );
}

export function renderBoardThumb(args: { theme: BoardTheme; px: number }): Promise<Blob> {
  return enqueue(async () => {
    const { theme } = args;
    const scene = new Scene();
    try {
      const plane = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
      const light = new MeshStandardMaterial({
        color: theme.light,
        roughness: 0.55,
        metalness: 0.05,
      });
      const dark = new MeshStandardMaterial({
        color: theme.dark,
        roughness: 0.55,
        metalness: 0.05,
      });
      const board = new Group();
      for (let f = 0; f < 8; f++) {
        for (let r = 0; r < 8; r++) {
          const m = new Mesh(plane, (f + r) % 2 === 0 ? dark : light);
          m.position.set(f - 3.5, 0, 3.5 - r);
          board.add(m);
        }
      }
      const trim = new Mesh(
        new BoxGeometry(8.24, 0.3, 8.24),
        new MeshStandardMaterial({ color: theme.trim, roughness: 0.35, metalness: 0.5 }),
      );
      trim.position.y = -0.153;
      const frame = new Mesh(
        new BoxGeometry(9.1, 0.36, 9.1),
        new MeshStandardMaterial({ color: theme.frame, roughness: 0.6, metalness: 0.1 }),
      );
      frame.position.y = -0.21;
      board.add(trim, frame);
      scene.add(board);
      addLights(scene);

      const pts = boxCorners([-4.55, -0.39, -4.55], [4.55, 0, 4.55]);
      return await shoot(scene, pts, [0, -0.1, 0], viewDirection(0.22, 0.72), args.px, 0.98);
    } finally {
      disposeTree(scene);
    }
  });
}
