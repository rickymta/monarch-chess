import { describe, expect, it } from "vitest";
import { doorSpot } from "../scenes/door";
import { LOBBY_ZONES, type LobbyZone } from "../zones";
import { padLocalSize, padToWorld, padYaw } from "./props";

const zone = (center: [number, number], size: [number, number]): LobbyZone => ({
  ...(LOBBY_ZONES[0] as LobbyZone),
  center,
  size,
});

describe("padYaw", () => {
  it("faces the pad's front the way its door faces, for every orientation", () => {
    for (const z of [
      ...LOBBY_ZONES,
      zone([-14.5, 0], [6, 9]),
      zone([14.5, 1], [5.5, 8]),
      zone([0, -10], [8, 5]),
      zone([3, 11], [8, 5]),
    ]) {
      const a = padYaw(z);
      const d = doorSpot(z);
      // Front (local +z) points from the pad towards its door, i.e. towards the hall.
      const front = { x: Math.sin(a), z: Math.cos(a) };
      const toDoor = { x: d.x - z.center[0], z: d.z - z.center[1] };
      expect(front.x * toDoor.x + front.z * toDoor.z, `${z.center}`).toBeGreaterThan(0);
    }
  });
  it("swaps the local size for pads that open sideways", () => {
    expect(padLocalSize(zone([-14.5, 0], [6, 9]))).toEqual([9, 6]);
    expect(padLocalSize(zone([0, 10], [8, 5]))).toEqual([8, 5]);
  });
  it("maps local points to world consistently with the yaw", () => {
    const z = zone([14.5, 1], [5.5, 8]);
    const back = padToWorld(z, 0, -1);
    expect(back.x).toBeGreaterThan(z.center[0]);
  });
});
