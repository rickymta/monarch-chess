import {
  Box3,
  BoxGeometry,
  Group,
  Mesh,
  type Material,
  MeshStandardMaterial,
  Object3D,
} from "three";
import { describe, expect, it } from "vitest";
import { PIECE_CODES, type PieceCode } from "@/catalog/types";
import { BLACK_CODES, buildTemplates, mergeSets, PieceLayer, WHITE_CODES } from "./pieces";

const NODES = Object.fromEntries(PIECE_CODES.map((c) => [c, `node_${c}`])) as Record<
  PieceCode,
  string
>;

/** A synthetic GLB scene: one root node per code with a box mesh of the given size. */
function fakeScene(
  size: (code: PieceCode) => { w: number; h: number; d: number; y0?: number },
  skip: PieceCode[] = [],
) {
  const scene = new Group();
  const shared = new MeshStandardMaterial({ color: "#ffffff" });
  for (const code of PIECE_CODES) {
    if (skip.includes(code)) continue;
    const { w, h, d, y0 = 0 } = size(code);
    const node = new Group();
    node.name = NODES[code];
    const body = new Mesh(new BoxGeometry(w, h, d).translate(0, y0 + h / 2, 0), shared);
    const cap = new Mesh(new BoxGeometry(w / 2, 0.05, d / 2).translate(0, y0 + h, 0), shared);
    node.add(body, cap);
    scene.add(node);
  }
  scene.updateMatrixWorld(true);
  return { scene, shared };
}

function boxOf(o: Object3D) {
  const root = new Group();
  root.add(o.clone(true));
  root.updateMatrixWorld(true);
  return new Box3().setFromObject(root);
}

function meshes(o: Object3D): Mesh[] {
  const out: Mesh[] = [];
  o.traverse((c) => {
    if ((c as Mesh).isMesh) out.push(c as Mesh);
  });
  return out;
}

describe("buildTemplates", () => {
  it("uses one scale per GLB from the widest of all 12 nodes", () => {
    // The black knight is the widest node, so it sets the scale for the white side too.
    const { scene } = fakeScene((c) =>
      c === "bn" ? { w: 1, h: 1, d: 0.6 } : { w: 0.4, h: c === "wk" ? 1.2 : 0.6, d: 0.4 },
    );
    const { templates } = buildTemplates(scene, NODES, WHITE_CODES);
    const pawn = boxOf(templates.wp!);
    const king = boxOf(templates.wk!);
    // scale = min(1.25, 0.8 / 1) = 0.8 for every white piece.
    expect(pawn.max.x - pawn.min.x).toBeCloseTo(0.32);
    expect(pawn.max.y).toBeCloseTo((0.6 + 0.05 / 2) * 0.8);
    expect(king.max.x - king.min.x).toBeCloseTo(0.32);
    expect(king.max.y).toBeCloseTo((1.2 + 0.05 / 2) * 0.8);
  });

  it("caps the upscale at 1.25 and keeps the proportions inside the set", () => {
    const { scene } = fakeScene((c) => ({ w: c.endsWith("n") ? 0.5 : 0.4, h: 0.6, d: 0.4 }));
    const { templates } = buildTemplates(scene, NODES, BLACK_CODES);
    const knight = boxOf(templates.bn!);
    const pawn = boxOf(templates.bp!);
    expect(knight.max.x - knight.min.x).toBeCloseTo(0.5 * 1.25);
    expect(pawn.max.x - pawn.min.x).toBeCloseTo(0.4 * 1.25);
  });

  it("puts each node's base on y = 0 with its own offset", () => {
    const { scene } = fakeScene((c) => ({ w: 0.4, h: 0.6, d: 0.4, y0: c === "wq" ? -0.2 : 0.1 }));
    const { templates } = buildTemplates(scene, NODES, WHITE_CODES);
    expect(boxOf(templates.wq!).min.y).toBeCloseTo(0);
    expect(boxOf(templates.wp!).min.y).toBeCloseTo(0);
  });

  it("reports requested codes whose node is missing", () => {
    const { scene } = fakeScene(() => ({ w: 0.4, h: 0.6, d: 0.4 }), ["wr", "bq"]);
    const white = buildTemplates(scene, NODES, WHITE_CODES);
    expect(white.missing).toEqual(["wr"]);
    expect(white.templates.wr).toBeUndefined();
    expect(buildTemplates(scene, NODES, BLACK_CODES).missing).toEqual(["bq"]);
  });

  it("gives each build its own material clones and lists the shared geometry", () => {
    const { scene, shared } = fakeScene(() => ({ w: 0.4, h: 0.6, d: 0.4 }));
    const a = buildTemplates(scene, NODES, WHITE_CODES);
    const b = buildTemplates(scene, NODES, WHITE_CODES);
    const matsA = new Set<Material>(meshes(a.templates.wp!).map((m) => m.material as Material));
    // Meshes that shared one source material share one clone.
    expect(matsA.size).toBe(1);
    const [cloneA] = matsA;
    expect(cloneA).not.toBe(shared);
    expect(a.resources.materials).toEqual([cloneA]);
    expect(b.resources.materials[0]).not.toBe(cloneA);
    // Geometry stays shared with the cached scene; it is listed so the renderer can release it.
    const srcGeos = meshes(scene.getObjectByName(NODES.wp)!).map((m) => m.geometry);
    for (const g of srcGeos) expect(a.resources.geometries).toContain(g);
  });
});

