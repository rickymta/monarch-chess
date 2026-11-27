import { AnimationClip, type KeyframeTrack, type Object3D } from "three";
import { ANIM_REST_PELVIS } from "./model-spec";

/** Bone name of a track name such as `pelvis.quaternion`. */
function trackBone(track: KeyframeTrack): { bone: string; prop: string } {
  const i = track.name.lastIndexOf(".");
  return { bone: track.name.slice(0, i), prop: track.name.slice(i + 1) };
}

/**
 * Prepares a shared animation clip for one rig: drops `.scale` tracks and every `.position`
 * track except `pelvis`, and scales the pelvis translation to the rig's leg length.
 */
export function adaptClip(clip: AnimationClip, pelvisScale: number): AnimationClip {
  const tracks: KeyframeTrack[] = [];
  for (const t of clip.tracks) {
    const { bone, prop } = trackBone(t);
    if (prop === "scale") continue;
    if (prop === "position") {
      if (bone !== "pelvis") continue;
      const c = t.clone();
      const v = c.values;
      for (let i = 0; i < v.length; i++) v[i] = v[i]! * pelvisScale;
      tracks.push(c);
      continue;
    }
    tracks.push(t.clone());
  }
  return new AnimationClip(clip.name, clip.duration, tracks);
}

/** Ratio of this rig's rest pelvis height to the one the clips were authored on. */
export function pelvisScaleFor(scene: Object3D): number {
  const pelvis = scene.getObjectByName("pelvis");
  if (!pelvis) return 1;
  return pelvis.position.z / ANIM_REST_PELVIS[2];
}

export type ArmSide = "l" | "r";

const armRe = (side: ArmSide) =>
  new RegExp(
    `^(clavicle|upperarm|lowerarm|hand)_${side}$|^(thumb|index|middle|ring|pinky)_\\d+_${side}$`,
  );
const ARM_RE = { l: armRe("l"), r: armRe("r") };

export function isArmBone(name: string, side: ArmSide): boolean {
  return ARM_RE[side].test(name);
}

export function isRightArmBone(name: string): boolean {
  return isArmBone(name, "r");
}

/** Splits a clip into one arm's tracks (clip named `<name>.arm<L|R>`) and the rest. */
export function splitArm(
  clip: AnimationClip,
  side: ArmSide,
): { arm: AnimationClip; rest: AnimationClip } {
  const arm: KeyframeTrack[] = [];
  const rest: KeyframeTrack[] = [];
  for (const t of clip.tracks) (isArmBone(trackBone(t).bone, side) ? arm : rest).push(t);
  return {
    arm: new AnimationClip(`${clip.name}.arm${side.toUpperCase()}`, clip.duration, arm),
    rest: new AnimationClip(clip.name, clip.duration, rest),
  };
}

/** Splits a clip into the right-arm tracks and the rest. */
export function splitRightArm(clip: AnimationClip): { armR: AnimationClip; rest: AnimationClip } {
  const { arm, rest } = splitArm(clip, "r");
  return { armR: arm, rest };
}

/** Splits a clip into body (no arms), right arm and left arm. */
export function splitArms(clip: AnimationClip): {
  rest: AnimationClip;
  armR: AnimationClip;
  armL: AnimationClip;
} {
  const r = splitArm(clip, "r");
  const l = splitArm(r.rest, "l");
  return { rest: l.rest, armR: r.arm, armL: l.arm };
}
