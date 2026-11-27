import { expect, it, vi } from "vitest";
import { DEFAULT_LOOK } from "../avatar";
import { fakes } from "../models/fake-character";
import { LOBBY_ZONES, type LobbyZone } from "../zones";
import { createPodium, podiumSpots, type PodiumFigure } from "./podium";
import { PAD_HEIGHT } from "./props";

vi.mock("../models/character-model", () => import("../models/fake-character"));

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

it("picks the nearest figure and is not fooled by shadows or things in front", async () => {
  const { BoxGeometry, Mesh, MeshBasicMaterial, PerspectiveCamera, Raycaster, Scene, Vector3 } =
    await import("three");
  const p = createPodium(zone, "low");
  p.setFigures([fig(1, "a")]);
  const scene = new Scene();
  scene.add(p.root);
  const spot = podiumSpots(zone).find((s) => s.rank === 1);
  if (!spot) throw new Error("spot");
  const camera = new PerspectiveCamera(45, 1, 0.1, 100);
  // The viewer stands in front of the podium (+z), looking at the figure's chest.
  camera.position.set(spot.x, spot.y + 1.2, spot.z + 8);
  camera.lookAt(new Vector3(spot.x, spot.y + 1.2, spot.z));
  camera.updateMatrixWorld();
  p.root.updateMatrixWorld(true);
  const ray = () => {
    const r = new Raycaster();
    r.setFromCamera({ x: 0, y: 0 } as never, camera);
    return r;
  };
  expect(p.pick(ray(), scene)).toBe(0);

  // A column in front of the figure hides it.
  const wall = new Mesh(new BoxGeometry(2, 4, 0.2), new MeshBasicMaterial());
  wall.position.set(spot.x, spot.y + 1.2, spot.z + 4);
  scene.add(wall);
  scene.userData.occluders = [wall];
  wall.updateMatrixWorld(true);
  expect(p.pick(ray(), scene)).toBe(-1);
  scene.remove(wall);
  scene.userData.occluders = [];

  // Aiming at the ground beside the feet only meets the blob shadow: no pick.
  const low = new PerspectiveCamera(45, 1, 0.1, 100);
  low.position.set(spot.x + 0.45, spot.y + 4, spot.z + 3);
  low.lookAt(new Vector3(spot.x + 0.45, spot.y + 0.02, spot.z));
  low.updateMatrixWorld();
  const r2 = new Raycaster();
  r2.setFromCamera({ x: 0, y: 0 } as never, low);
  expect(p.pick(r2, scene)).toBe(-1);
  p.dispose();
});

it("makes figures with the figure role and quality given", () => {
  fakes.length = 0;
  const p = createPodium(zone, "low");
  p.setFigures([fig(1, "a")]);
  expect(fakes[0]?.opts).toMatchObject({ role: "figure", quality: "low" });
  p.dispose();
});

it("has only the champion celebrate: cheer twice, then dance, then settle", async () => {
  fakes.length = 0;
  const p = createPodium(zone, "high");
  p.setFigures([fig(1, "a"), fig(2, "b")]);
  await Promise.all(fakes.map((f) => f.ready));
  const [champ, second] = fakes;
  const cheerAt: number[] = [];
  let t = 0;
  for (let i = 0; i < 60 * 80; i++) {
    t += 1 / 30;
    p.update(1 / 30);
    if ((champ?.updates.at(-1)?.pose?.cheer ?? 0) > 0.99 && !cheerAt.some((c) => t - c < 3))
      cheerAt.push(t);
  }
  expect(cheerAt.length).toBeGreaterThanOrEqual(4);
  const dances = champ?.plays.filter((x) => x.name === "dance") ?? [];
  expect(dances.length).toBeGreaterThanOrEqual(2);
  expect(dances.every((d) => d.once === false)).toBe(true);
  // Every dance is ended with play("idle").
  const calls = champ?.plays.map((x) => x.name) ?? [];
  expect(calls.filter((n) => n === "idle").length).toBeGreaterThanOrEqual(dances.length - 1);
  expect(second?.plays).toHaveLength(0);
  expect(second?.updates.every((u) => (u.pose?.cheer ?? 0) === 0)).toBe(true);
  p.dispose();
});
