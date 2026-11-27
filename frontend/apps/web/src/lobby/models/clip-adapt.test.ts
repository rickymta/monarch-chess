import { AnimationClip, Bone, Group, QuaternionKeyframeTrack, VectorKeyframeTrack } from "three";
import { expect, it } from "vitest";
import { adaptClip, isRightArmBone, pelvisScaleFor, splitRightArm } from "./clip-adapt";
import { ANIM_REST_PELVIS } from "./model-spec";

const quat = (bone: string) =>
  new QuaternionKeyframeTrack(`${bone}.quaternion`, [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]);

it("adaptClip scales the pelvis translation and drops other position and scale tracks", () => {
  const clip = new AnimationClip("walk", 1, [
    quat("pelvis"),
    new VectorKeyframeTrack("pelvis.position", [0, 1], [0, 0, 1, 0, 0, 2]),
    new VectorKeyframeTrack("hand_l.position", [0, 1], [0, 0, 0, 1, 1, 1]),
    new VectorKeyframeTrack("hand_l.scale", [0, 1], [1, 1, 1, 1, 1, 1]),
  ]);
  const out = adaptClip(clip, 2);
  expect(out.tracks.map((t) => t.name)).toEqual(["pelvis.quaternion", "pelvis.position"]);
  expect(Array.from(out.tracks[1]!.values)).toEqual([0, 0, 2, 0, 0, 4]);
  // The source clip is untouched.
  expect(Array.from(clip.tracks[1]!.values)).toEqual([0, 0, 1, 0, 0, 2]);
  expect(out.name).toBe("walk");
});

it("pelvisScaleFor compares the rest pelvis height to the authoring rig", () => {
  const scene = new Group();
  const pelvis = new Bone();
  pelvis.name = "pelvis";
  pelvis.position.set(0, 0, ANIM_REST_PELVIS[2] * 1.5);
  scene.add(pelvis);
  expect(pelvisScaleFor(scene)).toBeCloseTo(1.5);
  expect(pelvisScaleFor(new Group())).toBe(1);
});

it("splitRightArm separates the right arm chain and fingers", () => {
  expect(isRightArmBone("hand_r")).toBe(true);
  expect(isRightArmBone("index_02_r")).toBe(true);
  expect(isRightArmBone("hand_l")).toBe(false);
  expect(isRightArmBone("thigh_r")).toBe(false);
  const clip = new AnimationClip("wave", 1, [
    quat("upperarm_r"),
    quat("thumb_01_r"),
    quat("thigh_l"),
    quat("spine_01"),
  ]);
  const { armR, rest } = splitRightArm(clip);
  expect(armR.tracks.map((t) => t.name)).toEqual([
    "upperarm_r.quaternion",
    "thumb_01_r.quaternion",
  ]);
  expect(rest.tracks.map((t) => t.name)).toEqual(["thigh_l.quaternion", "spine_01.quaternion"]);
});
