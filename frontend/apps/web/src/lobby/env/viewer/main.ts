/**
 * Dev-only environment viewer (`/env-viewer.html`, not part of the production build). Query:
 * - `file=kit|props` (default kit), `lod=1`, `only=<Node>[,<Node>…]` (one piece: orbit with the mouse);
 * - `yaw` (deg), `pitch` (deg), `zoom=<k>`, `cols=<n>` for the grid, `tone=none`, `ibl=0`;
 * - `bg=floor|plain`, `cut=1` clips nothing (reserved), `wire=1` draws wireframes.
 * Sets `window.__viewerReady = true` once the model, HDRI and layout are ready.
 */
import {
  ACESFilmicToneMapping,
  Box3,
  Color,
  DirectionalLight,
  EquirectangularReflectionMapping,
  Group,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";

const q = new URLSearchParams(location.search);
const file = `${q.get("file") ?? "kit"}${q.get("lod") === "1" ? ".lod1" : ""}.glb`;
const onlyList = q.get("only")?.split(",") ?? null;
const only = onlyList && onlyList.length === 1 ? onlyList[0]! : null;

const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = SRGBColorSpace;
if (q.get("tone") !== "none") renderer.toneMapping = ACESFilmicToneMapping;
renderer.toneMappingExposure = Number(q.get("exposure") ?? 1);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFSoftShadowMap;
document.body.prepend(renderer.domElement);

const scene = new Scene();
scene.background = new Color(0x1a2022);
const sun = new DirectionalLight(0xffe9c9, 2.2);
sun.position.set(6, 12, 8);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
scene.add(sun);
scene.add(sun.target);

const camera = new PerspectiveCamera(32, innerWidth / innerHeight, 0.05, 400);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = false;

addEventListener("resize", () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});

async function loadEnvironment(): Promise<void> {
  if (q.get("ibl") === "0") return;
  const hdr = await new RGBELoader().loadAsync("/models/env/hall.hdr");
  hdr.mapping = EquirectangularReflectionMapping;
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromEquirectangular(hdr).texture;
  scene.environmentIntensity = Number(q.get("ibli") ?? 1);
  hdr.dispose();
  pmrem.dispose();
}

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);

const labels = document.getElementById("labels")!;
const stats = document.getElementById("stats")!;
const entries: { obj: Object3D; name: string; box: Box3 }[] = [];

async function main(): Promise<void> {
  const [gltf] = await Promise.all([loader.loadAsync(`/models/env/${file}`), loadEnvironment()]);
  const roots = gltf.scene.children.filter(
    (c) =>
      /^(Kit|Prop)_/.test(c.name) &&
      c.name !== "Kit__MaterialLibrary" &&
      (!onlyList || onlyList.includes(c.name)),
  );
  for (const obj of roots) {
    obj.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
        if (q.get("wire")) (m.material as MeshStandardMaterial).wireframe = true;
      }
    });
    obj.updateMatrixWorld(true);
    entries.push({ obj, name: obj.name, box: new Box3().setFromObject(obj) });
  }
  // Lay pieces out left → right in rows no wider than `rowW`.
  const rowW = Number(q.get("rowW") ?? (only ? 1 : 26));
  const gap = 0.9;
  let x = 0;
  let z = 0;
  let rowD = 0;
  const placed: { name: string; pos: Vector3; top: number }[] = [];
  let maxX = 0;
  for (const e of entries) {
    const w = e.box.max.x - e.box.min.x;
    const d = e.box.max.z - e.box.min.z;
    if (x > 0 && x + w > rowW) {
      x = 0;
      z -= rowD + gap + 1.2;
      rowD = 0;
    }
    e.obj.position.set(x - e.box.min.x, 0, z - e.box.max.z);
    placed.push({ name: e.name, pos: new Vector3(x + w / 2, 0, z - d / 2), top: e.box.max.y });
    x += w + gap;
    maxX = Math.max(maxX, x - gap);
    rowD = Math.max(rowD, d);
    scene.add(e.obj);
  }
  const depth = -z + rowD;
  const centre = new Vector3(maxX / 2, 1.6, -depth / 2);
  if (only) {
    const b = entries[0]!.box;
    centre.set(placed[0]!.pos.x, (b.max.y - b.min.y) / 2, placed[0]!.pos.z);
  }
  const size = Math.max(maxX, depth * 1.3, (only ? entries[0]!.box.max.y : 4) * 1.5);
  const yaw = (Number(q.get("yaw") ?? (only ? 28 : 0)) * Math.PI) / 180;
  const pitch = (Number(q.get("pitch") ?? (only ? 12 : 18)) * Math.PI) / 180;
  const dist =
    (size * 0.95) / Number(q.get("zoom") ?? 1) / Math.tan((camera.fov * Math.PI) / 360) / 1.6;
  camera.position.set(
    centre.x + Math.sin(yaw) * Math.cos(pitch) * dist,
    centre.y + Math.sin(pitch) * dist,
    centre.z + Math.cos(yaw) * Math.cos(pitch) * dist,
  );
  controls.target.copy(centre);
  controls.update();
  sun.position.set(centre.x + 8, 14, centre.z + 10);
  sun.target.position.copy(centre);
  const s = Math.max(maxX, depth) * 0.75 + 6;
  Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: 80 });
  sun.shadow.camera.updateProjectionMatrix();
  if (q.get("bg") !== "plain") {
    const floor = new Mesh(
      new PlaneGeometry(maxX + 20, depth + 20),
      new MeshStandardMaterial({ color: 0x555a5c, roughness: 0.8 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(centre.x, -0.002, centre.z);
    floor.receiveShadow = true;
    scene.add(floor);
  }
  camera.updateMatrixWorld();
  const holder = new Group();
  void holder;
  if (!only || q.get("labels")) {
    for (const p of placed) {
      const v = new Vector3(p.pos.x, 0, p.pos.z + 0.0).project(camera);
      const el = document.createElement("span");
      el.textContent = p.name.replace(/^(Kit|Prop)_/, "");
      el.style.left = `${((v.x + 1) / 2) * 100}%`;
      el.style.top = `${((1 - v.y) / 2) * 100}%`;
      labels.append(el);
    }
  }
  (window as unknown as { __viewerReady: boolean }).__viewerReady = true;
}

void main();

function frame(): void {
  renderer.render(scene, camera);
  const i = renderer.info;
  stats.textContent = `${file} · draw ${i.render.calls} · tris ${i.render.triangles} · tex ${i.memory.textures}`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
