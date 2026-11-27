import type { Square } from "chess.js";
import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MOUSE,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  Plane,
  PlaneGeometry,
  Raycaster,
  RingGeometry,
  Scene,
  Spherical,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { PieceCode } from "@/catalog/types";
import type { BoardTheme } from "@/catalog/types";
import type { Color as Side } from "../types";
import { squareToWorld, worldToSquare } from "./geometry";
import { type PieceResources, type PieceSet, PieceLayer } from "./pieces";

interface Mark {
  geo: BufferGeometry;
  mat: Material;
  layer: { y: number; order: number };
}

/** Scene lighting: warm royal-hall light that suits the gold/maroon tokens. */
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
  /** Neutral room reflections, kept dim so metallic piece materials are not black. */
  environmentIntensity: 0.45,
} as const;

/** Used only when the CSS tokens cannot be read. */
const FALLBACK = { primary: "#e1be7a", destructive: "#d46a5a", background: "#130d0e" } as const;

/** Distance 16.5 at fov 40 keeps the near frame corners in a square viewport. */
const CAMERA = {
  fov: 40,
  distance: 16.5,
  polar: 0.8,
  minPolar: Math.PI / 2 - 1.49,
  maxPolar: Math.PI / 2 - 0.28,
  minDistance: 10,
  maxDistance: 24,
  flipMs: 450,
} as const;

/**
 * Highlight layers: height above the squares and draw order (all are transparent, drawn after
 * the board and pieces, depth-tested so pieces still hide what is under them).
 */
const LAYER = {
  last: { y: 0.004, order: 1 },
  hover: { y: 0.005, order: 1 },
  selected: { y: 0.006, order: 2 },
  check: { y: 0.008, order: 3 },
  outline: { y: 0.01, order: 4 },
  target: { y: 0.012, order: 5 },
} as const;

/**
 * Highlight look. Fills sit under the piece base, so selected / last move / check also get an
 * edge band outside the widest footprint (0.8); targets get a dark outline so the gold reads on
 * light and dark squares alike.
 */
const MARK = {
  edgeOuter: 0.98,
  edgeInner: 0.84,
  dotRadius: 0.14,
  dotOutline: 0.035,
  ringInner: 0.41,
  ringOuter: 0.48,
  opacity: {
    selectedFill: 0.45,
    selectedEdge: 0.95,
    lastFill: 0.3,
    lastEdge: 0.6,
    checkEdge: 0.95,
    target: 0.95,
    outline: 0.75,
    hover: 0.15,
  },
} as const;

export interface Highlights {
  selected?: Square;
  legalTargets: Square[];
  lastMove?: [Square, Square];
  checkSquare?: Square;
  occupied: ReadonlyMap<Square, PieceCode>;
}

function cssColor(el: Element, name: string, fallback: string): Color {
  const v = getComputedStyle(el).getPropertyValue(name).trim();
  try {
    return new Color(v || fallback);
  } catch {
    return new Color(fallback);
  }
}

