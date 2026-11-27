import { describe, expect, it } from "vitest";
import { buildProp } from "../hall/props";
import { clampToHall, resolveObstacles } from "../hall/controls";
import { fixtureObstacles, STATUE } from "../hall/layout";
import { HALL, LOBBY_ZONES, zoneAt, type LobbyZone } from "../zones";
import { doorSpot, STATUE_CLEARANCE } from "./door";

const ZONES: readonly LobbyZone[] = LOBBY_ZONES;
const R = 0.45;

describe("doorSpot", () => {
  const obstacles = [
    ...fixtureObstacles(),
    ...ZONES.flatMap((z) => {
      const p = buildProp(z.prop, z);
      const o = [...p.obstacles];
      p.dispose();
      return o;
    }),
  ];

  for (const zone of ZONES) {
    it(`${zone.id}: outside every pad, inside the hall, clear of obstacles`, () => {
      const d = doorSpot(zone);
      expect(zoneAt(d.x, d.z, ZONES)).toBeUndefined();
      // Player radius clear of the pad too.
      for (const [dx, dz] of [
        [R, 0],
        [-R, 0],
        [0, R],
        [0, -R],
      ]) {
        expect(zoneAt(d.x + (dx ?? 0), d.z + (dz ?? 0), ZONES), zone.id).toBeUndefined();
      }
      const inHall = clampToHall(d.x, d.z, R);
      expect(inHall).toEqual({ x: d.x, z: d.z });
      const free = resolveObstacles(d.x, d.z, R, obstacles);
      expect(free).toEqual({ x: d.x, z: d.z });
      expect(Math.abs(d.x)).toBeLessThan(HALL.halfWidth);
    });

    it(`${zone.id}: faces the hall centre side`, () => {
      const d = doorSpot(zone);
      const ahead = { x: d.x + Math.sin(d.yaw), z: d.z + Math.cos(d.yaw) };
      expect(Math.hypot(ahead.x, ahead.z)).toBeLessThan(Math.hypot(d.x, d.z));
    });
  }

  it("is on the near edge: south pads open to the north and so on", () => {
    const find = (id: string) => doorSpot(ZONES.find((z) => z.id === id) as LobbyZone);
    expect(find("ghep-tran").z).toBeGreaterThan(-7);
    expect(find("phong-thay-do").z).toBeLessThan(7.5);
  });
  it("never puts the player right behind the centre statue", () => {
    for (const zone of LOBBY_ZONES) {
      const d = doorSpot(zone);
      expect(Math.hypot(d.x - STATUE.x, d.z - STATUE.z), zone.id).toBeGreaterThanOrEqual(
        STATUE_CLEARANCE,
      );
    }
  });
});
