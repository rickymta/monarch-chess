import { Box3, CanvasTexture, Group, InstancedMesh, Mesh } from "three";
import { describe, expect, it, vi } from "vitest";
import { LOBBY_ZONES } from "../zones";
import { fakeEnvAssets } from "./fake-env-assets";
import {
  buildInteriorEnv,
  decorPlan,
  floorPlan,
  retainEnvAssets,
  type BoardSpec,
} from "./interior-env";

const loadEnvAssets = vi.hoisted(() => vi.fn());
vi.mock("./env-assets", async (orig) => ({
  ...(await orig<typeof import("./env-assets")>()),
  loadEnvAssets,
}));

const BOARD: BoardSpec = { w: 10, h: 5.6, y: 5.4, z: -4.5 };
const ZONES = LOBBY_ZONES.filter((z) => z.scene === "interior");

const meshes = (root: Group) => {
  let n = 0;
  root.traverse((o) => {
    if ((o as Mesh).isMesh) n++;
  });
  return n;
};

const build = (zone: (typeof ZONES)[number], quality: "low" | "high") => {
  const assets = fakeEnvAssets();
  const tex = new CanvasTexture(document.createElement("canvas"));
  return {
    assets,
    build: buildInteriorEnv({ assets, zone, quality, board: BOARD, boardTexture: tex }),
  };
};

describe("buildInteriorEnv", () => {
  for (const zone of ZONES) {
    it(`${zone.id}: the panel covers the board rectangle exactly`, () => {
      const { build: b } = build(zone, "high");
      expect(b.panelRect.w).toBeCloseTo(BOARD.w, 5);
      expect(b.panelRect.h).toBeCloseTo(BOARD.h, 5);
      expect(b.panelRect.cx).toBeCloseTo(0, 5);
      expect(b.panelRect.cy).toBeCloseTo(BOARD.y, 5);
      expect(b.panelRect.z).toBeCloseTo(BOARD.z + 0.05, 5);
      const box = new Box3().setFromObject(b.panel);
      expect(box.min.y).toBeCloseTo(BOARD.y - BOARD.h / 2, 5);
      expect(box.max.x).toBeCloseTo(BOARD.w / 2, 5);
      b.dispose();
    });

    it(`${zone.id}: stays within the mesh budget, low is lighter`, () => {
      const high = build(zone, "high").build;
      const low = build(zone, "low").build;
      expect(meshes(high.group)).toBeLessThanOrEqual(55);
      expect(meshes(low.group)).toBeLessThan(meshes(high.group));
      expect(meshes(low.group)).toBeGreaterThan(5);
      high.dispose();
      low.dispose();
    });
  }

  it("tints the portal veil and the banners with the zone colour, without the shared clone list", () => {
    const portal = ZONES.find((z) => z.prop === "portals")!;
    const { assets, build: b } = build(portal, "high");
    // Tinted copies are the room's own: nothing is taken from the shared assets.
    expect(assets.tintedMade).toBe(0);
    const tinted: Record<string, number> = {};
    b.group.traverse((o) => {
      const im = o as InstancedMesh;
      const m = im.material as { color?: { getHex(): number }; name?: string };
      if (im.isInstancedMesh && (m.name === "M_Veil" || m.name === "MP_Banner")) {
        tinted[m.name] = (tinted[m.name] ?? 0) + 1;
        expect(m.color?.getHex()).toBe(portal.color);
      }
    });
    expect(tinted).toEqual({ M_Veil: 1, MP_Banner: 2 });
    b.dispose();
  });

  it("disposes: nothing of the room stays in the scene", () => {
    const parent = new Group();
    const { build: b } = build(ZONES[0]!, "high");
    parent.add(b.group, b.lights);
    b.dispose();
    expect(parent.children).toHaveLength(0);
  });
});

describe("floorPlan and decorPlan", () => {
  it("chooses the floor by zone", () => {
    expect(floorPlan("portals")).toEqual({ kind: "checker", carpet: false });
    expect(floorPlan("tables").kind).toBe("parquet");
    expect(floorPlan("wardrobe").kind).toBe("parquet");
    expect(floorPlan("screens")).toEqual({ kind: "marble", carpet: true });
    expect(floorPlan("kiosk")).toEqual({ kind: "marble", carpet: true });
  });

  it("dresses each room with its own props and keeps one or two on low", () => {
    const names = (p: Parameters<typeof decorPlan>[0], q: "low" | "high") =>
      decorPlan(p, q).map((i) => i.piece);
    expect(names("portals", "high")).toContain("Kit_PortalGate");
    expect(names("tables", "high")).toContain("Kit_ChessTable");
    expect(names("screens", "high")).toContain("Prop_Bench");
    expect(names("kiosk", "high")).toContain("Prop_Stall_Empty");
    expect(names("wardrobe", "high")).toContain("Kit_Wardrobe");
    expect(names("kiosk", "high")).toContain("Kit_Planter");
    for (const p of ["portals", "tables", "screens", "kiosk", "wardrobe"] as const) {
      const low = names(p, "low");
      expect(low.length).toBeGreaterThanOrEqual(1);
      expect(low.length).toBeLessThanOrEqual(3);
      expect(low).not.toContain("Kit_Planter");
      expect(names(p, "high").length).toBeGreaterThan(low.length);
    }
  });

  it("keeps the middle of the room clear for the NPC, the player and the dialog", () => {
    for (const p of ["portals", "tables", "screens", "kiosk", "wardrobe"] as const)
      for (const item of decorPlan(p, "high"))
        for (const at of item.at) expect(Math.abs(at.x)).toBeGreaterThan(3.5);
  });
});

describe("retainEnvAssets", () => {
  it("shares one load and disposes the assets with the last holder", async () => {
    const assets = fakeEnvAssets();
    loadEnvAssets.mockResolvedValue(assets);
    const a = retainEnvAssets("high");
    const b = retainEnvAssets("high");
    expect(loadEnvAssets).toHaveBeenCalledTimes(1);
    expect(a.ready()).toBeNull();
    await a.whenReady();
    expect(b.ready()).toBe(assets);
    a.release();
    a.release();
    await Promise.resolve();
    expect(assets.disposed).toBe(false);
    b.release();
    await b.whenReady();
    await Promise.resolve();
    expect(assets.disposed).toBe(true);
  });

  it("forgets a failed load so the next holder retries", async () => {
    loadEnvAssets.mockRejectedValueOnce(new Error("404"));
    const a = retainEnvAssets("low");
    await expect(a.whenReady()).rejects.toThrow("404");
    a.release();
    const assets = fakeEnvAssets();
    loadEnvAssets.mockResolvedValueOnce(assets);
    const b = retainEnvAssets("low");
    expect(await b.whenReady()).toBe(assets);
    b.release();
  });
});
