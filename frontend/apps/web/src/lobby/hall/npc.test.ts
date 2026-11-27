import { describe, expect, it } from "vitest";
import { LOBBY_ZONES as ZONES, type LobbyZone } from "../zones";

const LOBBY_ZONES: readonly LobbyZone[] = ZONES;
import {
  HEAD_LIMIT,
  WAVE_SECONDS,
  createHallNpc,
  createNpc,
  envelope,
  lookAtYaw,
  waveEnvelope,
} from "./npc";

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

describe("createNpc", () => {
  it("builds every role and animates a wave", () => {
    for (const zone of LOBBY_ZONES) {
      if (!zone.npc) continue;
      const npc = createNpc(zone.npc.role);
      npc.greet();
      for (let i = 0; i < 30; i++) npc.update(0.05, { player: { x: 1, z: 2 }, inZone: true });
      let meshes = 0;
      npc.root.traverse((o) => {
        if ((o as { isMesh?: boolean }).isMesh) meshes++;
      });
      expect(meshes, zone.npc.role).toBeGreaterThan(14);
      npc.dispose();
    }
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
