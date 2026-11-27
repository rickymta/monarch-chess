import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PlaneGeometry } from "three";
import type { AvatarLook } from "../avatar";
import type { Character, CharacterOptions, CharacterParts, CharacterPose } from "./character-model";
import type { ClipName } from "./model-spec";

/**
 * Test double for `createCharacter` (jsdom has no WebGL and no model files): a box for a body, a
 * shadow blob marked `noPick`, real rig-part groups and a log of what the code under test did.
 * Use it with `vi.mock("../models/character-model", () => import("../models/fake-character"))`
 * (the module exports `createCharacter` like the real one).
 */

export interface FakeCharacter extends Character {
  look: AvatarLook;
  opts: CharacterOptions;
  updates: Array<{ dt: number; speed: number; pose?: CharacterPose }>;
  plays: Array<{ name: ClipName; once?: boolean }>;
  disposed: boolean;
}

/** Every character created since the last `resetFakes()`. */
export const fakes: FakeCharacter[] = [];

export function resetFakes(): void {
  fakes.length = 0;
}

export function createCharacter(look: AvatarLook, opts: CharacterOptions = {}): FakeCharacter {
  const root = new Group();
  const shadow = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial());
  shadow.userData.noPick = true;
  root.add(shadow);
  const body = new Mesh(new BoxGeometry(0.6, 1.7, 0.4), new MeshBasicMaterial());
  body.position.y = 0.85;
  body.userData.pickProxy = true;
  root.add(body);

  const mk = (name: string) => {
    const g = new Group();
    g.name = name;
    body.add(g);
    return g;
  };
  const parts: CharacterParts = {
    rig: mk("rig"),
    upper: mk("upper"),
    head: mk("head"),
    armL: mk("armL"),
    armR: mk("armR"),
    handL: mk("handL"),
    handR: mk("handR"),
  };

  let loaded: () => void = () => undefined;
  const ready = new Promise<void>((r) => (loaded = r));
  queueMicrotask(loaded);
  let isReady = false;
  void ready.then(() => (isReady = true));

  const fake: FakeCharacter = {
    root,
    ready,
    pickProxy: body,
    look,
    opts,
    updates: [],
    plays: [],
    disposed: false,
    setLook(next) {
      fake.look = next;
    },
    setHair() {},
    update(dt, speed, pose) {
      // Like the real character, nothing happens before the model is ready.
      if (isReady) fake.updates.push({ dt, speed, pose });
    },
    play(name, o) {
      fake.plays.push({ name, once: o?.once });
    },
    parts: () => (isReady ? parts : undefined),
    faceToward() {},
    debugWeights: () => ({}),
    debugStats: () => ({ meshes: 1, visibleMeshes: 1, triangles: 12 }),
    dispose() {
      fake.disposed = true;
      root.removeFromParent();
    },
  };
  fakes.push(fake);
  return fake;
}