describe("mergeSets", () => {
  it("combines both sides and lists shared geometry once", () => {
    const { scene } = fakeScene(() => ({ w: 0.4, h: 0.6, d: 0.4 }), ["bk"]);
    const set = mergeSets(
      buildTemplates(scene, NODES, WHITE_CODES),
      buildTemplates(scene, NODES, BLACK_CODES),
    );
    expect(Object.keys(set.templates)).toHaveLength(11);
    expect(set.missing).toEqual(["bk"]);
    expect(new Set(set.resources.geometries).size).toBe(set.resources.geometries.length);
    expect(set.resources.materials).toHaveLength(2);
  });
});

describe("PieceLayer", () => {
  it("slides a moved piece and never overshoots before the start time", () => {
    const { scene } = fakeScene(() => ({ w: 0.4, h: 0.6, d: 0.4 }));
    const layer = new PieceLayer(true);
    layer.setTemplates(buildTemplates(scene, NODES, PIECE_CODES).templates);
    layer.setPieces(new Map([["e2", "wp"]]), 0);
    expect(layer.setPieces(new Map([["e4", "wp"]]), 100)).toBe(true);
    const piece = layer.group.children[0]!;
    // A frame timestamp slightly before the slide start must not move the piece backwards.
    expect(layer.tick(90)).toBe(true);
    expect(piece.position.z).toBeCloseTo(2.5);
    layer.tick(175);
    expect(piece.position.z).toBeGreaterThan(0.5);
    expect(piece.position.z).toBeLessThan(2.5);
    expect(layer.tick(250)).toBe(false);
    expect(piece.position.z).toBeCloseTo(0.5);
  });

  it("places clones that share the template materials", () => {
    const { scene } = fakeScene(() => ({ w: 0.4, h: 0.6, d: 0.4 }));
    const { templates, resources } = buildTemplates(scene, NODES, PIECE_CODES);
    const layer = new PieceLayer(false);
    layer.setTemplates(templates);
    layer.setPieces(new Map([["e2", "wp"]]), 0);
    expect(layer.group.children).toHaveLength(1);
    const piece = layer.group.children[0]!;
    expect(piece.position.x).toBeCloseTo(0.5);
    expect(piece.position.z).toBeCloseTo(2.5);
    for (const m of meshes(piece)) expect(resources.materials).toContain(m.material);
  });
});
