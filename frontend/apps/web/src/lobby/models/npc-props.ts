import {
  CatmullRomCurve3,
  CylinderGeometry,
  Euler,
  LatheGeometry,
  DataTexture,
  LinearFilter,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  RGBAFormat,
  SRGBColorSpace,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  type BufferGeometry,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { CharacterParts } from "./character-model";
import type { PropId } from "./npc-presets";

/**
 * Props the staff NPCs wear or hold (headset, tablet, whistle, ...), built as small meshes and
 * parented to the character's rig anchors (`Character.parts()`). Anchor axes in bind pose match
 * the character root (+Y up, +Z forward, character's left = +X) with the origin at the joint;
 * sizes are in metres for a ~1.76 m character. Pieces that share an anchor and a material are
 * merged, so a role costs one draw call per (anchor, material) pair: at most four.
 */

type Anchor = "head" | "upper" | "handL" | "handR";
type MatKey = "dark" | "gold" | "screen" | "tape" | "red" | "gift" | "steel" | "navy";

interface Piece {
  anchor: Anchor;
  mat: MatKey;
  geo: BufferGeometry;
}

interface MatSpec {
  color: number;
  roughness: number;
  metalness: number;
  emissive?: number;
  emissiveIntensity?: number;
}

const MATS: Record<MatKey, MatSpec> = {
  dark: { color: 0x1a1c21, roughness: 0.5, metalness: 0 },
  navy: { color: 0x1c2233, roughness: 0.6, metalness: 0 },
  // No environment map in the hall: full metalness would render black, so metals stay partial.
  gold: {
    color: 0xe8b94a,
    roughness: 0.32,
    metalness: 0.55,
    emissive: 0x3a2a08,
    emissiveIntensity: 1,
  },
  steel: {
    color: 0xc9cfd6,
    roughness: 0.4,
    metalness: 0.5,
    emissive: 0x20242a,
    emissiveIntensity: 1,
  },
  // Colour and glow both come from the UI texture (`screenTexture`).
  screen: {
    color: 0xffffff,
    roughness: 0.25,
    metalness: 0,
    emissive: 0xffffff,
    emissiveIntensity: 0.65,
  },
  tape: { color: 0xf2c94c, roughness: 0.55, metalness: 0 },
  red: { color: 0xc0392b, roughness: 0.85, metalness: 0 },
  gift: { color: 0xd85b7a, roughness: 0.5, metalness: 0 },
};

// ---- Geometry helpers ----------------------------------------------------------------------

const tmpM = new Matrix4();
const tmpQ = new Quaternion();
const tmpE = new Euler();
const ONE = new Vector3(1, 1, 1);

/** Moves, turns (Euler XYZ, radians) and scales `geo` in place. */
function put(
  geo: BufferGeometry,
  at: readonly [number, number, number],
  rot: readonly [number, number, number] = [0, 0, 0],
  scale: readonly [number, number, number] = [1, 1, 1],
): BufferGeometry {
  tmpQ.setFromEuler(tmpE.set(rot[0], rot[1], rot[2]));
  tmpM.compose(
    new Vector3(at[0], at[1], at[2]),
    tmpQ,
    ONE.clone().set(scale[0], scale[1], scale[2]),
  );
  geo.applyMatrix4(tmpM);
  return geo;
}

const v3 = (p: readonly [number, number, number]) => new Vector3(p[0], p[1], p[2]);

function tube(
  points: ReadonlyArray<readonly [number, number, number]>,
  radius: number,
  opts: { closed?: boolean; segments?: number } = {},
): BufferGeometry {
  const curve = new CatmullRomCurve3(points.map(v3), opts.closed ?? false, "catmullrom", 0.5);
  return new TubeGeometry(curve, opts.segments ?? 32, radius, 8, opts.closed ?? false);
}

/** Merges geometries; RoundedBoxGeometry is not indexed, so everything is made non-indexed. */
const merge = (geos: readonly BufferGeometry[]): BufferGeometry => {
  const flat = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  const out = mergeGeometries(flat);
  if (!out) throw new Error("npc-props: incompatible geometries");
  flat.forEach((g, i) => g !== geos[i] && g.dispose());
  return out;
};

/** Rounded box, edge radius `r`. */
const rbox = (w: number, h: number, d: number, r: number) => new RoundedBoxGeometry(w, h, d, 3, r);

/** Solid of revolution about +Y from (radius, y) pairs. */
const lathe = (profile: ReadonlyArray<readonly [number, number]>, segments = 20) =>
  new LatheGeometry(
    profile.map(([r, y]) => new Vector2(r, y)),
    segments,
  );

const HALF_PI = Math.PI / 2;

// ---- Prop designs --------------------------------------------------------------------------

type Build = () => Piece[];

/** Headset: band over the head, an ear cup on the left, a mic boom to the mouth. */
const headset: Build = () => {
  const arc: Array<[number, number, number]> = [];
  for (let i = 0; i <= 12; i++) {
    const a = (i / 12) * Math.PI;
    arc.push([Math.cos(a) * 0.088, 0.1 + Math.sin(a) * 0.135, -0.005]);
  }
  const band = tube(arc, 0.005, { segments: 40 });
  const cupL = put(
    lathe([
      [0, 0],
      [0.026, 0],
      [0.03, 0.006],
      [0.03, 0.016],
      [0.022, 0.022],
      [0, 0.022],
    ]),
    [0.086, 0.088, -0.005],
    [0, 0, -HALF_PI],
  );
  const cupR = put(
    lathe([
      [0, 0],
      [0.02, 0],
      [0.024, 0.006],
      [0.024, 0.014],
      [0.016, 0.018],
      [0, 0.018],
    ]),
    [-0.086, 0.088, -0.005],
    [0, 0, HALF_PI],
  );
  const boom = tube(
    [
      [0.09, 0.076, 0.0],
      [0.088, 0.04, 0.045],
      [0.07, 0.018, 0.085],
      [0.035, 0.012, 0.105],
    ],
    0.0035,
  );
  const bud = put(new SphereGeometry(0.0085, 10, 8), [0.032, 0.012, 0.106]);
  return [{ anchor: "head", mat: "dark", geo: merge([band, cupL, cupR, boom, bud]) }];
};

/** Tablet held in the left hand; glowing screen on the face that looks at the viewer. */
const tablet: Build = () => {
  const body = put(rbox(0.15, 0.21, 0.01, 0.005), [0, 0, 0]);
  const screen = put(rbox(0.136, 0.196, 0.004, 0.002), [0, 0, 0.0045]);
  return [
    { anchor: "handL", mat: "dark", geo: body },
    { anchor: "handL", mat: "screen", geo: screen },
  ];
};

/** Referee's flat cap with a short peak and a gold badge. */
const cap: Build = () => {
  const crown = lathe([
    [0, 0.222],
    [0.1, 0.222],
    [0.108, 0.216],
    [0.102, 0.19],
    [0.094, 0.15],
    [0.09, 0.138],
    [0.082, 0.138],
    [0.0, 0.205],
  ]);
  const peak = put(rbox(0.13, 0.006, 0.065, 0.003), [0, 0.145, 0.105], [0.28, 0, 0]);
  const badge = put(new SphereGeometry(0.011, 10, 8), [0, 0.178, 0.098], [0, 0, 0], [1, 1, 0.35]);
  return [
    { anchor: "head", mat: "navy", geo: merge([crown, peak]) },
    { anchor: "head", mat: "gold", geo: badge },
  ];
};

/** Whistle on a black lanyard, resting on the chest. */
const whistle: Build = () => {
  const lanyard = tube(
    [
      [0, 0.19, -0.06],
      [-0.075, 0.175, -0.02],
      [-0.075, 0.12, 0.085],
      [-0.03, 0.05, 0.125],
      [0, 0.032, 0.128],
      [0.03, 0.05, 0.125],
      [0.075, 0.12, 0.085],
      [0.075, 0.175, -0.02],
    ],
    0.0035,
    { closed: true, segments: 60 },
  );
  const barrel = put(
    lathe(
      [
        [0, 0],
        [0.011, 0],
        [0.012, 0.012],
        [0.012, 0.03],
        [0.009, 0.034],
        [0, 0.034],
      ],
      14,
    ),
    [0, 0.026, 0.125],
    [HALF_PI, 0, 0],
  );
  const chamber = put(
    new SphereGeometry(0.013, 12, 10),
    [0, 0.024, 0.145],
    [0, 0, 0],
    [1, 0.85, 1],
  );
  const ring = put(new TorusGeometry(0.006, 0.0018, 6, 12), [0, 0.04, 0.132]);
  return [
    { anchor: "upper", mat: "dark", geo: lanyard },
    { anchor: "upper", mat: "gold", geo: merge([barrel, chamber, ring]) },
  ];
};

/** Handheld microphone in the left hand: grip along local +Y of the hand anchor. */
const microphone: Build = () => {
  const handle = lathe(
    [
      [0, -0.06],
      [0.011, -0.06],
      [0.013, -0.05],
      [0.015, 0.0],
      [0.016, 0.04],
      [0, 0.04],
    ],
    16,
  );
  const grille = put(new SphereGeometry(0.03, 16, 12), [0, 0.062, 0]);
  const collar = put(
    lathe(
      [
        [0.017, 0],
        [0.026, 0.008],
        [0.026, 0.014],
        [0.017, 0.014],
      ],
      16,
    ),
    [0, 0.036, 0],
  );
  return [
    { anchor: "handL", mat: "dark", geo: merge([handle, collar]) },
    { anchor: "handL", mat: "steel", geo: grille },
  ];
};

/** Gift box with a gold ribbon and bow, held in the left hand. */
const giftbox: Build = () => {
  const box = rbox(0.12, 0.09, 0.12, 0.008);
  const ribbon = merge([
    put(rbox(0.022, 0.094, 0.124, 0.003), [0, 0, 0]),
    put(rbox(0.124, 0.094, 0.022, 0.003), [0, 0, 0]),
  ]);
  const loop = (s: number) =>
    put(new TorusGeometry(0.022, 0.006, 8, 16), [s * 0.022, 0.056, 0], [0, 0, 0], [1, 1.35, 1]);
  const knot = put(new SphereGeometry(0.011, 10, 8), [0, 0.049, 0]);
  const bow = merge([loop(-1), loop(1), knot]);
  return [
    { anchor: "handL", mat: "gift", geo: box },
    { anchor: "handL", mat: "gold", geo: merge([ribbon, bow]) },
  ];
};

/** Yellow tape measure round the neck, hanging down the chest. */
const tape: Build = () => {
  const half: Array<[number, number, number]> = [
    [0.058, -0.14, 0.122],
    [0.064, -0.02, 0.128],
    [0.082, 0.1, 0.11],
    [0.1, 0.19, 0.05],
    [0.102, 0.225, -0.02],
    [0.06, 0.24, -0.085],
  ];
  const pts: Array<[number, number, number]> = [
    ...half,
    [0, 0.245, -0.1],
    ...half.map(([x, y, z]) => [-x, y, z] as [number, number, number]).reverse(),
  ];
  return [{ anchor: "upper", mat: "tape", geo: tube(pts, 0.0075, { segments: 96 }) }];
};

/** Round wire glasses. */
const glasses: Build = () => {
  const parts: BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    parts.push(put(new TorusGeometry(0.026, 0.0028, 8, 24), [s * 0.036, 0.105, 0.092]));
    parts.push(
      tube(
        [
          [s * 0.062, 0.108, 0.088],
          [s * 0.076, 0.108, 0.04],
          [s * 0.078, 0.1, -0.01],
        ],
        0.0022,
        { segments: 12 },
      ),
    );
  }
  parts.push(
    tube(
      [
        [-0.01, 0.112, 0.095],
        [0, 0.116, 0.098],
        [0.01, 0.112, 0.095],
      ],
      0.0022,
      { segments: 6 },
    ),
  );
  return [{ anchor: "head", mat: "dark", geo: merge(parts) }];
};

