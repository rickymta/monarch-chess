import { describe, expect, it } from "vitest";
import { resolveObstacles } from "../hall/controls";
import { padToWorld, padYaw } from "../hall/props";
import { doorSpot } from "../scenes/door";
import { LOBBY_ZONES, type LobbyZone, type ZoneProp } from "../zones";
import { ARCH, gateway, zoneDressing } from "./zone-dressing";

const ZONES: readonly LobbyZone[] = LOBBY_ZONES;
const PROPS: ZoneProp[] = ["tables", "portals", "podium", "screens", "kiosk", "wardrobe"];

/** Zone configs a future entry might use: other kinds, spots and sizes (pads stay >= 8 x 5). */
const SYNTHETIC: LobbyZone[] = PROPS.flatMap((prop, i) =>
  (
    [
      [-12, -7],
      [12, 7],
      [0, 10],
    ] as const
  ).map((center, j) => ({
    ...(ZONES[0] as LobbyZone),
    id: `x${i}${j}`,
    prop,
    center,
    size: [prop === "wardrobe" ? 8 : 9, prop === "wardrobe" ? 5 : 7] as const,
    scene: j === 2 ? ("open" as const) : ("interior" as const),
  })),
);

const inPad = (zone: LobbyZone, x: number, z: number, margin = 0) =>
  Math.abs(x - zone.center[0]) <= zone.size[0] / 2 - margin &&
  Math.abs(z - zone.center[1]) <= zone.size[1] / 2 - margin;

describe.each([...ZONES, ...SYNTHETIC])("zoneDressing $id ($prop)", (zone) => {
  const d = zoneDressing(zone);
  const props = d.items.filter((i) => i.piece !== "Kit_Arch" && i.piece !== "Kit_SignFrame");
  const banners = props.filter((i) => i.piece === "Prop_Banner_1_Cloth");

  it("keeps the dais and every prop within the pad", () => {
    for (const it of props.filter((i) => !banners.includes(i))) {
      expect(inPad(zone, it.at.x, it.at.z), `${it.piece} ${it.at.x},${it.at.z}`).toBe(true);
    }
  });

  it("has the dais edge ring, four corners and a tinted carpet", () => {
    expect(d.items.filter((i) => i.piece === "Kit_DaisCorner")).toHaveLength(4);
    expect(d.items.filter((i) => i.piece === "Kit_DaisEdge").length).toBeGreaterThanOrEqual(4);
    const carpet = d.items.find((i) => i.piece === "Kit_Carpet");
    expect(carpet?.tint).toBeDefined();
    expect(carpet?.at.y).toBeCloseTo(0.1);
  });

  it("keeps the pad centre free", () => {
    const c = { x: zone.center[0], z: zone.center[1] };
    expect(resolveObstacles(c.x, c.z, 0.45, d.obstacles)).toEqual(c);
  });

  it("puts props on the pad's back half (local -z)", () => {
    const yaw = padYaw(zone);
    for (const it of props.filter((i) => i.piece.startsWith("Kit_Podium"))) {
      const dz = it.at.z - zone.center[1];
      expect(Math.sign(dz)).toBe(Math.cos(yaw) < 0 ? 1 : -1);
    }
  });

  if (zone.scene === "interior") {
    const door = doorSpot(zone);
    it("stands an arch at the door facing the hall centre, sign above", () => {
      expect(d.gate?.door).toEqual(door);
      const arch = d.items.find((i) => i.piece === "Kit_Arch");
      expect(arch?.at).toMatchObject({ x: door.x, z: door.z, yaw: door.yaw });
      const ahead = { x: door.x + Math.sin(door.yaw), z: door.z + Math.cos(door.yaw) };
      expect(Math.hypot(ahead.x, ahead.z)).toBeLessThan(Math.hypot(door.x, door.z));
      const sign = d.items.find((i) => i.piece === "Kit_SignFrame");
      expect(sign?.at.y).toBeGreaterThan(ARCH.height);
      expect(sign?.special).toMatchObject({ kind: "sign", title: zone.title });
      expect(banners).toHaveLength(2);
    });
    it("blocks the two piers but leaves the opening walkable", () => {
      const g = gateway(zone, door);
      expect(g.obstacles).toHaveLength(2);
      const free = resolveObstacles(door.x, door.z, 0.45, d.obstacles);
      expect(free).toEqual({ x: door.x, z: door.z });
      // Walking straight through the arch from the hall side to the pad.
      for (let t = -2; t <= 2; t += 0.25) {
        const p = { x: door.x - Math.sin(door.yaw) * t, z: door.z - Math.cos(door.yaw) * t };
        expect(resolveObstacles(p.x, p.z, 0.45, g.obstacles)).toEqual(p);
      }
    });
  } else {
    it("has no arch", () => {
      expect(d.gate).toBeUndefined();
      expect(d.items.some((i) => i.piece === "Kit_Arch")).toBe(false);
    });
  }
});

describe("real zones", () => {
  it("keeps NPC spots clear of the dressing obstacles", () => {
    for (const z of ZONES) {
      if (!z.npc) continue;
      const at = padToWorld(z, z.npc.spot[0], z.npc.spot[1]);
      for (const o of zoneDressing(z).obstacles) {
        expect(Math.hypot(at.x - o.x, at.z - o.z), z.id).toBeGreaterThanOrEqual(o.r + 0.45);
      }
    }
  });

  it("drops the extra props on low quality but keeps the architecture", () => {
    for (const z of ZONES) {
      const hi = zoneDressing(z, "high").items.length;
      const lo = zoneDressing(z, "low").items;
      expect(lo.length).toBeLessThanOrEqual(hi);
      expect(lo.some((i) => i.piece === "Kit_DaisEdge")).toBe(true);
    }
  });

  it("lays the podium steps where the figures stand", () => {
    const z = ZONES.find((x) => x.prop === "podium") as LobbyZone;
    const steps = zoneDressing(z).items.filter((i) => i.piece.startsWith("Kit_PodiumStep"));
    expect(steps).toHaveLength(3);
  });
});
