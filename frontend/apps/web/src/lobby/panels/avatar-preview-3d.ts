import {
  ACESFilmicToneMapping,
  DirectionalLight,
  HemisphereLight,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { AvatarLook } from "../avatar";
import { createCharacter } from "../models/character-model";

/** Small turntable renderer for the wardrobe panel. Loaded lazily with the rest of three.js. */

export interface PreviewHandle {
  setLook(look: AvatarLook): void;
  dispose(): void;
}

interface Callbacks {
  onReady(): void;
  onFail(): void;
}

const MAX_DPR = 1.5;
const IDLE_STEP = 1 / 30;
const SPIN = 0.5; // rad/s
const BASE_YAW = 0.45; // slight 3/4 view

export function mountAvatarPreview(
  canvas: HTMLCanvasElement,
  initial: AvatarLook,
  cb: Callbacks,
): PreviewHandle {
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch {
    cb.onFail();
    return { setLook() {}, dispose() {} };
  }
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const envRt = pmrem.fromScene(room, 0.04);
  scene.environment = envRt.texture;
  scene.environmentIntensity = 0.5;
  room.dispose();
  scene.add(new HemisphereLight(0xffffff, 0x8a8478, 0.7));
  const key = new DirectionalLight(0xfff1dd, 2.2);
  key.position.set(2, 3.5, 3);
  const rim = new DirectionalLight(0xbcd2ff, 1.3);
  rim.position.set(-3, 2.5, -2.5);
  const fill = new DirectionalLight(0xffffff, 0.6);
  fill.position.set(-2.5, 1.2, 2.5);
  scene.add(key, rim, fill);

  const camera = new PerspectiveCamera(28, 1, 0.1, 30);
  // Frame feet (y 0) to head (~1.8 m) with some margin.
  camera.position.set(0, 1.0, 4.6);
  camera.lookAt(0, 0.9, 0);

  let look = initial;
  const character = createCharacter(look, {
    quality: "high",
    role: "player",
    lod: 0,
    onReady: () => {
      if (disposed) return;
      character.play("idle");
      cb.onReady();
    },
  });
  character.root.rotation.y = BASE_YAW;
  scene.add(character.root);

  let disposed = false;
  let visible = true;
  let raf = 0;
  let last = performance.now();
  let acc = 0;
  let yaw = BASE_YAW;
  let dragging = false;
  let dragX = 0;
  let lastInteract = -Infinity;
  let w = 0;
  let h = 0;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)");

  const resize = () => {
    const nw = canvas.clientWidth;
    const nh = canvas.clientHeight;
    if (!nw || !nh || (nw === w && nh === h)) return;
    w = nw;
    h = nh;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_DPR));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Keep the full body in view on narrow boxes.
    camera.fov = camera.aspect < 0.6 ? 28 / Math.max(camera.aspect / 0.6, 0.55) : 28;
    camera.updateProjectionMatrix();
  };

  const idle = () => !dragging && !(reduce?.matches ?? false);
  const running = () => visible && document.visibilityState !== "hidden" && !disposed;

  const frame = (now: number) => {
    raf = 0;
    if (!running()) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    acc += dt;
    // Idle spin is slow, so ~30 fps is plenty; dragging renders every frame.
    if (!dragging && acc < IDLE_STEP) return;
    const step = acc;
    acc = 0;
    resize();
    if (idle() && now - lastInteract > 1500) yaw += SPIN * step;
    character.root.rotation.y = yaw;
    character.update(step, 0);
    renderer.render(scene, camera);
  };
  const kick = () => {
    if (!raf && running()) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  };

  const io =
    typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver((es) => {
          visible = es[es.length - 1]?.isIntersecting ?? true;
          kick();
        })
      : undefined;
  io?.observe(canvas);
  const onVis = () => kick();
  document.addEventListener("visibilitychange", onVis);

  const down = (e: PointerEvent) => {
    dragging = true;
    dragX = e.clientX;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointers cannot be captured; dragging still works while over the canvas.
    }
  };
  const move = (e: PointerEvent) => {
    if (!dragging) return;
    yaw += (e.clientX - dragX) * 0.01;
    dragX = e.clientX;
    lastInteract = performance.now();
  };
  const up = () => {
    dragging = false;
    lastInteract = performance.now();
  };
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);

  const lost = (e: Event) => {
    e.preventDefault();
    cb.onFail();
  };
  canvas.addEventListener("webglcontextlost", lost);

  kick();

  return {
    setLook(next) {
      if (disposed) return;
      const outfitChanged = next.outfit !== look.outfit;
      look = next;
      character.setLook(next);
      if (outfitChanged) character.play("wave", { once: true });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      io?.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("webglcontextlost", lost);
      scene.remove(character.root);
      character.dispose();
      envRt.dispose();
      pmrem.dispose();
      renderer.dispose();
      // Free the GL context now; browsers cap live contexts and would drop the hall's.
      renderer.forceContextLoss();
    },
  };
}