/** Red pincushion strapped to the right wrist, with a few pins. */
const pincushion: Build = () => {
  const cushion = put(
    new SphereGeometry(0.03, 14, 10),
    [0, 0.04, 0.0],
    [0, 0, 0],
    [1.1, 0.65, 1.1],
  );
  const parts: BufferGeometry[] = [
    // Strap round the wrist (axis along the forearm, which is X in bind pose).
    put(new TorusGeometry(0.034, 0.008, 6, 20), [0.03, 0, 0], [0, HALF_PI, 0]),
  ];
  for (const [x, z] of [
    [-0.01, 0.01],
    [0.008, -0.012],
    [0.018, 0.014],
  ] as const) {
    parts.push(put(new CylinderGeometry(0.0013, 0.0013, 0.036, 5), [x, 0.07, z]));
    parts.push(put(new SphereGeometry(0.0038, 6, 5), [x, 0.09, z]));
  }
  return [
    { anchor: "handR", mat: "red", geo: merge([cushion, parts[0]!]) },
    { anchor: "handR", mat: "steel", geo: merge(parts.slice(1)) },
  ];
};

const BUILDS: Record<PropId, Build> = {
  headset,
  tablet,
  cap,
  whistle,
  microphone,
  giftbox,
  tape,
  glasses,
  pincushion,
};

