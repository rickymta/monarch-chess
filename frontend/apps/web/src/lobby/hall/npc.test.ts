import { afterEach, describe, expect, it, vi } from "vitest";
import type { Mesh } from "three";
import { LOBBY_ZONES as ZONES, type LobbyZone } from "../zones";
import { fakes, resetFakes } from "../models/fake-character";
import { NPC_PRESETS, NPC_ROLES } from "../models/npc-presets";
import {
  HEAD_LIMIT,
  WAVE_SECONDS,
  createHallNpc,
  createNpc,
  envelope,
  lookAtYaw,
  waveEnvelope,
} from "./npc";

vi.mock("../models/character-model", () => import("../models/fake-character"));

const LOBBY_ZONES: readonly LobbyZone[] = ZONES;

afterEach(resetFakes);

describe("lookAtYaw", () => {
  const npc = { x: 0, z: 0 };
  it("looks straight ahead at a player in front", () => {
    expect(lookAtYaw(npc, 0, { x: 0, z: 3 })).toBeCloseTo(0);
  });
  it("turns towards a player on the side, relative to the body", () => {
    expect(lookAtYaw(npc, 0, { x: 2, z: 2 })).toBeCloseTo(Math.PI / 4);
    // Body turned half a circle: the same player is now behind-left of it.
    expect(lookAtYaw(npc, Math.PI, { x: 2, z: 2 })).toBeCloseTo(-HEAD_LIMIT);
  });
  it("clamps to the limit", () => {
    expect(lookAtYaw(npc, 0, { x: 3, z: -1 })).toBeCloseTo(HEAD_LIMIT);
    expect(lookAtYaw(npc, 0, { x: -3, z: -1 })).toBeCloseTo(-HEAD_LIMIT);
  });
  it("ignores a player out of range", () => {
    expect(lookAtYaw(npc, 0, { x: 4, z: 4 })).toBe(0);
  });
});

describe("envelope", () => {
  it("ramps up, holds and ramps down", () => {
    expect(waveEnvelope(-1)).toBe(0);
    expect(waveEnvelope(0)).toBe(0);
    expect(waveEnvelope(0.15)).toBeCloseTo(0.5);
    expect(waveEnvelope(WAVE_SECONDS / 2)).toBe(1);
    expect(waveEnvelope(WAVE_SECONDS - 0.15)).toBeCloseTo(0.5);
    expect(waveEnvelope(WAVE_SECONDS)).toBe(0);
    expect(envelope(1, 1.6)).toBe(1);
  });
});

function propMeshes(root: { traverse(f: (o: unknown) => void): void }) {
  const out: Mesh[] = [];
  root.traverse((o) => {
    if ((o as Mesh).isMesh && String((o as Mesh).name).startsWith("prop-")) out.push(o as Mesh);
  });
  return out;
}

describe("createNpc", () => {
  it("builds every role from its preset and attaches at most four prop meshes", async () => {
    for (const role of NPC_ROLES) {
      const npc = createNpc(role, "high");
      const fake = fakes[fakes.length - 1];
      expect(fake?.look).toEqual(NPC_PRESETS[role].look);
      expect(fake?.opts).toMatchObject({ role: "npc", hair: NPC_PRESETS[role].hair });
      // Props wait for the model: nothing before `ready`.
      expect(propMeshes(npc.root)).toHaveLength(0);
      await npc.ready;
      const n = propMeshes(npc.root).length;
      expect(n, role).toBeGreaterThan(0);
      expect(n, role).toBeLessThanOrEqual(4);
      npc.dispose();
      expect(fake?.disposed).toBe(true);
      expect(propMeshes(npc.root)).toHaveLength(0);
    }
  });

  it("every zone's NPC role has a preset", () => {
    for (const zone of LOBBY_ZONES) if (zone.npc) expect(NPC_PRESETS[zone.npc.role]).toBeDefined();
  });

  it("passes a random phase so staff do not animate in lockstep", () => {
    createNpc("le-tan");
    expect(fakes[0]?.opts.phase).toBeGreaterThanOrEqual(0);
    expect(fakes[0]?.updates).toHaveLength(0);
  });

  it("passes the lod through for close-ups", () => {
    createNpc("le-tan", "high", { lod: 0 });
    expect(fakes[0]?.opts.lod).toBe(0);
    createNpc("le-tan", "low");
    expect(fakes[1]?.opts.lod).toBeUndefined();
  });

  it("holds with the left hand only for roles that hold something", async () => {
    for (const role of NPC_ROLES) {
      const npc = createNpc(role);
      await npc.ready;
      npc.update(0.05, { player: { x: 50, z: 50 }, inZone: false });
      const pose = fakes[fakes.length - 1]?.updates.at(-1)?.pose;
      expect(pose?.hold, role).toBe(NPC_PRESETS[role].pose.hold ?? 0);
      npc.dispose();
    }
  });

  it("turns the head to a near player and waves on greet", async () => {
    const npc = createNpc("trong-tai");
    await npc.ready;
    const fake = fakes[0];
    for (let i = 0; i < 40; i++) npc.update(0.05, { player: { x: 2, z: 2 }, inZone: true });
    expect(fake?.updates.at(-1)?.pose?.headYaw).toBeCloseTo(Math.PI / 4, 1);
    expect(fake?.updates.at(-1)?.pose?.wave).toBe(0);
    npc.greet();
    npc.update(1, { player: { x: 2, z: 2 }, inZone: true });
    expect(fake?.updates.at(-1)?.pose?.wave).toBe(1);
    // A far player gets no head turn.
    const far = createNpc("trong-tai");
    await far.ready;
    for (let i = 0; i < 40; i++) far.update(0.05, { player: { x: 40, z: 40 }, inZone: false });
    expect(fakes[1]?.updates.at(-1)?.pose?.headYaw).toBeCloseTo(0, 3);
  });

  it("talks while asked to and relaxes after", async () => {
    const npc = createNpc("le-tan");
    await npc.ready;
    const ctx = { player: { x: 50, z: 50 }, inZone: false };
    npc.update(0.05, ctx);
    expect(fakes[0]?.updates.at(-1)?.pose?.talk).toBeCloseTo(0, 3);
    npc.talk(true);
    for (let i = 0; i < 60; i++) npc.update(0.05, ctx);
    expect(fakes[0]?.updates.at(-1)?.pose?.talk).toBeGreaterThan(0.95);
    npc.talk(false);
    for (let i = 0; i < 60; i++) npc.update(0.05, ctx);
    expect(fakes[0]?.updates.at(-1)?.pose?.talk).toBeLessThan(0.05);
  });

  it("does not attach props to an NPC disposed before the model arrived", async () => {
    const npc = createNpc("le-tan");
    npc.dispose();
    await npc.ready;
    expect(propMeshes(npc.root)).toHaveLength(0);
  });

  it("places the hall NPC on the pad, facing the hall", () => {
    const zone = LOBBY_ZONES.find((z) => z.id === "cua-hang");
    if (!zone) throw new Error("zone");
    const npc = createHallNpc(zone, "low");
    expect(npc?.root.rotation.y).toBeCloseTo(Math.PI);
    // Local (3.3, -1.6) in a pad turned by π is (-3.3, +1.6) from the centre.
    expect(npc?.obstacle.x).toBeCloseTo(zone.center[0] - 3.3);
    expect(npc?.obstacle.z).toBeCloseTo(zone.center[1] + 1.6);
    npc?.dispose();
  });
});
