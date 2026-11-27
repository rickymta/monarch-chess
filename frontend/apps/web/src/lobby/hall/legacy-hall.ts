import {
  BoxGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  RepeatWrapping,
  RingGeometry,
  SRGBColorSpace,
  type BufferGeometry,
  type Material,
  type Scene,
  type Texture,
} from "three";
import { HALL, type LobbyZone } from "../zones";
import type { Obstacle } from "./controls";
import { COLUMN_RADIUS, COLUMN_SPOTS, STATUE, STATUE_BLOCK_RADIUS } from "./layout";
import { buildProp, PAD_HEIGHT } from "./props";

/**
 * The procedural hall (flat-shaded boxes, canvas floor): what the hall shows when the environment
 * kit cannot be loaded, so it is never empty. Everything is registered in `track` to be freed by
 * the caller.
 */

export interface LegacyTrack {
  geo<G extends BufferGeometry>(g: G): G;
  mat<M extends Material>(m: M): M;
  tex(t: Texture): void;
}

export interface LegacyHall {
  obstacles: Obstacle[];
  dispose(): void;
  /** Height of the statue plinth's top. */
  statueY: number;
}

function lighten(hex: number, k: number): number {
  return new Color(hex).lerp(new Color(0xffffff), k).getHex();
}

function floorTexture(): CanvasTexture {
  const size = 512;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  if (g) {
    const half = size / 2;
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 2; x++) {
        g.fillStyle = (x + y) % 2 === 0 ? "#16282a" : "#112022";
        g.fillRect(x * half, y * half, half, half);
      }
    }
    g.strokeStyle = "#23403f";
    g.lineWidth = 3;
    g.strokeRect(1.5, 1.5, half - 3, half - 3);
    g.strokeRect(half + 1.5, half + 1.5, half - 3, half - 3);
    g.strokeStyle = "#1c3535";
    g.lineWidth = 2;
    g.strokeRect(half + 1.5, 1.5, half - 3, half - 3);
    g.strokeRect(1.5, half + 1.5, half - 3, half - 3);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.repeat.set((HALL.halfWidth * 2) / 4, (HALL.halfDepth * 2) / 4);
  t.anisotropy = 4;
  return t;
}