// ---- Placement of the pieces (anchor-local; tuned in the model viewer) ---------------------

/** Where a held prop sits relative to its hand anchor, and how it is turned. */
const HELD: Partial<
  Record<PropId, { at: [number, number, number]; rot: [number, number, number]; tilt?: number }>
> = {
  // Hold pose, left hand: local +X points forward, +Y to the character's left, +Z up.
  tablet: { at: [0.06, 0, 0.13], rot: [0, HALF_PI, HALF_PI], tilt: -0.35 },
  microphone: { at: [0.05, 0, 0.0], rot: [HALF_PI, 0, 0], tilt: 0 },
  giftbox: { at: [0.06, 0, 0.07], rot: [0, 0, 0] },
};

// ---- Caches --------------------------------------------------------------------------------

interface Ref<T> {
  value: T;
  refs: number;
}

const matCache = new Map<MatKey, Ref<MeshStandardMaterial>>();
const geoCache = new Map<string, Ref<BufferGeometry>>();
/** The `<anchor>|<material>` keys a prop set expands to, so a cache hit skips building pieces. */
const keysByTag = new Map<string, string[]>();

/** A tiny tablet UI (header, cards, a button) so the screen is not a flat colour. */
function screenTexture(): DataTexture {
  const w = 24;
  const h = 32;
  const data = new Uint8Array(w * h * 4);
  const put = (x0: number, x1: number, y0: number, y1: number, rgb: readonly number[]) => {
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * w + x) * 4);
  };
  // Row 0 is the bottom of the screen.
  for (let y = 0; y < h; y++) put(0, w, y, y + 1, [18, 62 + y, 96 + y]);
  put(0, w, h - 4, h, [64, 160, 220]); // header
  put(2, 8, h - 3, h - 1, [235, 245, 255]); // title
  for (const row of [0, 1, 2]) {
    const y1 = h - 7 - row * 6;
    put(2, w - 2, y1 - 4, y1, [214, 236, 250]); // card
    put(3, 6, y1 - 3, y1 - 1, [64, 160, 220]); // card icon
    put(8, w - 5, y1 - 2, y1 - 1, [120, 150, 175]); // card text
  }
  put(7, w - 7, 1, 4, [255, 190, 70]); // button
  const tex = new DataTexture(data, w, h, RGBAFormat);
  tex.colorSpace = SRGBColorSpace;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function acquireMat(key: MatKey): MeshStandardMaterial {
  let r = matCache.get(key);
  if (!r) {
    const s = MATS[key];
    const ui = key === "screen" ? screenTexture() : null;
    r = {
      refs: 0,
      value: new MeshStandardMaterial({
        color: s.color,
        roughness: s.roughness,
        metalness: s.metalness,
        emissive: s.emissive ?? 0,
        emissiveIntensity: s.emissiveIntensity ?? 0,
        map: ui,
        emissiveMap: ui,
      }),
    };
    matCache.set(key, r);
  }
  r.refs++;
  return r.value;
}

