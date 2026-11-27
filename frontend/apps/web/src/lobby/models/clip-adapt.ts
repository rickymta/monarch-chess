import { AnimationClip, Quaternion, Vector3, type KeyframeTrack, type Object3D } from "three";
import { ANIM_REST_PELVIS } from "./model-spec";

/** Bone name of a track name such as `pelvis.quaternion`. */
function trackBone(track: KeyframeTrack): { bone: string; prop: string } {
  const i = track.name.lastIndexOf(".");
  return { bone: track.name.slice(0, i), prop: track.name.slice(i + 1) };
}

/** Local rest rotations of every named node, plus the rest position of `pelvis`. */
export interface RestPose {
  quats: Map<string, Quaternion>;
  pelvis?: Vector3;
}

export function restPoseOf(scene: Object3D): RestPose {
  const quats = new Map<string, Quaternion>();
  let pelvis: Vector3 | undefined;
  scene.traverse((o) => {
    if (!o.name || quats.has(o.name)) return;
    quats.set(o.name, o.quaternion.clone());
    if (o.name === "pelvis") pelvis = o.position.clone();
  });
  return { quats, pelvis };
}

/** Rest poses of the rig the clips were authored on and of the rig they are played on. */
export interface Retarget {
  anim: RestPose;
  char: RestPose;
}

/**
 * Prepares a shared animation clip for one rig:
 * - drops `.scale` tracks and every `.position` track except `pelvis`;
 * - with `retarget`, converts every rotation to the target rig's rest pose,
 *   `q' = restChar · restAnim⁻¹ · q` (local space), so a bone at its authored rest pose lands
 *   exactly on the target's rest pose instead of inheriting the other rig's posture;
 * - scales the pelvis translation by `pelvisScale` (target / authored leg length). With
 *   `retarget` the translation is rest-relative, `restChar + (p - restAnim) · scale`, so the
 *   rest pose keeps the target's pelvis height (feet on the ground, as in the character file)
 *   and only the motion around it (bob, sway) is scaled. Without it, plain scaling is used.
 */
export function adaptClip(
  clip: AnimationClip,
  pelvisScale: number,
  retarget?: Retarget,
): AnimationClip {
  const tracks: KeyframeTrack[] = [];
  const q = new Quaternion();
  const delta = new Quaternion();
  for (const t of clip.tracks) {
    const { bone, prop } = trackBone(t);
    if (prop === "scale") continue;
    if (prop === "position") {
      if (bone !== "pelvis") continue;
      const c = t.clone();
      const v = c.values;
      const a = retarget?.anim.pelvis;
      const b = retarget?.char.pelvis;
      for (let i = 0; i + 2 < v.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          const p = v[i + k]!;
          v[i + k] =
            a && b ? b.getComponent(k) + (p - a.getComponent(k)) * pelvisScale : p * pelvisScale;
        }
      }
      tracks.push(c);
      continue;
    }
    const c = t.clone();
    const from = retarget?.anim.quats.get(bone);
    const to = retarget?.char.quats.get(bone);
    if (prop === "quaternion" && from && to) {
      delta.copy(from).invert().premultiply(to); // restChar · restAnim⁻¹
      const v = c.values;
      for (let i = 0; i + 3 < v.length; i += 4) {
        q.set(v[i]!, v[i + 1]!, v[i + 2]!, v[i + 3]!);
        q.premultiply(delta);
        v[i] = q.x;
        v[i + 1] = q.y;
        v[i + 2] = q.z;
        v[i + 3] = q.w;
      }
    }
    tracks.push(c);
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
