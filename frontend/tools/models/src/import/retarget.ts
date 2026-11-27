/**
 * Rest-pose retargeting in WORLD space (spec §5/§10), used to bake the standard clips onto an
 * imported skeleton. Both rigs must be in the same rest pose (T-pose) and face the same way.
 *
 * Per frame and per bone present in both rigs:
 *   delta   = sourceWorld(t) · sourceWorldRest⁻¹        (how far the source bone turned in the world)
 *   world'  = delta · targetWorldRest
 *   local'  = targetParentWorld(t)⁻¹ · world'
 * Bones of the target that the source does not drive keep their rest rotation. The pelvis
 * translation is the source's world displacement from rest times `hipScale` (hip-height ratio),
 * added to the target's rest position and expressed in the target parent's current frame.
 * Bone local axes may differ arbitrarily between the rigs; only the world-space rest pose must
 * agree.
 */
import { Quaternion, Vector3 } from "three";

export interface RigBone {
  name: string;
  /** Index of the parent in `Rig.bones` (always lower than this bone's index), -1 for a root. */
  parent: number;
  /** Local rest rotation. */
  q: Quaternion;
  /** Local rest translation. */
  p: Vector3;
}

export interface Rig {
  bones: RigBone[];
}

export interface Track {
  times: ArrayLike<number>;
  /** Flattened keys: 4 per key for rotations (x, y, z, w), 3 for translations. */
  values: ArrayLike<number>;
}

export interface ClipSource {
  name: string;
  duration: number;
  rotation: ReadonlyMap<string, Track>;
  translation: ReadonlyMap<string, Track>;
}

export interface BakedClip {
  name: string;
  times: Float32Array;
  /** Per bone: 4 floats per frame. */
  rotation: Map<string, Float32Array>;
  /** Per bone (only the pelvis): 3 floats per frame, local to the bone's parent. */
  translation: Map<string, Float32Array>;
}

export interface RetargetOptions {
  /** Frames per second of the baked clip (default 30). */
  fps?: number;
  /** Bone whose translation is transferred (default `pelvis`). */
  pelvis?: string;
  /** Target hip height / source hip height. */
  hipScale: number;
  /** Bones that get no output track (their pose still feeds the FK chain). */
  skip?: ReadonlySet<string>;
}

export interface WorldRest {
  q: Quaternion[];
  p: Vector3[];
}

export function worldRest(rig: Rig): WorldRest {
  const q: Quaternion[] = [];
  const p: Vector3[] = [];
  rig.bones.forEach((b, i) => {
    if (b.parent < 0) {
      q.push(b.q.clone());
      p.push(b.p.clone());
    } else {
      q.push(q[b.parent]!.clone().multiply(b.q));
      p.push(p[b.parent]!.clone().add(b.p.clone().applyQuaternion(q[b.parent]!)));
    }
    void i;
  });
  return { q, p };
}

function lowerBound(times: ArrayLike<number>, t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid]! <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** LINEAR-interpolated rotation (slerp) of a track at time `t`. */
export function sampleQuat(track: Track, t: number, out: Quaternion): Quaternion {
  const { times, values: v } = track;
  const n = times.length;
  const i = lowerBound(times, t);
  const set = (k: number) => out.set(v[k * 4]!, v[k * 4 + 1]!, v[k * 4 + 2]!, v[k * 4 + 3]!);
  if (n === 1 || i >= n - 1 || t <= times[0]!) return set(Math.min(i, n - 1)).normalize();
  const t0 = times[i]!;
  const k = (t - t0) / (times[i + 1]! - t0);
  set(i);
  const b = new Quaternion(
    v[(i + 1) * 4]!,
    v[(i + 1) * 4 + 1]!,
    v[(i + 1) * 4 + 2]!,
    v[(i + 1) * 4 + 3]!,
  );
  return out.slerp(b, k).normalize();
}

/** LINEAR-interpolated translation of a track at time `t`. */
export function sampleVec3(track: Track, t: number, out: Vector3): Vector3 {
  const { times, values: v } = track;
  const n = times.length;
  const i = lowerBound(times, t);
  const at = (k: number) => new Vector3(v[k * 3]!, v[k * 3 + 1]!, v[k * 3 + 2]!);
  if (n === 1 || i >= n - 1 || t <= times[0]!) return out.copy(at(Math.min(i, n - 1)));
  const t0 = times[i]!;
  const k = (t - t0) / (times[i + 1]! - t0);
  return out.copy(at(i)).lerp(at(i + 1), k);
}

export function frameCount(duration: number, fps: number): number {
  return Math.max(2, Math.round(duration * fps) + 1);
}

