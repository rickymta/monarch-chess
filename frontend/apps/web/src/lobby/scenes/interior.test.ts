import { afterEach, describe, expect, it, vi } from "vitest";
import { Mesh, Vector3 } from "three";
import { DEFAULT_LOOK } from "../avatar";
import { fakes, resetFakes } from "../models/fake-character";
import { LOBBY_ZONES, type LobbyZone } from "../zones";
import { buildInterior } from "./interior";

vi.mock("../models/character-model", () => import("../models/fake-character"));

afterEach(resetFakes);

const ZONES: readonly LobbyZone[] = LOBBY_ZONES.filter((z) => z.scene === "interior");

function meshCount(root: { traverse(f: (o: unknown) => void): void }) {
  let n = 0;
  root.traverse((o) => {
    if ((o as Mesh).isMesh) n++;
  });
  return n;
}

describe("buildInterior", () => {
  for (const zone of ZONES) {
    it(`${zone.id}: modest draw calls, NPC below the board, all in view`, () => {
      const room = buildInterior(zone, DEFAULT_LOOK, "high");
      const n = meshCount(room.scene);
      expect(n).toBeLessThanOrEqual(60);
      for (const aspect of [16 / 9, 4 / 3, 390 / 520]) {
        room.setAspect(aspect);
        const lay = room.layout(1000 * aspect, 1000);
        const { board } = lay;
        expect(board.w).toBeGreaterThan(0);
        expect(board.h).toBeGreaterThan(0);
        expect(board.x).toBeGreaterThanOrEqual(0);
        expect(board.x + board.w).toBeLessThanOrEqual(1000 * aspect);
        expect(board.y).toBeGreaterThanOrEqual(0);
        // The NPC (head ~2 high at z -1.6) projects below the board's bottom edge.
        const head = new Vector3(0, 2.0, -1.6).project(room.camera);
        const headY = (-head.y * 0.5 + 0.5) * 1000;
        expect(headY).toBeGreaterThan(board.y + board.h - 1);
        // The player in the foreground, feet to head, stays on screen.
        for (const y of [0, 1.9]) {
          const p = new Vector3(room.playerAt.x, y, room.playerAt.z).project(room.camera);
          expect(Math.abs(p.x)).toBeLessThan(1);
          expect(Math.abs(p.y)).toBeLessThan(1);
        }
      }
      room.dispose();
    });

    it(`${zone.id}: low quality is lighter`, () => {
      const high = buildInterior(zone, DEFAULT_LOOK, "high");
      const low = buildInterior(zone, DEFAULT_LOOK, "low");
      expect(meshCount(low.scene)).toBeLessThan(meshCount(high.scene));
      low.update(0.1);
      low.greet();
      high.dispose();
      low.dispose();
    });
  }

  it("exposes the four board corners as a rectangle in front of the wall", () => {
    const zone = ZONES[0] as LobbyZone;
    const room = buildInterior(zone, DEFAULT_LOOK, "low");
    const [tl, tr, br, bl] = room.boardCorners;
    expect(tr.x).toBeGreaterThan(tl.x);
    expect(tl.y).toBeGreaterThan(bl.y);
    expect(br.x).toBe(tr.x);
    room.dispose();
  });

  it("builds the NPC at full detail, and the player at the scene's quality", () => {
    const zone = ZONES[0] as LobbyZone;
    const room = buildInterior(zone, DEFAULT_LOOK, "low");
    const [npc, player] = fakes;
    expect(npc?.opts).toMatchObject({ role: "npc", lod: 0, quality: "low" });
    expect(player?.opts).toMatchObject({ quality: "low" });
    expect(player?.look).toBe(DEFAULT_LOOK);
    room.setLook({ ...DEFAULT_LOOK, body: "nu" });
    expect(player?.look.body).toBe("nu");
    room.dispose();
    expect(npc?.disposed && player?.disposed).toBe(true);
  });

  it("makes the NPC talk for a few seconds after greeting", () => {
    const zone = ZONES[0] as LobbyZone;
    const room = buildInterior(zone, DEFAULT_LOOK, "low");
    const npc = fakes[0];
    const talk = () => npc?.updates.at(-1)?.pose?.talk ?? 0;
    for (let i = 0; i < 20; i++) room.update(0.05);
    expect(talk()).toBeLessThan(0.05);
    room.greet();
    for (let i = 0; i < 40; i++) room.update(0.05);
    expect(talk()).toBeGreaterThan(0.5);
    for (let i = 0; i < 160; i++) room.update(0.05);
    expect(talk()).toBeLessThan(0.05);
    room.dispose();
  });
});
