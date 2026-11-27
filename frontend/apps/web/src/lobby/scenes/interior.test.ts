import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Mesh, Vector3, type WebGLRenderer } from "three";
import { DEFAULT_LOOK } from "../avatar";
import { fakes, resetFakes } from "../models/fake-character";
import { LOBBY_ZONES, type LobbyZone } from "../zones";
import { fakeEnvAssets } from "../env/fake-env-assets";
import { boardCanvasWidth, buildInterior, preloadInterior } from "./interior";

vi.mock("../models/character-model", () => import("../models/fake-character"));

const env = vi.hoisted(() => ({
  load: vi.fn(),
  acquire: vi.fn(),
  release: vi.fn(),
}));
vi.mock("../env/env-assets", async (orig) => ({
  ...(await orig<typeof import("../env/env-assets")>()),
  loadEnvAssets: env.load,
  acquireEnvironmentMap: env.acquire,
  releaseEnvironmentMap: env.release,
}));

beforeEach(() => {
  // Default: the kit cannot be loaded, so rooms use the flat-box fallback.
  env.load.mockReset().mockRejectedValue(new Error("no kit in tests"));
  env.acquire.mockReset().mockResolvedValue({ dispose: vi.fn() });
  env.release.mockReset();
});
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

  it("builds the NPC at full detail on high, LOD1 on low, and the player at the scene's quality", () => {
    const zone = ZONES[0] as LobbyZone;
    buildInterior(zone, DEFAULT_LOOK, "high").dispose();
    expect(fakes[0]?.opts).toMatchObject({ role: "npc", lod: 0, quality: "high" });
    fakes.length = 0;
    const room = buildInterior(zone, DEFAULT_LOOK, "low");
    const [npc, player] = fakes;
    expect(npc?.opts).toMatchObject({ role: "npc", lod: 1, quality: "low" });
    expect(player?.opts).toMatchObject({ quality: "low" });
    expect(player?.look).toBe(DEFAULT_LOOK);
    room.setLook({ ...DEFAULT_LOOK, body: "nu" });
    expect(player?.look.body).toBe("nu");
    room.dispose();
    expect(npc?.disposed && player?.disposed).toBe(true);
  });

  it("makes the NPC talk for a few seconds after greeting", async () => {
    const zone = ZONES[0] as LobbyZone;
    const room = buildInterior(zone, DEFAULT_LOOK, "low");
    const npc = fakes[0];
    await Promise.all(fakes.map((f) => f.ready));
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

  describe("with the environment kit", () => {
    const renderer = {} as WebGLRenderer;
    const flush = () => new Promise((r) => setTimeout(r, 0));

    for (const zone of ZONES) {
      it(`${zone.id}: preloaded kit builds the finished room at once, within budget`, async () => {
        const assets = fakeEnvAssets();
        env.load.mockResolvedValue(assets);
        const release = preloadInterior(renderer, "high");
        await flush();
        const room = buildInterior(zone, DEFAULT_LOOK, "high", renderer);
        expect(room.scene.getObjectByName("interior-env")).toBeDefined();
        expect(meshCount(room.scene)).toBeLessThanOrEqual(60);
        await flush();
        expect(room.scene.environment).toBeTruthy();
        // The layout contract is untouched.
        room.setAspect(16 / 9);
        expect(room.layout(1600, 900).board.w).toBeGreaterThan(0);
        room.dispose();
        expect(env.release).toHaveBeenCalledTimes(1);
        expect(assets.disposed).toBe(false);
        release();
        await flush();
        expect(assets.disposed).toBe(true);
      });
    }

    it("shows the flat-box room first and upgrades in place when the kit arrives", async () => {
      const assets = fakeEnvAssets();
      let resolve!: (a: typeof assets) => void;
      env.load.mockReturnValue(new Promise((r) => (resolve = r)));
      const room = buildInterior(ZONES[0] as LobbyZone, DEFAULT_LOOK, "high");
      expect(room.scene.getObjectByName("interior-env")).toBeUndefined();
      const before = meshCount(room.scene);
      expect(before).toBeGreaterThan(5);
      resolve(assets);
      await flush();
      expect(room.scene.getObjectByName("interior-env")).toBeDefined();
      expect(meshCount(room.scene)).toBeLessThanOrEqual(60);
      room.dispose();
      await flush();
      expect(assets.disposed).toBe(true);
    });

    it("keeps the flat-box room when the kit fails to load", async () => {
      const room = buildInterior(ZONES[0] as LobbyZone, DEFAULT_LOOK, "low");
      const before = meshCount(room.scene);
      await flush();
      expect(room.scene.getObjectByName("interior-env")).toBeUndefined();
      expect(before).toBeGreaterThan(5);
      room.dispose();
    });
  });

  it("sizes the board canvas by quality and pixel ratio", () => {
    expect(boardCanvasWidth("low", 1)).toBe(1024);
    expect(boardCanvasWidth("low", 3)).toBe(1536);
    expect(boardCanvasWidth("high", 1)).toBe(1536);
    expect(boardCanvasWidth("high", 2)).toBe(2048);
  });

  it("reports ACES for the kit room and no tone mapping for the flat-box room", async () => {
    const assets = fakeEnvAssets();
    env.load.mockResolvedValue(assets);
    const room = buildInterior(ZONES[0] as LobbyZone, DEFAULT_LOOK, "high");
    expect(room.toneMapping).toBe(0);
    await new Promise((r) => setTimeout(r, 0));
    expect(room.toneMapping).toBe(4);
    room.dispose();
  });
});