function releaseMat(key: MatKey) {
  const r = matCache.get(key);
  if (r && --r.refs <= 0) {
    r.value.map?.dispose();
    r.value.dispose();
    matCache.delete(key);
  }
}

/** Takes a reference on the cached geometry for `key`, creating it from `geos` on first use. */
function acquireGeo(key: string, geos: readonly BufferGeometry[]): BufferGeometry {
  let r = geoCache.get(key);
  if (r) {
    geos.forEach((g) => g.dispose());
  } else {
    const value = geos.length === 1 ? geos[0]! : merge(geos);
    if (geos.length > 1) geos.forEach((g) => g.dispose());
    r = { refs: 0, value };
    geoCache.set(key, r);
  }
  r.refs++;
  return r.value;
}

function releaseGeo(key: string) {
  const r = geoCache.get(key);
  if (r && --r.refs <= 0) {
    r.value.dispose();
    geoCache.delete(key);
  }
}

/** Builds the merged pieces for a prop set, one geometry per (anchor, material). */
function buildMerged(ids: readonly PropId[]): Map<string, BufferGeometry[]> {
  const by = new Map<string, BufferGeometry[]>();
  for (const id of ids) {
    const held = HELD[id];
    for (const p of BUILDS[id]()) {
      if (held) put(put(p.geo, [0, 0, 0], held.rot), held.at, [0, held.tilt ?? 0, 0]);
      const k = `${p.anchor}|${p.mat}`;
      const list = by.get(k) ?? [];
      list.push(p.geo);
      by.set(k, list);
    }
  }
  return by;
}

