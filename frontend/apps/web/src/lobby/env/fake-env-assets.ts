import {
  BoxGeometry,
  Color,
  Group,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  type Object3D,
} from "three";
import { placementMatrix, type EnvAssets, type KitMaterial, type Placement } from "./env-assets";

/**
 * Test double for `EnvAssets` (jsdom cannot fetch glTF files): every piece is a box of the kit's
 * documented size, and `Kit_ScreenFrame` carries a 10 x 5.6 `M_Screen` panel centred 3.1 m above its
 * base, like the real one.
 */

const SIZES: Record<string, [number, number, number]> = {
  Kit_Wall4: [4, 6, 0.31],
  Kit_Pilaster: [0.7, 6, 0.25],
  Kit_Carpet: [1, 0.012, 1],
  Kit_PortalGate: [2, 3.2, 0.3],
  Kit_ChessTable: [1.2, 0.75, 1.2],
  Kit_Mirror: [1, 2, 0.56],
  Kit_Wardrobe: [1.64, 2.6, 0.62],
  Kit_Planter: [0.66, 0.7, 0.66],
};

export function fakeEnvAssets(): EnvAssets & { disposed: boolean; tintedMade: number } {
  const mats = new Map<string, MeshStandardMaterial>();
  const material = (name: KitMaterial) => {
    let m = mats.get(name);
    if (!m) {
      m = new MeshStandardMaterial();
      m.name = name;
      mats.set(name, m);
    }
    return m;
  };
  /** Real pieces have 2-3 primitives (one per material): so do the fakes. */
  const PRIMS: Record<string, string[]> = {
    Kit_Wall4: ["M_Wood", "M_Plaster", "M_Gold"],
    Kit_PortalGate: ["M_Gold", "M_Veil"],
    Prop_Banner_1_Cloth: ["MP_Banner", "MP_Banner"],
  };
  const prims = (name: string): Mesh[] =>
    (PRIMS[name] ?? ["M_Plaster", "M_Gold"]).map((mat, i) => {
      const [w, h, d] = SIZES[name] ?? [1, 1, 1];
      const geo = new BoxGeometry(w, h, d);
      geo.translate(0, h / 2, 0);
      const m = new Mesh(
        geo,
        mat === "MP_Banner" ? bannerMaterial(i) : material(mat as KitMaterial),
      );
      m.name = `${name}_${i}`;
      return m;
    });
  const banners: MeshStandardMaterial[] = [];
  const bannerMaterial = (i: number) => {
    let m = banners[i];
    if (!m) {
      m = new MeshStandardMaterial();
      m.name = "MP_Banner";
      banners[i] = m;
    }
    return m;
  };
  const self = {
    disposed: false,
    tintedMade: 0,
    kitNames: Object.keys(SIZES),
    propNames: [] as string[],
    piece(name: string): Object3D {
      const g = new Group();
      g.name = name;
      if (name === "Kit_ScreenFrame") {
        const frame = new Mesh(new BoxGeometry(10.6, 6.2, 0.38), material("M_Gold"));
        frame.position.set(0, 3.1, 0.04);
        const panel = new Mesh(new PlaneGeometry(10, 5.6), material("M_Screen"));
        panel.position.set(0, 3.1, 0.2);
        g.add(frame, panel);
      } else g.add(...prims(name));
      return g;
    },
    instances(name: string, at: readonly Placement[]) {
      const g = new Group();
      g.name = `${name}×${at.length}`;
      for (const src of prims(name)) {
        const im = new InstancedMesh(src.geometry, src.material, at.length);
        at.forEach((p, i) => im.setMatrixAt(i, placementMatrix(p)));
        g.add(im);
      }
      return g;
    },
    material,
    tinted(name: KitMaterial, color: number | string) {
      self.tintedMade++;
      const m = material(name).clone();
      m.color = new Color(color);
      return m;
    },
    dispose() {
      self.disposed = true;
    },
  };
  return self as EnvAssets & { disposed: boolean; tintedMade: number };
}
