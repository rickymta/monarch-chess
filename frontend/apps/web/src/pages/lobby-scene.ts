import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { buildTemplates, loadModel } from "@/board/three/pieces";
import type { PieceCode } from "@/catalog/types";

export async function mountHall(
  host: HTMLElement,
  model: { url: string; nodes: Record<PieceCode, string> },
) {
  const source = await loadModel(model.url);
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  const scene = new T.Scene();
  const owned: (T.BufferGeometry | T.Material)[] = [];
  function own<A extends T.Material | T.BufferGeometry>(value: A) {
    owned.push(value);
    return value;
  }
  const stone = (color: number, metalness = 0) =>
    own(new T.MeshStandardMaterial({ color, metalness, roughness: 0.52 }));
  const marble = stone(0x31504d),
    tile = stone(0xdac8a6),
    dark = stone(0x253e3b),
    brass = stone(0xb99755, 0.45);
  function add(geo: T.BufferGeometry, mat: T.Material, x: number, y: number, z: number) {
    const mesh = new T.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    return mesh;
  }
  const cube = own(new T.BoxGeometry(1, 1, 1));
  function box(mat: T.Material, x: number, y: number, z: number, w: number, h: number, d: number) {
    add(cube, mat, x, y, z).scale.set(w, h, d);
  }
  // A stepped plinth, chessboard inlay and a curved colonnade behind the pieces.
  box(dark, 0, -0.52, 0, 6, 0.65, 4.5);
  box(brass, 0, -0.18, 0, 5.87, 0.055, 4.37);
  box(marble, 0, -0.075, 0, 5.8, 0.15, 4.3);
  for (let f = 0; f < 8; f++)
    for (let r = 0; r < 6; r++)
      box(
        (f + r) % 2 ? marble : tile,
        (f - 3.5) * 0.67,
        0.012,
        (r - 2.5) * 0.67,
        0.666,
        0.024,
        0.666,
      );
  const shaft = own(new T.CylinderGeometry(0.1, 0.15, 2.8, 12));
  const arch = own(new T.TorusGeometry(0.76, 0.085, 8, 36, Math.PI));
  for (let i = -2; i <= 2; i++) {
    const x = i * 1.52;
    add(shaft, dark, x, 0.94, -2.85);
    box(brass, x, 2.31, -2.85, 0.32, 0.09, 0.32);
    if (i < 2) add(arch, marble, x + 0.76, 2.34, -2.85);
  }
  const set = buildTemplates(source, model.nodes, ["wk", "wq", "bn", "br", "wp"]);
  const lineup = [
    ["wk", -0.6, -0.46, 1.95],
    ["wq", 0.87, -0.42, 1.65],
    ["bn", -1.62, 0.78, 1.62],
    ["br", 1.87, 0.61, 1.36],
    ["wp", 0.22, 1.23, 1.2],
  ] as const;
  for (const [code, x, z, scale] of lineup) {
    const piece = set.templates[code];
    if (!piece) continue;
    const stand = new T.Group();
    stand.add(piece);
    stand.scale.setScalar(scale);
    stand.position.set(x, 0.028, z);
    scene.add(stand);
  }
  scene.add(new T.HemisphereLight(0xfff2dc, 0x738b83, 2.4));
  const key = new T.DirectionalLight(0xffe0b1, 3.1);
  key.position.set(-4, 7, 4);
  scene.add(key);
  const rim = new T.DirectionalLight(0x94dccc, 2);
  rim.position.set(4, 4, -4);
  scene.add(rim);
  const camera = new T.PerspectiveCamera(33, 1, 0.1, 50);
  camera.position.set(4.5, 3.6, 8.2);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  host.appendChild(renderer.domElement);
  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.target.set(0, 0.85, 0);
  orbit.enableZoom = false;
  orbit.enablePan = false;
  orbit.minPolarAngle = 0.6;
  orbit.maxPolarAngle = 1.4;
  orbit.rotateSpeed = 0.55;
  orbit.touches.ONE = T.TOUCH.ROTATE;
  orbit.mouseButtons.RIGHT = T.MOUSE.ROTATE;
  function draw() {
    renderer.render(scene, camera);
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    camera.aspect = w / h;
    camera.fov = T.MathUtils.radToDeg(
      2 * Math.atan(Math.tan(T.MathUtils.degToRad(16.5)) / Math.min(1, camera.aspect / 1.5)),
    );
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    draw();
  }
  orbit.update();
  orbit.addEventListener("change", draw);
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  return () => {
    observer.disconnect();
    orbit.removeEventListener("change", draw);
    orbit.dispose();
    for (const resource of [
      ...owned,
      ...set.resources.materials,
      ...set.resources.geometries,
      ...set.resources.textures,
    ])
      resource.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  };
}
