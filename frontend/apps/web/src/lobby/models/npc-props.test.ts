import { Group } from "three";
import { describe, expect, it } from "vitest";
import type { CharacterParts } from "./character-model";
import { NPC_PRESETS, NPC_ROLES } from "./npc-presets";
import { attachProps, disposePropCaches } from "./npc-props";

function rig(): CharacterParts {
  const g = () => new Group();
  return { rig: g(), upper: g(), head: g(), armL: g(), armR: g(), handL: g(), handR: g() };
}

describe("attachProps", () => {
  for (const role of NPC_ROLES) {
    it(`${role}: at most four draw calls, shadows only on request`, () => {
      const parts = rig();
      const props = attachProps(parts, NPC_PRESETS[role].props);
      expect(props.meshes.length).toBeGreaterThan(0);
      expect(props.meshes.length).toBeLessThanOrEqual(4);
      for (const m of props.meshes) {
        expect(m.castShadow).toBe(false);
        expect(m.parent).not.toBeNull();
        expect(m.geometry.getAttribute("position").count).toBeGreaterThan(0);
        expect(m.geometry.getAttribute("normal")).toBeDefined();
      }
      props.dispose();
      expect(props.meshes).toHaveLength(0);
      expect(parts.head.children.length + parts.upper.children.length).toBe(0);
      expect(parts.handL.children.length + parts.handR.children.length).toBe(0);
      const lit = attachProps(parts, NPC_PRESETS[role].props, { shadows: true });
      expect(lit.meshes.every((m) => m.castShadow)).toBe(true);
      lit.dispose();
    });
  }

  it("puts things where they belong", () => {
    const parts = rig();
    const names = (g: Group) => g.children.map((c) => c.name);
    const a = attachProps(parts, NPC_PRESETS["le-tan"].props);
    expect(names(parts.head).length).toBe(1); // headset
    expect(names(parts.handL).length).toBe(2); // tablet body + screen
    a.dispose();
    const b = attachProps(parts, NPC_PRESETS["tho-may"].props);
    expect(names(parts.upper).length).toBe(1); // tape
    expect(names(parts.handR).length).toBeGreaterThan(0); // pincushion on the right wrist
    b.dispose();
  });

  it("shares geometry and materials between NPCs and frees them with the last", () => {
    disposePropCaches();
    const one = attachProps(rig(), NPC_PRESETS["binh-luan"].props);
    const two = attachProps(rig(), NPC_PRESETS["binh-luan"].props);
    expect(two.meshes[0]?.geometry).toBe(one.meshes[0]?.geometry);
    expect(two.meshes[0]?.material).toBe(one.meshes[0]?.material);
    const geo = one.meshes[0]!.geometry;
    let freed = 0;
    geo.addEventListener("dispose", () => freed++);
    one.dispose();
    expect(freed).toBe(0);
    two.dispose();
    expect(freed).toBe(1);
  });
});
