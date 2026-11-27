/**
 * Dev-only character viewer (`/model-viewer.html`, not part of the production build). Query:
 * - `body=nam|nu`, `outfit=<id>`, `top`, `bottom`, `hair`, `skin` (hex without #), `style=<hair>`;
 * - `grid=outfits` (4 outfits × 2 bodies) or `grid=npc` (the five staff NPCs side by side);
 * - `model=<id>` (e.g. `npc-le-tan`): an imported NPC model file, `clip=<name>` plays an embedded clip;
 * - `npc=<role>` (le-tan|trong-tai|binh-luan|ban-hang|tho-may): one staff NPC with its props;
 * - `tx`/`ty` aim the camera (metres) for close-ups;
 * - `axes=1` draws the rig part anchors' axes (NPC modes), `talk=1` makes NPCs talk;
 * - `clip=<name>` to play, `speed=<u/s>` for locomotion, `pose=wave|cheer|talk`;
 * - `view=front|back|side|34`, `zoom=<k>`, `lod=0|1`, `t=<seconds>` to freeze at a time.
 * Sets `window.__viewerReady = true` once every model has loaded (for screenshots).
 */
import {
  ACESFilmicToneMapping,
  AmbientLight,
  AxesHelper,
  CircleGeometry,
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PCFSoftShadowMap,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from "three";
import { DEFAULT_LOOK, OUTFITS, withOutfit, type AvatarLook, type OutfitId } from "../../avatar";
import { createNpc } from "../../hall/npc";
import type { NpcRole } from "../../zones";
import { createCharacter, type Character, type CharacterPose } from "../character-model";
import { NPC_ROLES } from "../npc-presets";
import type { ClipName, HairStyle, Lod } from "../model-spec";

const q = new URLSearchParams(location.search);
const hex = (k: string, d: string) => (q.get(k) ? `#${q.get(k)}` : d);

interface Slot {
  look?: AvatarLook;
  npc?: NpcRole;
  model?: string;
  label: string;
  hair?: HairStyle;
}

const base: AvatarLook = {
  ...DEFAULT_LOOK,
  body: (q.get("body") as AvatarLook["body"]) ?? "nam",
  outfit: (q.get("outfit") as OutfitId) ?? "thuong-phuc",
};
let slots: Slot[];
if (q.get("grid") === "npc") {
  slots = NPC_ROLES.map((npc) => ({ npc, label: npc }));
} else if (q.get("model")) {
  slots = [{ model: q.get("model")!, label: "" }];
} else if (q.get("npc")) {
  slots = [{ npc: q.get("npc") as NpcRole, label: "" }];
} else if (q.get("grid") === "outfits") {
  slots = [];
  for (const body of ["nam", "nu"] as const)
    for (const o of OUTFITS)
      slots.push({
        look: withOutfit(
          {
            ...DEFAULT_LOOK,
            body,
            colors: {
              ...DEFAULT_LOOK.colors,
              skin: body === "nu" ? "#f2d3b3" : "#e3b48d",
              hair: body === "nu" ? "#4a2f1d" : "#1c1714",
            },
          },
          o.id,
        ),
        label: `${body} · ${o.label}`,
      });
} else {
  const look = withOutfit(base, base.outfit);
  slots = [
    {
      look: {
        ...look,
        colors: {
          top: hex("top", look.colors.top),
          bottom: hex("bottom", look.colors.bottom),
          hair: hex("hair", look.colors.hair),
          skin: hex("skin", look.colors.skin),
        },
      },
      label: "",
      hair: (q.get("style") as HairStyle) ?? undefined,
    },
  ];
}

const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = SRGBColorSpace;
if (q.get("tone") !== "none") renderer.toneMapping = ACESFilmicToneMapping;
renderer.toneMappingExposure = Number(q.get("exposure") ?? 1.1);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFSoftShadowMap;
document.body.prepend(renderer.domElement);

const scene = new Scene();
scene.background = new Color(0x0f1a1b);
scene.add(new HemisphereLight(0xcfe8e4, 0x182321, 1.05));
scene.add(new AmbientLight(0x6f8f8c, 0.25));
const sun = new DirectionalLight(0xffefd2, 2.1);
sun.position.set(4, 8, 6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6 });
scene.add(sun);
const rim = new DirectionalLight(0x9fd8c8, 0.9);
rim.position.set(-5, 4, -6);
scene.add(rim);
const floor = new Mesh(
  new CircleGeometry(12, 48),
  new MeshStandardMaterial({ color: 0x1b2a2b, roughness: 0.8 }),
);
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const spacing = 1.15;
const cols = q.get("grid") === "npc" ? 5 : slots.length > 4 ? 4 : slots.length;
interface Actor {
  root: Character["root"];
  ready: Promise<void>;
  update(dt: number): void;
  character?: Character;
}
const lod = Number(q.get("lod") ?? 0) as Lod;
const speed = Number(q.get("speed") ?? 0);
const poseName = q.get("pose");
const pose: CharacterPose = poseName ? { [poseName]: 1 } : {};
const chars: Actor[] = slots.map((s, i) => {
  let a: Actor;
  if (s.npc) {
    const npc = createNpc(s.npc, "high", { lod });
    if (q.get("talk")) npc.talk(true);
    a = {
      root: npc.root,
      ready: npc.ready,
      // The player stays out of range: no head turn, no random wave.
      update: (dt) => npc.update(dt, { player: { x: 99, z: 99 }, inZone: false }),
      character: npc.character,
    };
  } else if (s.model) {
    const c = createCharacter(DEFAULT_LOOK, { quality: "high", lod, model: s.model });
    a = { root: c.root, ready: c.ready, update: (dt) => c.update(dt, speed, pose), character: c };
  } else {
    const c = createCharacter(s.look as AvatarLook, { quality: "high", lod, hair: s.hair });
    a = { root: c.root, ready: c.ready, update: (dt) => c.update(dt, speed, pose), character: c };
  }
  const col = i % cols;
  const row = Math.floor(i / cols);
  a.root.position.set((col - (cols - 1) / 2) * spacing, 0, -row * 1.6);
  scene.add(a.root);
  return a;
});
(window as unknown as { __actors: Actor[] }).__actors = chars;

