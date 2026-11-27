import { describe, expect, it } from "vitest";
import { resolveObstacles } from "../hall/controls";
import { padToWorld, padYaw } from "../hall/props";
import { doorSpot } from "../scenes/door";
import { LOBBY_ZONES, type LobbyZone, type ZoneProp } from "../zones";
import { ARCH, gateway, zoneDressing } from "./zone-dressing";

const ZONES: readonly LobbyZone[] = LOBBY_ZONES;
const PROPS: ZoneProp[] = ["tables", "portals", "podium", "screens", "kiosk", "wardrobe"];

/**
 * Zone configs a future entry might use: every prop kind on north, south and east/west facing
 * pads, at the smallest size each prop is laid out for and at much smaller ones.
 */
const SPOTS: { center: readonly [number, number]; size: readonly [number, number] }[] = [
  { center: [-12, -7], size: [9, 7] },
  { center: [12, 7], size: [7, 5] },
  { center: [0, 10], size: [8, 5] },
  { center: [-14.5, 0], size: [6, 9] },
  { center: [14.5, 1], size: [5.5, 8] },
];
const SYNTHETIC: LobbyZone[] = PROPS.flatMap((prop, i) =>
  SPOTS.map((spot, j) => ({
    ...(ZONES[0] as LobbyZone),
    id: `x${i}${j}`,
    prop,
    center: spot.center,
    size: spot.size,
    scene: j % 2 === 0 ? ("interior" as const) : ("open" as const),
  })),
);

/** Pad rectangle in world axes, shrunk by `margin`. */
const inPad = (zone: LobbyZone, x: number, z: number, margin = 0) =>
  Math.abs(x - zone.center[0]) <= zone.size[0] / 2 - margin &&
  Math.abs(z - zone.center[1]) <= zone.size[1] / 2 - margin;

const DAIS = new Set(["Kit_DaisEdge", "Kit_DaisCorner", "Kit_Carpet"]);

describe.each([...ZONES, ...SYNTHETIC])("zoneDressing $id ($prop)", (zone) => {
  const d = zoneDressing(zone);
  const isPier = (o: { x: number; z: number }) =>
    d.gate !== undefined &&
    !inPad(zone, o.x, o.z) &&
    Math.hypot(o.x - d.gate.door.x, o.z - d.gate.door.z) < 2;
  const props = d.items.filter((i) => i.piece !== "Kit_Arch" && i.piece !== "Kit_SignFrame");
  const banners = props.filter((i) => i.piece === "Prop_Banner_1_Cloth");

  it("keeps every prop and blocker within the pad, however small or turned", () => {
    for (const it of props.filter((i) => !banners.includes(i) && !DAIS.has(i.piece))) {
      expect(inPad(zone, it.at.x, it.at.z, 0.15), `${it.piece} ${it.at.x},${it.at.z}`).toBe(true);
    }
    for (const o of d.obstacles.filter((o) => !isPier(o))) {
      expect(inPad(zone, o.x, o.z, 0.15), `blocker ${o.x},${o.z}`).toBe(true);
    }
  });

  it("keeps the dais edges on the pad's rim, level with the pad", () => {
    for (const it of d.items.filter(
      (i) =>
        i.piece === "Kit_DaisEdge" &&
        !Array.isArray(i.at.scale) === false &&
        (i.at.scale as number[])[1] === 1,
    )) {
      expect(inPad(zone, it.at.x, it.at.z, 0.1), "edge inside").toBe(true);
      expect(inPad(zone, it.at.x, it.at.z, 0.4), "edge on the rim").toBe(false);
      expect(it.at.y).toBeCloseTo(0);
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

  it("puts the podium steps on the pad's back half and faces them at the hall", () => {
    for (const it of props.filter((i) => i.piece.startsWith("Kit_Podium"))) {
      const a = padYaw(zone);
      // Local -z is the back: the step stands behind the pad centre, seen from the front.
      const front = { x: Math.sin(a), z: Math.cos(a) };
      const behind = (it.at.x - zone.center[0]) * front.x + (it.at.z - zone.center[1]) * front.z;
      expect(behind).toBeLessThan(0);
      expect(it.at.yaw).toBeCloseTo(a);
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

  it("drops the blockers of dropped props on low quality (no invisible walls)", () => {
    for (const z of [...ZONES, ...SYNTHETIC]) {
      const hi = zoneDressing(z, "high");
      const lo = zoneDressing(z, "low");
      const kept = new Set(
        lo.items.map((i) => `${i.piece}@${i.at.x.toFixed(3)},${i.at.z.toFixed(3)}`),
      );
      for (const it of hi.items.filter((i) => i.extra && !i.gate)) {
        expect(kept.has(`${it.piece}@${it.at.x.toFixed(3)},${it.at.z.toFixed(3)}`)).toBe(false);
        for (const o of lo.obstacles) {
          // A dropped prop's circle sits on its own spot; nothing of the low set may.
          expect(Math.hypot(o.x - it.at.x, o.z - it.at.z), z.id + it.piece).toBeGreaterThan(0.01);
        }
      }
      expect(lo.obstacles.length).toBeLessThanOrEqual(hi.obstacles.length);
    }
    const tables = ZONES.find((z) => z.prop === "tables") as LobbyZone;
    expect(zoneDressing(tables, "low").obstacles.length).toBeLessThan(
      zoneDressing(tables, "high").obstacles.length,
    );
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
