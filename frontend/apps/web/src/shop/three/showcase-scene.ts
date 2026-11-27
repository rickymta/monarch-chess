import {
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  type Material,
  type BufferGeometry,
  MOUSE,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  TorusGeometry,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { PieceSet } from "@/board/three/pieces";
import { PEDESTAL, PIECE_SCALE, showcaseSlots } from "./showcase-layout";

// Same warm light as the board scene.
const LIGHTS = {
  skyColor: "#fff1da",
  groundColor: "#3b2318",
  hemiIntensity: 1.1,
  keyColor: "#ffd9a3",
  keyIntensity: 2.4,
  rimColor: "#ff9a5c",
  rimIntensity: 0.7,
  environmentIntensity: 0.45,
} as const;

const CAMERA = {
  fov: 36,
  distance: 16,
  polar: 1.08,
  minDistance: 8,
  maxDistance: 24,
  target: [0, 0.7, 0] as const,
  autoRotateSpeed: 1.2,
} as const;

/**
 * Round two-step pedestal with the 12 pieces of one set. Renders on demand: the loop only runs
 * while auto-rotate is on, otherwise a frame is drawn on control changes and updates.
 */
export class ShowcaseScene {
  readonly canvas: HTMLCanvasElement;
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(CAMERA.fov, 1, 0.5, 80);
  private controls: OrbitControls;
  private pieceGroup = new Group();
  private pieceResources?: PieceSet["resources"];
  private geometries: BufferGeometry[] = [];
  private materials: Material[] = [];
  private disposables: (() => void)[] = [];
  private frameId = 0;
  private autoRotateWanted = false;
  private interacting = false;
  private lastTime = 0;
  private reducedMotion: boolean;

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

    const hemi = new HemisphereLight(LIGHTS.skyColor, LIGHTS.groundColor, LIGHTS.hemiIntensity);
    const key = new DirectionalLight(LIGHTS.keyColor, LIGHTS.keyIntensity);
    key.position.set(5, 12, 8);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.02;
    const cam = key.shadow.camera;
    cam.left = cam.bottom = -7;
    cam.right = cam.top = 7;
    cam.near = 1;
    cam.far = 35;
    const rim = new DirectionalLight(LIGHTS.rimColor, LIGHTS.rimIntensity);
    rim.position.set(-6, 6, -8);
    this.scene.add(hemi, key, rim);

    const pmrem = new PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    const envMap = pmrem.fromScene(room, 0.04).texture;
    room.dispose();
    pmrem.dispose();
    this.scene.environment = envMap;
    this.scene.environmentIntensity = LIGHTS.environmentIntensity;
    this.disposables.push(() => envMap.dispose());

    this.buildPedestal();
    this.scene.add(this.pieceGroup);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: null };
    this.controls.enablePan = false;
    this.controls.enableDamping = false;
    this.controls.minPolarAngle = 0.35;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.08;
    this.controls.minDistance = CAMERA.minDistance;
    this.controls.maxDistance = CAMERA.maxDistance;
    this.controls.autoRotateSpeed = CAMERA.autoRotateSpeed;
    this.controls.target.set(...CAMERA.target);
    this.camera.position
      .set(
        Math.sin(0.35) * Math.sin(CAMERA.polar),
        Math.cos(CAMERA.polar),
        Math.cos(0.35) * Math.sin(CAMERA.polar),
      )
      .multiplyScalar(CAMERA.distance)
      .add(this.controls.target);
    this.camera.lookAt(this.controls.target);
    this.controls.update();
    this.controls.addEventListener("change", this.requestRender);
    this.controls.addEventListener("start", this.onStart);
    this.controls.addEventListener("end", this.onEnd);
  }

  private track<T extends BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private trackMat<T extends Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  private buildPedestal() {
    const stone = this.trackMat(
      new MeshStandardMaterial({ color: "#16201f", roughness: 0.55, metalness: 0.35 }),
    );
    const gold = this.trackMat(
      new MeshStandardMaterial({ color: "#d9bd7e", roughness: 0.3, metalness: 0.85 }),
    );
    const { lowerRadius, lowerHeight, upperRadius, upperHeight } = PEDESTAL;
    const lower = new Mesh(
      this.track(new CylinderGeometry(lowerRadius, lowerRadius + 0.15, lowerHeight, 96)),
      stone,
    );
    lower.position.y = lowerHeight / 2;
    const upper = new Mesh(
      this.track(new CylinderGeometry(upperRadius, upperRadius + 0.1, upperHeight, 96)),
      stone,
    );
    upper.position.y = lowerHeight + upperHeight / 2;
    for (const m of [lower, upper]) {
      m.receiveShadow = true;
      m.castShadow = true;
    }
    const ring = (radius: number, y: number) => {
      const r = new Mesh(this.track(new TorusGeometry(radius, 0.035, 12, 128)), gold);
      r.rotation.x = Math.PI / 2;
      r.position.y = y;
      return r;
    };
    this.scene.add(
      lower,
      upper,
      ring(lowerRadius + 0.075, lowerHeight - 0.02),
      ring(upperRadius + 0.05, lowerHeight + upperHeight - 0.02),
    );
  }

  /** Takes ownership of a piece set's resources and releases the previous set's. */
  setPieceSet(set: PieceSet) {
    for (const child of [...this.pieceGroup.children]) this.pieceGroup.remove(child);
    this.releasePieceResources();
    this.pieceResources = set.resources;
    for (const slot of showcaseSlots()) {
      const template = set.templates[slot.code];
      if (!template) continue;
      const holder = new Group();
      holder.add(template.clone(true));
      holder.scale.setScalar(PIECE_SCALE);
      holder.position.set(slot.x, slot.y, slot.z);
      this.pieceGroup.add(holder);
    }
    this.requestRender();
  }

  /** Material clones are ours; geometry and textures are shared with the cached GLB (see BoardScene). */
  private releasePieceResources() {
    const r = this.pieceResources;
    if (!r) return;
    for (const m of r.materials) m.dispose();
    for (const g of r.geometries) g.dispose();
    for (const t of r.textures) t.dispose();
    this.pieceResources = undefined;
  }

  setAutoRotate(on: boolean) {
    this.autoRotateWanted = on && !this.reducedMotion;
    this.controls.autoRotate = this.autoRotateWanted && !this.interacting;
    if (this.autoRotateWanted) this.lastTime = 0;
    this.requestRender();
  }

  resize(width: number, height: number) {
    if (width <= 0 || height <= 0) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    // A tall box keeps the pedestal's width in view by widening the vertical field.
    this.camera.fov = width >= height ? CAMERA.fov : CAMERA.fov * Math.min(1.7, height / width);
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  private onStart = () => {
    this.interacting = true;
    this.controls.autoRotate = false;
  };

  private onEnd = () => {
    this.interacting = false;
    this.controls.autoRotate = this.autoRotateWanted;
    this.requestRender();
  };

  requestRender = () => {
    if (this.frameId) return;
    this.frameId = requestAnimationFrame(this.frame);
  };

  private frame = (now: number) => {
    this.frameId = 0;
    const dt = this.lastTime ? Math.min(0.1, (now - this.lastTime) / 1000) : 0;
    this.lastTime = now;
    // update() with auto-rotate on fires "change", which only re-requests this same frame loop.
    this.controls.update(dt || undefined);
    this.renderer.render(this.scene, this.camera);
    if (this.controls.autoRotate) this.requestRender();
    else this.lastTime = 0;
  };

  /** Where the camera looks; exposed for tests and tooling. */
  get target(): Vector3 {
    return this.controls.target;
  }

  dispose() {
    cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    this.controls.removeEventListener("change", this.requestRender);
    this.controls.removeEventListener("start", this.onStart);
    this.controls.removeEventListener("end", this.onEnd);
    this.controls.dispose();
    this.pieceGroup.clear();
    this.releasePieceResources();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const d of this.disposables) d();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
