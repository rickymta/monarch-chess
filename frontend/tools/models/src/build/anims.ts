import { resolve } from "node:path";
import type { Animation, Document, Node } from "@gltf-transform/core";
import {
  AnimationClip,
  AnimationMixer,
  Bone,
  Group,
  Quaternion,
  QuaternionKeyframeTrack,
  Vector3,
  VectorKeyframeTrack,
  type KeyframeTrack,
} from "three";
import { CLIP_NAMES, type ClipName } from "../../../../apps/web/src/lobby/models/model-spec.ts";
import { UAL_DIR } from "../paths.ts";
import { newIO } from "./character.ts";

/** UAL1 source clip for each game clip (wave and cheer are authored here). */
const SOURCE: Partial<Record<ClipName, string>> = {
  idle: "Idle_Loop",
  walk: "Walk_Loop",
  run: "Jog_Fwd_Loop",
  talk: "Idle_Talking_Loop",
  dance: "Dance_Loop",
  interact: "Interact",
  sit_talk: "Sitting_Talking_Loop",
};

const FPS = 30;

/** Loads UAL1 (no root motion), keeps and renames the game clips, adds `wave` and `cheer`. */
export async function buildAnims(): Promise<Document> {
  const doc = await newIO().read(resolve(UAL_DIR, "Unreal-Godot/UAL1_Standard.glb"));
  const root = doc.getRoot();
  const byName = new Map(root.listAnimations().map((a) => [a.getName(), a]));
  const keep = new Set<Animation>();
  for (const [game, src] of Object.entries(SOURCE)) {
    const a = byName.get(src);
    if (!a) throw new Error(`UAL1 clip ${src} missing`);
    a.setName(game);
    keep.add(a);
  }
  for (const a of root.listAnimations()) {
    if (keep.has(a)) continue;
    for (const ch of a.listChannels()) ch.dispose();
    for (const sm of a.listSamplers()) sm.dispose(); // accessors (shared inputs) go in prune()
    a.dispose();
  }
  // Bone rotations only, plus pelvis translation. Scales and other translations break retargeting.
  for (const a of keep) {
    for (const ch of a.listChannels()) {
      const path = ch.getTargetPath();
      const name = ch.getTargetNode()?.getName();
      if (path === "scale" || path === "weights" || (path === "translation" && name !== "pelvis")) {
        ch.getSampler()?.dispose();
        ch.dispose();
      }
    }
  }

  // Rebuild the skeleton in three.js to author poses in world space.
  const nodes = root.listNodes();
  const bones = new Map<string, Bone>();
  const toThree = (n: Node, parent: Group | Bone) => {
    const b = new Bone();
    b.name = n.getName();
    b.position.fromArray(n.getTranslation());
    b.quaternion.fromArray(n.getRotation());
    b.scale.fromArray(n.getScale());
    parent.add(b);
    bones.set(b.name, b);
    n.listChildren().forEach((c) => toThree(c, b));
  };
  const armature = nodes.find((n) => n.getName() === "Armature")!;
  const scene = new Group();
  const rootNode = armature.listChildren().find((n) => n.getName() === "root")!;
  toThree(rootNode, scene);
  scene.updateMatrixWorld(true);

  const idle = toThreeClip(keep, "idle");
  const mixer = new AnimationMixer(scene);
  const action = mixer.clipAction(idle);
  action.play();
  const sampleIdle = (t: number) => {
    mixer.setTime(t % idle.duration);
    scene.updateMatrixWorld(true);
  };

  const wp = (name: string) => bones.get(name)!.getWorldPosition(new Vector3());
  /** Rotates `bone` so the direction to `child` points along `dir` (world). */
  const aim = (bone: string, child: string, dir: Vector3) => {
    const b = bones.get(bone)!;
    const d0 = wp(child).sub(wp(bone)).normalize();
    const q = new Quaternion().setFromUnitVectors(d0, dir.clone().normalize());
    const world = b.getWorldQuaternion(new Quaternion());
    const parentWorld = b.parent!.getWorldQuaternion(new Quaternion());
    b.quaternion.copy(parentWorld.invert().multiply(q.multiply(world)));
    b.updateMatrixWorld(true);
  };

  const author = (
    name: ClipName,
    duration: number,
    pose: (t: number) => { weight: number; apply: () => void; pelvisLift?: number },
  ) => {
    const frames = Math.round(duration * FPS) + 1;
    const times = new Float32Array(frames);
    const rot = new Map<string, Float32Array>();
    const pelvisPos = new Float32Array(frames * 3);
    for (const n of bones.keys()) rot.set(n, new Float32Array(frames * 4));
    for (let f = 0; f < frames; f++) {
      const t = (f / (frames - 1)) * duration;
      times[f] = t;
      sampleIdle(t);
      const base = new Map([...bones].map(([n, b]) => [n, b.quaternion.clone()]));
      const p = pose(t);
      p.apply();
      for (const [n, b] of bones) {
        const q = base.get(n)!.slerp(b.quaternion, p.weight);
        rot.get(n)!.set([q.x, q.y, q.z, q.w], f * 4);
      }
      const pel = bones.get("pelvis")!;
      sampleIdle(t);
      // pelvis lives in root's Z-up frame: +Z is up.
      pelvisPos.set(
        [pel.position.x, pel.position.y, pel.position.z + (p.pelvisLift ?? 0) * p.weight],
        f * 3,
      );
    }
    const buffer = root.listBuffers()[0]!;
    const anim = doc.createAnimation(name);
    const input = doc.createAccessor().setArray(times).setType("SCALAR").setBuffer(buffer);
    for (const [n, arr] of rot) {
      const node = nodes.find((x) => x.getName() === n)!;
      const sampler = doc
        .createAnimationSampler()
        .setInput(input)
        .setOutput(
          doc
            .createAccessor()
            .setArray(arr as Float32Array<ArrayBuffer>)
            .setType("VEC4")
            .setBuffer(buffer),
        )
        .setInterpolation("LINEAR");
      anim
        .addSampler(sampler)
        .addChannel(
          doc
            .createAnimationChannel()
            .setTargetNode(node)
            .setTargetPath("rotation")
            .setSampler(sampler),
        );
    }
    const pelvisNode = nodes.find((x) => x.getName() === "pelvis")!;
    const ps = doc
      .createAnimationSampler()
      .setInput(input)
      .setOutput(doc.createAccessor().setArray(pelvisPos).setType("VEC3").setBuffer(buffer))
      .setInterpolation("LINEAR");
    anim
      .addSampler(ps)
      .addChannel(
        doc
          .createAnimationChannel()
          .setTargetNode(pelvisNode)
          .setTargetPath("translation")
          .setSampler(ps),
      );
  };

  // Character faces +Z; its right side is −X.
  const ramp = (t: number, d: number, a = 0.35, b = 0.35) => Math.min(1, t / a, (d - t) / b);
  const smooth = (x: number) => x * x * (3 - 2 * x);

  author("wave", 2.2, (t) => ({
    weight: smooth(Math.max(0, ramp(t, 2.2))),
    apply: () => {
      const sway = Math.sin(t * Math.PI * 2 * 3);
      aim("upperarm_r", "lowerarm_r", new Vector3(-0.55, 0.78, 0.22));
      aim("lowerarm_r", "hand_r", new Vector3(-0.12 + 0.32 * sway, 1, 0.2));
      aim("hand_r", "middle_01_r", new Vector3(-0.1 + 0.45 * sway, 1, 0.12));
      aim("Head", "neck_01", new Vector3(0.05, -1, 0.04));
    },
  }));

  author("cheer", 1.6, (t) => {
    const pump = Math.abs(Math.sin((t / 1.6) * Math.PI * 2));
    return {
      weight: 1,
      pelvisLift: 0.035 * pump,
      apply: () => {
        aim("upperarm_r", "lowerarm_r", new Vector3(-0.42, 0.9, 0.12));
        aim("upperarm_l", "lowerarm_l", new Vector3(0.42, 0.9, 0.12));
        aim("lowerarm_r", "hand_r", new Vector3(-0.2 - 0.15 * pump, 1, 0.1 + 0.25 * (1 - pump)));
        aim("lowerarm_l", "hand_l", new Vector3(0.2 + 0.15 * pump, 1, 0.1 + 0.25 * (1 - pump)));
        aim("spine_03", "neck_01", new Vector3(0, 1, -0.12 * pump));
        aim("Head", "neck_01", new Vector3(0, -1, 0.12));
      },
    };
  });

  // Left forearm forward, palm up: holding a tablet / mic / box in front (looped, masked to the
  // left arm by the runtime).
  author("hold", 2.5, (t) => ({
    weight: 1,
    apply: () => {
      const breathe = Math.sin((t / 2.5) * Math.PI * 2) * 0.03;
      aim("upperarm_l", "lowerarm_l", new Vector3(0.18, -1, 0.22 + breathe));
      aim("lowerarm_l", "hand_l", new Vector3(0.12, 0.08 + breathe, 1));
      aim("hand_l", "middle_01_l", new Vector3(0.05, 0.02, 1));
    },
  }));

  // UAL idles clench the fists; relax the fingers towards the open rest pose (wave: open palm
  // on the waving hand). `hold` and `cheer` keep their grip.
  const keepCurl: Partial<Record<string, number>> = { hold: 1, cheer: 1 };
  for (const a of root.listAnimations()) {
    const name = a.getName();
    for (const ch of a.listChannels()) {
      const node = ch.getTargetNode();
      if (ch.getTargetPath() !== "rotation" || !node) continue;
      const bone = node.getName();
      if (!/^(thumb|index|middle|ring|pinky)_/.test(bone)) continue;
      const k = name === "wave" && bone.endsWith("_r") ? 0.12 : (keepCurl[name] ?? 0.55);
      if (k >= 1) continue;
      const out = ch.getSampler()!.getOutput()!;
      const src = out.getArray()!;
      const rest = new Quaternion().fromArray(node.getRotation());
      const arr = new Float32Array(src.length);
      const q = new Quaternion();
      for (let i = 0; i < src.length; i += 4) {
        q.set(src[i]!, src[i + 1]!, src[i + 2]!, src[i + 3]!);
        const r = rest.clone().slerp(q, k);
        arr.set([r.x, r.y, r.z, r.w], i);
      }
      // Inputs/outputs may be shared between clips: give this channel its own output.
      ch.getSampler()!.setOutput(
        doc.createAccessor().setArray(arr).setType("VEC4").setBuffer(out.getBuffer()),
      );
    }
  }

  for (const c of CLIP_NAMES)
    if (!root.listAnimations().some((a) => a.getName() === c))
      throw new Error(`clip ${c} not built`);
  // The mannequin mesh is not needed.
  for (const n of nodes) if (n.getMesh()) n.dispose();
  for (const m of root.listMeshes()) m.dispose();
  for (const s of root.listSkins()) s.dispose();
  return doc;
}

function toThreeClip(anims: Set<Animation>, name: string): AnimationClip {
  const a = [...anims].find((x) => x.getName() === name)!;
  const tracks: KeyframeTrack[] = [];
  for (const ch of a.listChannels()) {
    const s = ch.getSampler()!;
    const times = Array.from(s.getInput()!.getArray()!);
    const values = Array.from(s.getOutput()!.getArray()!);
    const node = ch.getTargetNode()!.getName();
    if (ch.getTargetPath() === "rotation")
      tracks.push(new QuaternionKeyframeTrack(`${node}.quaternion`, times, values));
    if (ch.getTargetPath() === "translation")
      tracks.push(new VectorKeyframeTrack(`${node}.position`, times, values));
  }
  return new AnimationClip(name, -1, tracks);
}