export interface NpcProps {
  /** The meshes added to the anchors (at most one per anchor and material). */
  meshes: readonly Mesh[];
  dispose(): void;
}

/**
 * Attaches `ids` to the rig anchors in `parts`. Geometries and materials are shared between
 * NPCs with the same props and freed with the last of them.
 */
export function attachProps(
  parts: CharacterParts,
  ids: readonly PropId[],
  opts: { shadows?: boolean } = {},
): NpcProps {
  const tag = ids.join("+");
  const known = keysByTag.get(tag);
  const cached = known?.every((k) => geoCache.has(`${tag}|${k}`)) ?? false;
  const merged = cached
    ? new Map<string, BufferGeometry[]>(known!.map((k) => [k, []]))
    : buildMerged(ids);
  if (!cached) keysByTag.set(tag, [...merged.keys()]);
  const meshes: Mesh[] = [];
  const used: Array<{ geoKey: string; mat: MatKey }> = [];
  for (const [k, geos] of merged) {
    const [anchor, mat] = k.split("|") as [Anchor, MatKey];
    const geoKey = `${tag}|${k}`;
    const geo = acquireGeo(geoKey, geos);
    const mesh = new Mesh(geo, acquireMat(mat));
    mesh.name = `prop-${tag}-${anchor}-${mat}`;
    mesh.castShadow = opts.shadows ?? false;
    parts[anchor].add(mesh);
    meshes.push(mesh);
    used.push({ geoKey, mat });
  }
  return {
    meshes,
    dispose() {
      for (const m of meshes) m.removeFromParent();
      meshes.length = 0;
      for (const u of used) {
        releaseGeo(u.geoKey);
        releaseMat(u.mat);
      }
      used.length = 0;
    },
  };
}

/** Frees every cached geometry and material regardless of use (tests, hot reload). */
export function disposePropCaches(): void {
  for (const r of geoCache.values()) r.value.dispose();
  for (const r of matCache.values()) {
    r.value.map?.dispose();
    r.value.dispose();
  }
  geoCache.clear();
  keysByTag.clear();
  matCache.clear();
}
