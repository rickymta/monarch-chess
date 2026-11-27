import { expect, it } from "vitest";
import { DEFAULT_LOOK } from "../avatar";
import { LOBBY_ZONES, type LobbyZone } from "../zones";
import { createPodium, podiumSpots, type PodiumFigure } from "./podium";
import { PAD_HEIGHT } from "./props";

const zone = LOBBY_ZONES.find((z) => z.prop === "podium") as LobbyZone;

it("puts rank 1 highest and rank 2 on the viewer's left", () => {
  const [one, two, three] = ["1", "2", "3"].map((r) =>
    podiumSpots(zone).find((s) => s.rank === Number(r)),
  );
  if (!one || !two || !three) throw new Error("spots");
  expect(one.y).toBeGreaterThan(two.y);
  expect(two.y).toBeGreaterThan(three.y);
  expect(one.y).toBeGreaterThan(PAD_HEIGHT);
  // The viewer stands at +z looking towards -z, so their right is +x.
  expect(two.x).toBeLessThan(one.x);
  expect(three.x).toBeGreaterThan(one.x);
  expect(one.yaw).toBe(0);
});

it("mirrors for a pad on the near side (turned by pi), so rank 2 stays on the viewer's left", () => {
  const south: LobbyZone = { ...zone, center: [zone.center[0], 7] };
  const spots = podiumSpots(south);
  const two = spots.find((s) => s.rank === 2);
  const one = spots.find((s) => s.rank === 1);
  // Viewer at −z looking towards +z: their right is −x, so their left is +x.
  expect((two?.x ?? 0) > (one?.x ?? 0)).toBe(true);
  expect(one?.yaw).toBeCloseTo(Math.PI);
});

const fig = (rank: 1 | 2 | 3, userId: string): PodiumFigure => ({
  userId,
  name: userId,
  rank,
  look: DEFAULT_LOOK,
  score: "1 Elo",
});

it("rebuilds a figure only when its user or look changes", () => {
  const p = createPodium(zone, "low");
  p.setFigures([fig(1, "a"), fig(2, "b")]);
  const first = p.root.children[0];
  p.setFigures([fig(1, "a"), fig(2, "b"), fig(3, "c")]);
  expect(p.root.children).toHaveLength(3);
  expect(p.root.children[0]).toBe(first);
  p.setFigures([fig(1, "z"), fig(2, "b")]);
  expect(p.root.children).toHaveLength(2);
  expect(p.root.children).not.toContain(first);
  expect(p.anchor(0)?.y).toBeGreaterThan(2.5);
  p.update(0.1);
  p.dispose();
  expect(p.root.children).toHaveLength(0);
});