export function buildLegacyHall(
  parent: Scene,
  zones: readonly LobbyZone[],
  high: boolean,
  { geo, mat, tex }: LegacyTrack,
): LegacyHall {
  const obstacles: Obstacle[] = [];
  // Everything sits in one group, so an upgrade to the kit can remove the fallback in one go.
  const scene = new Group();
  scene.name = "hall-legacy";
  parent.add(scene);
  const floorTex = floorTexture();
  tex(floorTex);
  const floor = new Mesh(
    geo(new PlaneGeometry(HALL.halfWidth * 2, HALL.halfDepth * 2)),
    mat(new MeshStandardMaterial({ map: floorTex, roughness: 0.55, metalness: 0.12 })),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = high;
  scene.add(floor);

  const inlay = mat(new MeshBasicMaterial({ color: 0xb8924a, transparent: true, opacity: 0.55 }));
  const ring = new Mesh(geo(new RingGeometry(3.3, 3.45, 64)), inlay);
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(STATUE.x, 0.015, STATUE.z);
  scene.add(ring);
  const borderLong = geo(new PlaneGeometry(HALL.halfWidth * 2 - 2, 0.12));
  const borderShort = geo(new PlaneGeometry(0.12, HALL.halfDepth * 2 - 2));
  for (const [g, x, z] of [
    [borderLong, 0, -(HALL.halfDepth - 1)],
    [borderLong, 0, HALL.halfDepth - 1],
    [borderShort, -(HALL.halfWidth - 1), 0],
    [borderShort, HALL.halfWidth - 1, 0],
  ] as const) {
    const m = new Mesh(g, inlay);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.015, z);
    scene.add(m);
  }

  const railMat = mat(new MeshStandardMaterial({ color: 0x1b2c2d, roughness: 0.8 }));
  const railCap = mat(new MeshBasicMaterial({ color: 0xb8924a }));
  const railX = geo(new BoxGeometry(0.3, 0.7, HALL.halfDepth * 2 + 0.6));
  const railZ = geo(new BoxGeometry(HALL.halfWidth * 2 + 0.6, 0.7, 0.3));
  const capX = geo(new BoxGeometry(0.32, 0.05, HALL.halfDepth * 2 + 0.6));
  const capZ = geo(new BoxGeometry(HALL.halfWidth * 2 + 0.6, 0.05, 0.32));
  for (const s of [-1, 1]) {
    const rx = new Mesh(railX, railMat);
    rx.position.set(s * (HALL.halfWidth + 0.15), 0.35, 0);
    const cx = new Mesh(capX, railCap);
    cx.position.set(s * (HALL.halfWidth + 0.15), 0.72, 0);
    const rz = new Mesh(railZ, railMat);
    rz.position.set(0, 0.35, s * (HALL.halfDepth + 0.15));
    const cz = new Mesh(capZ, railCap);
    cz.position.set(0, 0.72, s * (HALL.halfDepth + 0.15));
    scene.add(rx, cx, rz, cz);
  }

  const colMat = mat(
    new MeshStandardMaterial({ color: 0x2a3b3c, roughness: 0.7, flatShading: true }),
  );
  const colShaft = geo(new CylinderGeometry(0.42, 0.5, 5.2, 10));
  const colBase = geo(new BoxGeometry(1.5, 0.35, 1.5));
  const colTop = geo(new BoxGeometry(1.4, 0.3, 1.4));
  for (const [x, z] of COLUMN_SPOTS) {
    const g = new Group();
    const shaft = new Mesh(colShaft, colMat);
    shaft.position.y = 2.95;
    const base = new Mesh(colBase, colMat);
    base.position.y = 0.175;
    const top = new Mesh(colTop, colMat);
    top.position.y = 5.7;
    shaft.castShadow = high;
    g.add(shaft, base, top);
    g.position.set(x, 0, z);
    scene.add(g);
    obstacles.push({ x, z, r: COLUMN_RADIUS });
  }

  const props: { dispose(): void }[] = [];
  const centreDisc = geo(new CircleGeometry(1.05, 28));
  for (const zone of zones) {
    const [cx, cz] = zone.center;
    const [w, d] = zone.size;
    const pad = new Mesh(
      geo(new BoxGeometry(w, PAD_HEIGHT, d)),
      mat(new MeshStandardMaterial({ color: zone.color, roughness: 0.6, metalness: 0.08 })),
    );
    pad.position.set(cx, PAD_HEIGHT / 2, cz);
    pad.receiveShadow = high;
    scene.add(pad);
    const edge = mat(new MeshBasicMaterial({ color: lighten(zone.color, 0.45) }));
    const strips: [number, number, number, number][] = [
      [w, 0.14, cx, cz - d / 2 + 0.07],
      [w, 0.14, cx, cz + d / 2 - 0.07],
      [0.14, d, cx - w / 2 + 0.07, cz],
      [0.14, d, cx + w / 2 - 0.07, cz],
    ];
    for (const [sw, sd, x, z] of strips) {
      const s = new Mesh(geo(new PlaneGeometry(sw, sd)), edge);
      s.rotation.x = -Math.PI / 2;
      s.position.set(x, PAD_HEIGHT + 0.01, z);
      scene.add(s);
    }
    const disc = new Mesh(
      centreDisc,
      mat(
        new MeshBasicMaterial({
          color: lighten(zone.color, 0.5),
          transparent: true,
          opacity: 0.28,
        }),
      ),
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(cx, PAD_HEIGHT + 0.012, cz);
    scene.add(disc);

    const prop = buildProp(zone.prop, zone);
    prop.group.traverse((o) => {
      (o as Mesh).castShadow = high && (o as Mesh).castShadow;
    });
    scene.add(prop.group);
    obstacles.push(...prop.obstacles);
    props.push(prop);
  }

  const plinth = new Mesh(
    geo(new CylinderGeometry(1.0, 1.2, 0.7, 20)),
    mat(new MeshStandardMaterial({ color: 0x2c3a3b, roughness: 0.5, metalness: 0.2 })),
  );
  plinth.position.set(STATUE.x, 0.35, STATUE.z);
  plinth.castShadow = high;
  plinth.receiveShadow = high;
  const plinthTop = new Mesh(
    geo(new CylinderGeometry(1.05, 1.05, 0.08, 20)),
    mat(new MeshStandardMaterial({ color: 0xb8924a, roughness: 0.35, metalness: 0.6 })),
  );
  plinthTop.position.set(STATUE.x, 0.74, STATUE.z);
  scene.add(plinth, plinthTop);
  obstacles.push({ x: STATUE.x, z: STATUE.z, r: STATUE_BLOCK_RADIUS });

  return {
    obstacles,
    dispose: () => {
      props.forEach((p) => p.dispose());
      scene.removeFromParent();
    },
    statueY: 0.78,
  };
}
