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
});