const view = q.get("view") ?? "34";
const yaw = { front: 0, back: Math.PI, side: Math.PI / 2, "34": Math.PI / 5 }[view] ?? 0;
const rows = Math.ceil(slots.length / cols);
const zoom = Number(q.get("zoom") ?? 1);
const dist = (slots.length > 1 ? 2.2 + cols * 1.05 + rows * 0.8 : 3.1) / zoom;
const target = new Vector3(
  Number(q.get("tx") ?? 0),
  Number(q.get("ty") ?? (slots.length > 1 ? 0.95 : 1.0)),
  -(rows - 1) * 0.8,
);
const camera = new PerspectiveCamera(32, innerWidth / innerHeight, 0.05, 100);
camera.position.set(
  target.x + Math.sin(yaw) * dist,
  target.y + 0.35,
  target.z + Math.cos(yaw) * dist,
);
camera.lookAt(target);
addEventListener("resize", () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});

const clip = q.get("clip") as ClipName | null;
const freeze = q.get("t") ? Number(q.get("t")) : undefined;

Promise.all(chars.map((c) => c.ready)).then(() => {
  if (clip)
    chars.forEach((c) => {
      c.character?.play(clip);
    });
  if (q.get("axes"))
    for (const c of chars) {
      const parts = c.character?.parts();
      if (!parts) continue;
      for (const k of ["head", "upper", "handL", "handR", "armL", "armR"] as const)
        parts[k].add(new AxesHelper(0.15));
    }
  // Advance animation deterministically when frozen.
  if (freeze !== undefined)
    for (let t = 0; t < freeze; t += 1 / 60) chars.forEach((c) => c.update(1 / 60));
  camera.updateMatrixWorld();
  const labels = document.getElementById("labels")!;
  slots.forEach((s, i) => {
    if (!s.label) return;
    const p = chars[i]!.root.position.clone().setY(-0.12).project(camera);
    const el = document.createElement("span");
    el.textContent = s.label;
    el.style.left = `${((p.x + 1) / 2) * 100}%`;
    el.style.top = `${((1 - p.y) / 2) * 100}%`;
    labels.append(el);
  });
  requestAnimationFrame(() => {
    (window as unknown as { __viewerReady: boolean }).__viewerReady = true;
  });
});

let last = performance.now();
const stats = document.getElementById("stats")!;
function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (freeze === undefined) chars.forEach((c) => c.update(dt));
  renderer.render(scene, camera);
  const i = renderer.info;
  stats.textContent = `draw ${i.render.calls} · tris ${i.render.triangles} · tex ${i.memory.textures} · geo ${i.memory.geometries}`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
