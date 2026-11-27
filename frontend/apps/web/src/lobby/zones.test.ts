import { expect, it } from "vitest";
import { HALL, LOBBY_ZONES, zoneAt } from "./zones";

const rect = (z: (typeof LOBBY_ZONES)[number], pad = 0) => ({
  x0: z.center[0] - z.size[0] / 2 - pad,
  x1: z.center[0] + z.size[0] / 2 + pad,
  z0: z.center[1] - z.size[1] / 2 - pad,
  z1: z.center[1] + z.size[1] / 2 + pad,
});

it("has unique zone ids", () => {
  const ids = LOBBY_ZONES.map((z) => z.id);
  expect(new Set(ids).size).toBe(ids.length);
});

it("keeps every pad inside the hall with a margin of one unit", () => {
  for (const z of LOBBY_ZONES) {
    const r = rect(z, 1);
    expect(r.x0).toBeGreaterThanOrEqual(-HALL.halfWidth);
    expect(r.x1).toBeLessThanOrEqual(HALL.halfWidth);
    expect(r.z0).toBeGreaterThanOrEqual(-HALL.halfDepth);
    expect(r.z1).toBeLessThanOrEqual(HALL.halfDepth);
  }
});

it("keeps pads apart by at least one unit", () => {
  for (const [i, a] of LOBBY_ZONES.entries()) {
    for (const b of LOBBY_ZONES.slice(i + 1)) {
      const ra = rect(a, 0.5);
      const rb = rect(b, 0.5);
      const overlap = ra.x0 < rb.x1 && rb.x0 < ra.x1 && ra.z0 < rb.z1 && rb.z0 < ra.z1;
      expect(overlap, `${a.id} vs ${b.id}`).toBe(false);
    }
  }
});

it("spawns the player outside every pad", () => {
  expect(zoneAt(0, 0)).toBeUndefined();
});

it("finds the zone under a point", () => {
  for (const z of LOBBY_ZONES) expect(zoneAt(z.center[0], z.center[1])?.id).toBe(z.id);
  expect(zoneAt(HALL.halfWidth, HALL.halfDepth)).toBeUndefined();
});
