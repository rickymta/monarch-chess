import { describe, expect, it } from "vitest";
import { type Camera, type InstancedMesh } from "three";
import { LOBBY_ZONES, type LobbyZone } from "../zones";
import { doorSpot } from "../scenes/door";
import { buildHallEnv, tileGeometry } from "./hall-env";
import { instantiateItems, TINTABLE, type DressItem } from "./zone-dressing";
import { fakeAssets } from "./test-assets";
import { Group } from "three";

const ZONES: readonly LobbyZone[] = LOBBY_ZONES;
const cam = (x: number, y: number, z: number) => ({ position: { x, y, z } }) as unknown as Camera;

function instancesOf(root: Group, namePrefix: string): InstancedMesh[] {
  const out: InstancedMesh[] = [];
  root.traverse((o) => {
    if ((o as InstancedMesh).isInstancedMesh && o.parent?.name.startsWith(namePrefix)) {
      out.push(o as InstancedMesh);
    }
  });
  return out;
}
const collapsed = (im: InstancedMesh, i: number) => im.instanceMatrix.array[i * 16] === 0;

describe("buildHallEnv", () => {
  it("blocks the columns, the statue and the zone props", () => {
    const env = buildHallEnv(fakeAssets(), ZONES, "high");
    expect(env.obstacles.length).toBeGreaterThan(10 + 1 + ZONES.length);
    expect(env.statueY).toBeCloseTo(0.75);
    env.dispose();
  });

  it("cuts away a wall run only while the camera is beyond (or at) that side", () => {
    const env = buildHallEnv(fakeAssets(), ZONES, "high");
    const walls = instancesOf(env.root, "Kit_Wall4")[0] as InstancedMesh;
    // The north run comes first in the shared buffer.
    expect(collapsed(walls, 0)).toBe(false);
    expect(env.update(cam(3, 9, 2))).toBe(false);
    expect(env.update(cam(0, 9, -25))).toBe(true);
    expect(collapsed(walls, 0)).toBe(true);
    expect(collapsed(walls, walls.count - 1)).toBe(false);
    expect(env.update(cam(0, 9, -25))).toBe(false);
    expect(env.update(cam(3, 9, 2))).toBe(true);
    expect(collapsed(walls, 0)).toBe(false);
    env.dispose();
  });

  it("hides a gateway only when it stands between the camera and the player", () => {
    const env = buildHallEnv(fakeAssets(), ZONES, "high");
    const z = ZONES.find((x) => x.id === "phong-thay-do") as LobbyZone;
    const door = doorSpot(z);
    expect(env.gateVisible(z.id)).toBe(true);
    // Camera beyond the door, the player on the other side of it.
    env.update(cam(door.x, 8, door.z + 6), { x: door.x, z: door.z - 5 });
    expect(env.gateVisible(z.id)).toBe(false);
    // Camera looking from the side: the arch is no longer on the line of sight.
    env.update(cam(door.x + 12, 8, door.z), { x: door.x, z: door.z - 8 });
    expect(env.gateVisible(z.id)).toBe(true);
    // Interior zones only: the open zone has no gateway.
    expect(env.gateVisible("bang-xep-hang")).toBe(false);
    env.dispose();
  });

  it("hides a column that stands in front of the player", () => {
    const env = buildHallEnv(fakeAssets(), ZONES, "high");
    const cols = instancesOf(env.root, "Kit_Column")[0] as InstancedMesh;
    env.update(cam(-17.8, 8, 8), { x: -17.8, z: -8 });
    // The column at (-17.8, 0) is on that line.
    const idx = [-12, 0, 12].indexOf(0) * 2;
    expect([collapsed(cols, idx), collapsed(cols, idx + 1)].some(Boolean)).toBe(true);
    env.update(cam(0, 8, 8), { x: 0, z: 0 });
    for (let i = 0; i < cols.count; i++) expect(collapsed(cols, i)).toBe(false);
    env.dispose();
  });

  it("frees everything it made", () => {
    const parent = new Group();
    const env = buildHallEnv(fakeAssets(), ZONES, "low");
    parent.add(env.root);
    env.dispose();
    expect(parent.children).toHaveLength(0);
  });
});

describe("tileGeometry", () => {
  it("builds one quad per tile with vertex colours and a second UV set", () => {
    const g = tileGeometry(
      [
        { x: 0, z: 0 },
        { x: 2, z: 0 },
      ],
      1.96,
      1,
    );
    expect(g.getAttribute("position").count).toBe(8);
    expect(g.getAttribute("color").count).toBe(8);
    expect(g.getAttribute("uv1").count).toBe(8);
    expect(g.index?.count).toBe(12);
  });
});

describe("instantiateItems tint and visibility", () => {
  const carpet = (tint?: number): DressItem => ({ piece: "Kit_Carpet", at: { x: 0, z: 0 }, tint });
  const banner: DressItem = { piece: "Prop_Banner_1_Cloth", at: { x: 1, z: 1 }, tint: 0x336699 };

  it("applies the zone colour only to velvet and banner cloth", () => {
    const into = new Group();
    instantiateItems(fakeAssets(), [carpet(0xaa0000), carpet(), banner], into);
    const byMat = (n: string) =>
      instancesOf(into, "").find((im) => (im.material as { name: string }).name === n);
    expect(byMat("M_Velvet")?.instanceColor).not.toBeNull();
    expect(byMat("M_Gold")?.instanceColor).toBeNull();
    expect(byMat("MP_Banner")?.instanceColor).not.toBeNull();
    expect(byMat("MP_Metal")?.instanceColor).toBeNull();
    expect(TINTABLE.has("M_Gold")).toBe(false);
  });

  it("collapses and restores one item without touching its neighbours", () => {
    const into = new Group();
    const a = carpet(0xaa0000);
    const b = carpet(0x00aa00);
    const inst = instantiateItems(fakeAssets(), [a, b], into);
    const im = instancesOf(into, "")[0] as InstancedMesh;
    inst.setVisible(a, false);
    expect(collapsed(im, 0)).toBe(true);
    expect(collapsed(im, 1)).toBe(false);
    inst.setVisible(a, true);
    expect(collapsed(im, 0)).toBe(false);
  });
});
