import {
  BoxGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
} from "three";
import { type EnvAssets, type Placement, KIT_MATERIALS, placementMatrix } from "./env-assets";

/** Materials per piece for the pieces whose materials matter to the tests; others get marble. */
const MATERIALS: Record<string, string[]> = {
  Kit_Carpet: ["M_Velvet", "M_Gold"],
  Prop_Banner_1_Cloth: ["MP_Banner", "MP_Metal"],
  Prop_Banner_2_Cloth: ["MP_Banner", "MP_Metal"],
  Kit_SignFrame: ["M_Gold", "M_Screen"],
  Kit_ScreenFrame: ["M_Wood", "M_Gold", "M_Screen"],
  Kit_PortalGate: ["M_Gold", "M_Veil"],
};

/** An `EnvAssets` with box geometry instead of the glTF files, for jsdom tests. */
export function fakeAssets(): EnvAssets & { disposed: boolean } {
  const library = new Map<string, MeshStandardMaterial>();
  const mat = (name: string) => {
    let m = library.get(name);
    if (!m) {
      m = new MeshStandardMaterial({ name });
      library.set(name, m);
    }
    return m;
  };
  const meshes = (name: string): Mesh[] =>
    (MATERIALS[name] ?? ["M_Marble"]).map((m) => new Mesh(new BoxGeometry(1, 1, 1), mat(m)));
  const fake = {
    disposed: false,
    kitNames: [],
    propNames: [],
    piece(name: string): Object3D {
      const g = new Group();
      g.name = name;
      g.add(...meshes(name));
      return g;
    },
    instances(name: string, at: readonly Placement[]) {
      const g = new Group();
      g.name = `${name}×${at.length}`;
      for (const m of meshes(name)) {
        const im = new InstancedMesh(m.geometry, m.material, at.length);
        at.forEach((p, i) => im.setMatrixAt(i, placementMatrix(p, new Matrix4())));
        g.add(im);
      }
      return g;
    },
    material: (name: (typeof KIT_MATERIALS)[number]) => mat(name),
    tinted(name: (typeof KIT_MATERIALS)[number], color: number | string) {
      const m = mat(name).clone();
      m.color.set(color);
      return m;
    },
    dispose() {
      fake.disposed = true;
    },
  };
  return fake as EnvAssets & { disposed: boolean };
}