/** Radial fade from `color` to transparent, like the 2D check marker. */
function radialTexture(color: Color): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d");
  if (ctx) {
    const hex = color.getHexString();
    const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(",");
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, `rgba(${rgb},1)`);
    g.addColorStop(0.6, `rgba(${rgb},0.7)`);
    g.addColorStop(1, `rgba(${rgb},0.15)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/** A flat square band (outer minus inner) on y = 0: four quads, no triangulator needed. */
function squareBand(outer: number, inner: number): BufferGeometry {
  const o = outer / 2;
  const i = inner / 2;
  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const;
  const pos = [
    ...corners.flatMap(([x, z]) => [x * o, 0, z * o]),
    ...corners.flatMap(([x, z]) => [x * i, 0, z * i]),
  ];
  const index: number[] = [];
  for (let k = 0; k < 4; k++) {
    const n = (k + 1) % 4;
    index.push(k, 4 + n, n, k, 4 + k, 4 + n);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  return g;
}

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
}

/**
 * Imperative three.js scene for the 3D board. Renders on demand only: a frame is requested on
 * changes, control moves and while an animation runs; there is no perpetual loop.
 */
export class BoardScene {
  readonly canvas: HTMLCanvasElement;
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(CAMERA.fov, 1, 0.5, 60);
  private controls: OrbitControls;
  private pieces: PieceLayer;
  private highlightGroup = new Group();
  private hoverMesh: Mesh;
  private geometries: BufferGeometry[] = [];
  private materials: Material[] = [];
  private squareMats: { light: MeshStandardMaterial; dark: MeshStandardMaterial };
  private frameMat: MeshStandardMaterial;
  private trimMat: MeshStandardMaterial;
  private marks: Record<
    "selectedFill" | "selectedEdge" | "lastFill" | "lastEdge" | "check" | "checkEdge",
    Mark
  > &
    Record<"dot" | "dotOutline" | "ring" | "ringOutline", Mark>;
  private pieceResources?: PieceResources;
  private disposables: (() => void)[] = [];
  private frameId = 0;
  private flip?: { from: number; to: number; start: number };
  private orientation?: Side;
  private reducedMotion: boolean;
  private raycaster = new Raycaster();
  private plane = new Plane(new Vector3(0, 1, 0), 0);

  constructor(container: HTMLElement) {
    this.reducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.canvas = this.renderer.domElement;
    this.canvas.style.display = "block";
    this.canvas.style.width = "100%";
    this.canvas.style.height = "100%";
    this.canvas.style.touchAction = "none";
    container.appendChild(this.canvas);

    this.addLights();
    const pmrem = new PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    const envMap = pmrem.fromScene(room, 0.04).texture;
    room.dispose();
    pmrem.dispose();
    this.scene.environment = envMap;
    this.scene.environmentIntensity = LIGHTS.environmentIntensity;
    this.disposables.push(() => envMap.dispose());

    // Board: 64 squares on y = 0, a trim band, and the frame below them.
    const squareGeo = this.track(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
    this.squareMats = {
      light: this.trackMat(new MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 })),
      dark: this.trackMat(new MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 })),
    };
    for (let f = 0; f < 8; f++) {
      for (let r = 0; r < 8; r++) {
        const dark = (f + r) % 2 === 0;
        const m = new Mesh(squareGeo, dark ? this.squareMats.dark : this.squareMats.light);
        m.position.set(f - 3.5, 0, 3.5 - r);
        m.receiveShadow = true;
        this.scene.add(m);
      }
    }
    this.trimMat = this.trackMat(new MeshStandardMaterial({ roughness: 0.35, metalness: 0.5 }));
    const trim = new Mesh(this.track(new BoxGeometry(8.24, 0.3, 8.24)), this.trimMat);
    trim.position.y = -0.003 - 0.15;
    trim.receiveShadow = true;
    this.frameMat = this.trackMat(new MeshStandardMaterial({ roughness: 0.6, metalness: 0.1 }));
    const frame = new Mesh(this.track(new BoxGeometry(9.1, 0.36, 9.1)), this.frameMat);
    frame.position.y = -0.03 - 0.18;
    frame.receiveShadow = true;
    this.scene.add(trim, frame);

    // Highlight overlays share geometry and materials; meshes are rebuilt per update.
    const primary = cssColor(container, "--color-primary", FALLBACK.primary);
    const destructive = cssColor(container, "--color-destructive", FALLBACK.destructive);
    const dark = cssColor(container, "--color-background", FALLBACK.background);
    const flat = (color: Color, opacity: number) =>
      this.trackMat(
        new MeshBasicMaterial({
          color,
          transparent: true,
          opacity,
          depthWrite: false,
          side: DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -4,
        }),
      );
    const checkTex = radialTexture(destructive);
    this.disposables.push(() => checkTex.dispose());
    const checkMat = flat(new Color(1, 1, 1), 1); // white: the texture carries the colour
    checkMat.map = checkTex;
    const square = this.track(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
    const edge = this.track(squareBand(MARK.edgeOuter, MARK.edgeInner));
    const r = MARK.dotRadius;
    const op = MARK.opacity;
    this.marks = {
      selectedFill: { geo: square, mat: flat(primary, op.selectedFill), layer: LAYER.selected },
      selectedEdge: { geo: edge, mat: flat(primary, op.selectedEdge), layer: LAYER.selected },
      lastFill: { geo: square, mat: flat(primary, op.lastFill), layer: LAYER.last },
      lastEdge: { geo: edge, mat: flat(primary, op.lastEdge), layer: LAYER.last },
      check: { geo: square, mat: checkMat, layer: LAYER.check },
      checkEdge: { geo: edge, mat: flat(destructive, op.checkEdge), layer: LAYER.check },
      dot: {
        geo: this.track(new CircleGeometry(r, 40).rotateX(-Math.PI / 2)),
        mat: flat(primary, op.target),
        layer: LAYER.target,
      },
      dotOutline: {
        geo: this.track(new RingGeometry(r - 0.005, r + MARK.dotOutline, 40).rotateX(-Math.PI / 2)),
        mat: flat(dark, op.outline),
        layer: LAYER.outline,
      },
      ring: {
        geo: this.track(new RingGeometry(MARK.ringInner, MARK.ringOuter, 56).rotateX(-Math.PI / 2)),
        mat: flat(primary, op.target),
        layer: LAYER.target,
      },
      ringOutline: {
        geo: this.track(
          new RingGeometry(MARK.ringInner - 0.025, MARK.ringOuter + 0.025, 56).rotateX(
            -Math.PI / 2,
          ),
        ),
        mat: flat(dark, op.outline),
        layer: LAYER.outline,
      },
    };
    this.scene.add(this.highlightGroup);
    this.hoverMesh = new Mesh(square, flat(primary, op.hover));
    this.hoverMesh.visible = false;
    this.hoverMesh.position.y = LAYER.hover.y;
    this.hoverMesh.renderOrder = LAYER.hover.order;
    this.scene.add(this.hoverMesh);

    this.pieces = new PieceLayer(!this.reducedMotion);
    this.scene.add(this.pieces.group);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.mouseButtons = { LEFT: null, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE };
    this.controls.rotateSpeed = 0.5;
    this.controls.addEventListener("start", () => {
      this.flip = undefined;
    });
    this.controls.enablePan = false;
    this.controls.enableDamping = false;
    this.controls.minPolarAngle = CAMERA.minPolar;
    this.controls.maxPolarAngle = CAMERA.maxPolar;
    this.controls.minDistance = CAMERA.minDistance;
    this.controls.maxDistance = CAMERA.maxDistance;
    this.controls.target.set(0, 0, 0);
    this.controls.addEventListener("change", this.requestRender);
    this.placeCamera(0);
  }

  private track<T extends BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private trackMat<T extends Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  private addLights() {
    const hemi = new HemisphereLight(LIGHTS.skyColor, LIGHTS.groundColor, LIGHTS.hemiIntensity);
    const key = new DirectionalLight(LIGHTS.keyColor, LIGHTS.keyIntensity);
    key.position.set(...LIGHTS.keyPosition);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.02;
    const cam = key.shadow.camera;
    cam.left = cam.bottom = -6;
    cam.right = cam.top = 6;
    cam.near = 1;
    cam.far = 30;
    const rim = new DirectionalLight(LIGHTS.rimColor, LIGHTS.rimIntensity);
    rim.position.set(...LIGHTS.rimPosition);
    this.scene.add(hemi, key, rim);
  }

  setTheme(theme: BoardTheme) {
    this.squareMats.light.color.set(theme.light);
    this.squareMats.dark.color.set(theme.dark);
    this.frameMat.color.set(theme.frame);
    this.trimMat.color.set(theme.trim);
    this.requestRender();
  }

  /** Takes ownership of a piece set's resources and releases the previous set's. */
  setTemplates(set: PieceSet) {
    this.pieces.setTemplates(set.templates);
    this.releasePieceResources();
    this.pieceResources = set.resources;
    this.requestRender();
  }

  /**
   * Material clones are ours, so they are disposed. Geometry and textures are shared with the
   * cached GLB: dispose() there only frees this renderer's GPU copies and removes the dispose
   * listeners three registered on them (which would otherwise keep this renderer alive). Another
   * renderer still using them simply uploads them again.
   */
  private releasePieceResources() {
    const r = this.pieceResources;
    if (!r) return;
    for (const m of r.materials) m.dispose();
    for (const g of r.geometries) g.dispose();
    for (const t of r.textures) t.dispose();
    this.pieceResources = undefined;
  }

  setPieces(pieces: ReadonlyMap<Square, PieceCode>) {
    this.pieces.setPieces(pieces, performance.now());
    this.requestRender();
  }

  setHighlights(h: Highlights) {
    this.highlightGroup.clear();
    const k = this.marks;
    const put = (sq: Square, ...marks: Mark[]) => {
      const { x, z } = squareToWorld(sq);
      for (const { geo, mat, layer } of marks) {
        const m = new Mesh(geo, mat);
        m.position.set(x, layer.y, z);
        m.renderOrder = layer.order;
        this.highlightGroup.add(m);
      }
    };
    if (h.lastMove) for (const sq of h.lastMove) put(sq, k.lastFill, k.lastEdge);
    if (h.selected) put(h.selected, k.selectedFill, k.selectedEdge);
    if (h.checkSquare) put(h.checkSquare, k.check, k.checkEdge);
    for (const sq of h.legalTargets) {
      if (h.occupied.has(sq)) put(sq, k.ringOutline, k.ring);
      else put(sq, k.dotOutline, k.dot);
    }
    this.requestRender();
  }

  setHover(sq: Square | undefined) {
    const visible = sq !== undefined;
    if (visible) {
      const { x, z } = squareToWorld(sq);
      this.hoverMesh.position.set(x, LAYER.hover.y, z);
    }
    if (visible || this.hoverMesh.visible) {
      this.hoverMesh.visible = visible;
      this.requestRender();
    }
  }

  /** Camera behind the given side; animated when it changes after the first placement. */
  setOrientation(side: Side) {
    if (side === this.orientation) return;
    const first = this.orientation === undefined;
    this.orientation = side;
    const target = side === "white" ? 0 : Math.PI;
    if (first || this.reducedMotion) {
      this.placeCamera(target);
      return;
    }
    const s = new Spherical().setFromVector3(
      this.camera.position.clone().sub(this.controls.target),
    );
    let delta = target - s.theta;
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    if (Math.abs(Math.abs(delta) - Math.PI) < 1e-3) delta = Math.PI;
    this.flip = { from: s.theta, to: s.theta + delta, start: performance.now() };
    this.requestRender();
  }

  /**
   * The square under a client-space point, if any. A piece hit counts for the square it stands
   * on (a tall piece would otherwise pick the square behind it); else the ray meets y = 0.
   */
  pick(clientX: number, clientY: number): Square | undefined {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return undefined;
    const ndc = new Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const onPiece = this.pieces.squareOf(this.raycaster);
    if (onPiece) return onPiece;
    const hit = this.raycaster.ray.intersectPlane(this.plane, new Vector3());
    return hit ? worldToSquare(hit.x, hit.z) : undefined;
  }

  resize(width: number, height: number) {
    if (width <= 0 || height <= 0) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    // Keep the whole board in view when the box is taller than wide.
    this.camera.fov = width >= height ? CAMERA.fov : CAMERA.fov * Math.min(1.6, height / width);
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  requestRender = () => {
    if (this.frameId) return;
    this.frameId = requestAnimationFrame(this.frame);
  };

  private frame = (now: number) => {
    this.frameId = 0;
    let busy = this.pieces.tick(now);
    if (this.flip) {
      const t = Math.min(1, (now - this.flip.start) / CAMERA.flipMs);
      const theta = this.flip.from + (this.flip.to - this.flip.from) * easeInOut(t);
      this.rotateCamera(theta);
      if (t >= 1) this.flip = undefined;
      else busy = true;
    }
    this.renderer.render(this.scene, this.camera);
    if (busy) this.requestRender();
  };

  private placeCamera(theta: number) {
    const s = new Spherical(CAMERA.distance, CAMERA.polar, theta);
    this.camera.position.setFromSpherical(s).add(this.controls.target);
    this.camera.lookAt(this.controls.target);
    this.controls.update();
    this.requestRender();
  }

  private rotateCamera(theta: number) {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const s = new Spherical().setFromVector3(offset);
    s.theta = theta;
    this.camera.position.setFromSpherical(s).add(this.controls.target);
    this.camera.lookAt(this.controls.target);
    this.controls.update();
  }

  dispose() {
    cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    this.controls.removeEventListener("change", this.requestRender);
    this.controls.dispose();
    this.pieces.dispose();
    this.releasePieceResources();
    this.highlightGroup.clear();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const d of this.disposables) d();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