export function retargetClip(
  source: Rig,
  target: Rig,
  clip: ClipSource,
  opts: RetargetOptions,
): BakedClip {
  const fps = opts.fps ?? 30;
  const pelvisName = opts.pelvis ?? "pelvis";
  const sRest = worldRest(source);
  const tRest = worldRest(target);
  const sIndex = new Map(source.bones.map((b, i) => [b.name, i]));
  // Target bone → source bone driving it.
  const driver = target.bones.map((b) => sIndex.get(b.name) ?? -1);
  const sPelvis = sIndex.get(pelvisName);
  const tPelvis = target.bones.findIndex((b) => b.name === pelvisName);
  if (sPelvis === undefined || tPelvis < 0) throw new Error(`rigs need a "${pelvisName}" bone`);
  const skip = opts.skip ?? new Set<string>();

  const frames = frameCount(clip.duration, fps);
  const times = new Float32Array(frames);
  const rotation = new Map<string, Float32Array>();
  for (let i = 0; i < target.bones.length; i++) {
    const b = target.bones[i]!;
    if (driver[i]! >= 0 && !skip.has(b.name)) rotation.set(b.name, new Float32Array(frames * 4));
  }
  const translation = new Map([[pelvisName, new Float32Array(frames * 3)]]);

  const sq = source.bones.map(() => new Quaternion());
  const sp = source.bones.map(() => new Vector3());
  const tq = target.bones.map(() => new Quaternion());
  const tp = target.bones.map(() => new Vector3());
  const tmpQ = new Quaternion();
  const delta = new Quaternion();
  const local = new Quaternion();
  const tmpV = new Vector3();

  for (let f = 0; f < frames; f++) {
    const t = (clip.duration * f) / (frames - 1);
    times[f] = t;

    // Source forward kinematics.
    source.bones.forEach((b, i) => {
      const rt = clip.rotation.get(b.name);
      const ql = rt ? sampleQuat(rt, t, tmpQ) : b.q;
      const tr = clip.translation.get(b.name);
      const pl = tr ? sampleVec3(tr, t, tmpV) : b.p;
      if (b.parent < 0) {
        sq[i]!.copy(ql);
        sp[i]!.copy(pl);
      } else {
        sq[i]!.copy(sq[b.parent]!).multiply(ql);
        sp[i]!.copy(pl).applyQuaternion(sq[b.parent]!).add(sp[b.parent]!);
      }
    });

    // Target forward kinematics driven by the world-space deltas.
    target.bones.forEach((b, i) => {
      const parentQ = b.parent < 0 ? undefined : tq[b.parent]!;
      const d = driver[i]!;
      if (d >= 0) {
        delta.copy(sq[d]!).multiply(sRest.q[d]!.clone().invert());
        tq[i]!.copy(delta).multiply(tRest.q[i]!);
        local.copy(tq[i]!);
        if (parentQ) local.premultiply(tmpQ.copy(parentQ).invert());
      } else {
        local.copy(b.q);
        tq[i]!.copy(parentQ ?? local);
        if (parentQ) tq[i]!.multiply(local);
      }
      const out = rotation.get(b.name);
      if (out) out.set([local.x, local.y, local.z, local.w], f * 4);

      let localP = b.p;
      if (i === tPelvis) {
        const want = tmpV
          .copy(sp[sPelvis]!)
          .sub(sRest.p[sPelvis]!)
          .multiplyScalar(opts.hipScale)
          .add(tRest.p[i]!);
        if (b.parent >= 0) {
          want.sub(tp[b.parent]!).applyQuaternion(tmpQ.copy(tq[b.parent]!).invert());
        }
        localP = want;
        translation.get(pelvisName)!.set([want.x, want.y, want.z], f * 3);
      }
      if (b.parent < 0) tp[i]!.copy(localP);
      else tp[i]!.copy(localP).applyQuaternion(tq[b.parent]!).add(tp[b.parent]!);
    });
  }
  return { name: clip.name, times, rotation, translation };
}

/** World joint positions of `rig` posed with the given local rotations (and optional pelvis p). */
export function poseWorldPositions(
  rig: Rig,
  rotations: ReadonlyMap<string, Quaternion>,
  translations: ReadonlyMap<string, Vector3> = new Map(),
): Map<string, Vector3> {
  const q: Quaternion[] = [];
  const p: Vector3[] = [];
  const out = new Map<string, Vector3>();
  rig.bones.forEach((b, i) => {
    const ql = rotations.get(b.name) ?? b.q;
    const pl = translations.get(b.name) ?? b.p;
    if (b.parent < 0) {
      q[i] = ql.clone();
      p[i] = pl.clone();
    } else {
      q[i] = q[b.parent]!.clone().multiply(ql);
      p[i] = pl.clone().applyQuaternion(q[b.parent]!).add(p[b.parent]!);
    }
    out.set(b.name, p[i]!);
  });
  return out;
}
