import { BufferGeometry, Mesh, MeshStandardMaterial } from "three";
import { describe, expect, it } from "vitest";
import { DEFAULT_LOOK, type AvatarLook } from "../avatar";
import { createCharacter } from "./character";

function meshes(root: { traverse(f: (o: unknown) => void): void }) {
  const out: Mesh[] = [];
  root.traverse((o) => {
    if ((o as Mesh).isMesh) out.push(o as Mesh);
  });
  return out;
}

describe("createCharacter", () => {
  it("builds every outfit and body", () => {
    for (const body of ["nam", "nu"] as const) {
      for (const outfit of ["thuong-phuc", "the-thao", "le-phuc", "hoang-gia"] as const) {
        const c = createCharacter({ ...DEFAULT_LOOK, body, outfit });
        expect(meshes(c.root).length).toBeGreaterThan(10);
        c.dispose();
      }
    }
  });

  it("setLook swaps garments and recolours in place", () => {
    const c = createCharacter(DEFAULT_LOOK);
    const before = meshes(c.root).length;
    c.setLook({ ...DEFAULT_LOOK, outfit: "hoang-gia" });
    const king = meshes(c.root);
    expect(king.length).not.toBe(before);
    expect(c.root.getObjectByName("rig")).toBeDefined();

    const look: AvatarLook = {
      ...DEFAULT_LOOK,
      outfit: "hoang-gia",
      colors: { top: "#ff0000", bottom: "#00ff00", hair: "#0000ff", skin: "#ffffff" },
    };
    c.setLook(look);
    const colors = meshes(c.root).map((m) =>
      (m.material as MeshStandardMaterial).color.getHexString(),
    );
    expect(colors).toContain("ff0000");
    expect(colors).toContain("0000ff");
    c.dispose();
  });

  it("female body differs from male", () => {
    const m = createCharacter(DEFAULT_LOOK);
    const f = createCharacter({ ...DEFAULT_LOOK, body: "nu" });
    expect(meshes(f.root).length).not.toBe(meshes(m.root).length);
    m.dispose();
    f.dispose();
  });

  it("animates without errors and blends back to idle", () => {
    const c = createCharacter(DEFAULT_LOOK);
    for (let i = 0; i < 30; i++) c.update(0.016, 4.2);
    const rig = c.root.getObjectByName("rig");
    expect(rig?.rotation.x).toBeGreaterThan(0.05);
    for (let i = 0; i < 120; i++) c.update(0.016, 0);
    expect(rig?.rotation.x).toBeLessThan(0.01);
    c.root.rotation.y = 0;
    c.faceToward(Math.PI / 2, 0.5);
    expect(c.root.rotation.y).toBeGreaterThan(0.5);
    c.dispose();
  });

  it("dispose frees geometries and materials", () => {
    const c = createCharacter({ ...DEFAULT_LOOK, outfit: "hoang-gia" });
    let freed = 0;
    const geos = new Set<BufferGeometry>();
    const mats = new Set<MeshStandardMaterial>();
    for (const m of meshes(c.root)) {
      geos.add(m.geometry);
      mats.add(m.material as MeshStandardMaterial);
    }
    for (const g of geos) g.addEventListener("dispose", () => freed++);
    for (const m of mats) m.addEventListener("dispose", () => freed++);
    c.dispose();
    expect(freed).toBe(geos.size + mats.size);
  });

  it("merges parts into few meshes", () => {
    // Before merging: default male 19 meshes, royal female 32 (shadow included).
    const plain = createCharacter(DEFAULT_LOOK);
    expect(meshes(plain.root).length).toBeLessThanOrEqual(15);
    plain.dispose();
    const royal = createCharacter({ ...DEFAULT_LOOK, body: "nu", outfit: "hoang-gia" });
    expect(meshes(royal.root).length).toBeLessThanOrEqual(22);
    royal.dispose();
  });

  describe("pose", () => {
    const settle = (
      c: ReturnType<typeof createCharacter>,
      pose?: Parameters<typeof c.update>[2],
    ) => {
      for (let i = 0; i < 10; i++) c.update(0.016, 0, pose);
    };

    it("turns the head", () => {
      const c = createCharacter(DEFAULT_LOOK);
      settle(c, { headYaw: 0.7 });
      expect(c.parts()?.head.rotation.y).toBeCloseTo(0.7);
      settle(c);
      expect(c.parts()?.head.rotation.y).toBe(0);
      c.dispose();
    });

    it("waving lifts the right arm only", () => {
      const c = createCharacter(DEFAULT_LOOK);
      settle(c, { wave: 1 });
      const p = c.parts();
      expect(p?.armR.rotation.z).toBeLessThan(-1.8);
      expect(Math.abs(p?.armL.rotation.z ?? 9)).toBeLessThan(0.2);
      c.dispose();
    });

    it("cheering lifts both arms", () => {
      const c = createCharacter(DEFAULT_LOOK);
      settle(c, { cheer: 1 });
      const p = c.parts();
      expect(p?.armR.rotation.z).toBeLessThan(-2.4);
      expect(p?.armL.rotation.z).toBeGreaterThan(2.4);
      c.dispose();
    });

    it("behaves as before without a pose", () => {
      const a = createCharacter(DEFAULT_LOOK);
      const b = createCharacter(DEFAULT_LOOK);
      for (let i = 0; i < 20; i++) {
        a.update(0.016, 2);
        b.update(0.016, 2, {});
      }
      expect(a.parts()?.armR.rotation.z).toBeCloseTo(b.parts()?.armR.rotation.z ?? NaN);
      expect(a.parts()?.armR.rotation.x).toBeCloseTo(b.parts()?.armR.rotation.x ?? NaN);
      expect(a.parts()?.head.rotation.y).toBe(0);
      a.dispose();
      b.dispose();
    });
  });
});
