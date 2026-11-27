import { Quaternion, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import {
  poseWorldPositions,
  retargetClip,
  sampleQuat,
  worldRest,
  type ClipSource,
  type Rig,
} from "./retarget.ts";

const quat = (x: number, y: number, z: number, deg: number) =>
  new Quaternion().setFromAxisAngle(new Vector3(x, y, z).normalize(), (deg * Math.PI) / 180);

/** Chain pelvis → spine_01 → spine_02, bones pointing up in the world at rest. */
function chain(world: Quaternion[], lengths: number[], pelvisY: number): Rig {
  const dir = new Vector3(0, 1, 0);
  const bones: Rig["bones"] = [];
  world.forEach((w, i) => {
    const parent = i - 1;
    const pw = parent >= 0 ? world[parent]! : new Quaternion();
    bones.push({
      name: ["pelvis", "spine_01", "spine_02"][i]!,
      parent,
      q: pw.clone().invert().multiply(w),
      // The offset to this bone is the parent's length along the world direction, in the parent's frame.
      p:
        parent < 0
          ? new Vector3(0, pelvisY, 0)
          : dir.clone().multiplyScalar(lengths[parent]!).applyQuaternion(pw.clone().invert()),
    });
  });
  return { bones };
}

function clipFor(rotations: Record<string, number[]>): ClipSource {
  const rotation = new Map();
  for (const [bone, keys] of Object.entries(rotations)) {
    rotation.set(bone, { times: [0, 1], values: keys });
  }
  const translation = new Map([["pelvis", { times: [0, 1], values: [0, 1, 0, 0.2, 1.1, -0.1] }]]);
  return { name: "test", duration: 1, rotation, translation };
}

describe("retargetClip", () => {
  // Same world rest pose, different local frames and bone lengths.
  const source = chain([new Quaternion(), new Quaternion(), new Quaternion()], [0.5, 0.5], 1);
  const target = chain(
    [
      quat(1, 0, 0, 90).multiply(quat(0, 1, 0, 40)),
      quat(0, 0, 1, 35).multiply(quat(1, 1, 0, 70)),
      quat(0, 1, 1, -60),
    ],
    [0.4, 0.3],
    0.9,
  );

  const rotations = {
    pelvis: [0, 0, 0, 1, ...quat(0, 1, 0, 25).toArray()],
    spine_01: [0, 0, 0, 1, ...quat(1, 0, 0, -40).toArray()],
    spine_02: [0, 0, 0, 1, ...quat(0, 0, 1, 55).toArray()],
  };
  const clip = clipFor(rotations);
  const baked = retargetClip(source, target, clip, { hipScale: 0.9, fps: 30 });

  const poseAt = (frame: number) => {
    const t = baked.times[frame]!;
    const src = new Map<string, Quaternion>();
    for (const [name, track] of Object.entries(clip.rotation)) void [name, track];
    for (const [name, track] of clip.rotation)
      src.set(name, sampleQuat(track, t, new Quaternion()));
    const tgt = new Map<string, Quaternion>();
    for (const [name, arr] of baked.rotation) {
      tgt.set(
        name,
        new Quaternion(arr[frame * 4], arr[frame * 4 + 1], arr[frame * 4 + 2], arr[frame * 4 + 3]),
      );
    }
    const p = baked.translation.get("pelvis")!;
    const sp = new Vector3(0, 1, 0).lerp(new Vector3(0.2, 1.1, -0.1), t);
    return {
      s: poseWorldPositions(source, src, new Map([["pelvis", sp]])),
      t: poseWorldPositions(
        target,
        tgt,
        new Map([["pelvis", new Vector3(p[frame * 3], p[frame * 3 + 1], p[frame * 3 + 2])]]),
      ),
    };
  };

  it("keeps a 30 fps grid over the clip duration", () => {
    expect(baked.times.length).toBe(31);
    expect(baked.times[30]).toBeCloseTo(1);
  });

  it("reproduces the source bone directions in the world at every frame", () => {
    for (const frame of [0, 7, 15, 22, 30]) {
      const { s, t } = poseAt(frame);
      for (const [a, b] of [
        ["pelvis", "spine_01"],
        ["spine_01", "spine_02"],
      ] as const) {
        const ds = s.get(b)!.clone().sub(s.get(a)!);
        const dt = t.get(b)!.clone().sub(t.get(a)!);
        // Same direction; lengths differ (0.5/0.5 vs 0.4/0.3).
        expect(dt.clone().normalize().distanceTo(ds.clone().normalize())).toBeLessThan(1e-5);
        expect(dt.length() / ds.length()).toBeCloseTo(a === "pelvis" ? 0.8 : 0.6, 5);
      }
    }
  });

  it("scales the pelvis displacement by the hip ratio", () => {
    const end = poseAt(30);
    const start = poseAt(0);
    const ds = end.s.get("pelvis")!.clone().sub(start.s.get("pelvis")!);
    const dt = end.t.get("pelvis")!.clone().sub(start.t.get("pelvis")!);
    expect(dt.distanceTo(ds.multiplyScalar(0.9))).toBeLessThan(1e-5);
    // The first frame sits at the target's own rest position.
    expect(start.t.get("pelvis")!.distanceTo(new Vector3(0, 0.9, 0))).toBeLessThan(1e-5);
  });

  it("leaves the target at its rest rotations when the source is at rest", () => {
    const still = retargetClip(
      source,
      target,
      { name: "still", duration: 1, rotation: new Map(), translation: new Map() },
      { hipScale: 0.9 },
    );
    const rest = worldRest(target);
    expect(rest.q.length).toBe(3);
    for (const [name, arr] of still.rotation) {
      const bone = target.bones.find((b) => b.name === name)!;
      const q = new Quaternion(arr[0], arr[1], arr[2], arr[3]);
      expect(Math.abs(q.dot(bone.q))).toBeGreaterThan(1 - 1e-6);
    }
  });

  it("does not drive bones the source does not have", () => {
    const extra: Rig = {
      bones: [
        ...target.bones,
        { name: "tail", parent: 2, q: new Quaternion(), p: new Vector3(0, 1, 0) },
      ],
    };
    const out = retargetClip(source, extra, clip, { hipScale: 1 });
    expect(out.rotation.has("tail")).toBe(false);
    expect(out.rotation.has("spine_02")).toBe(true);
  });
});
