/**
 * Architecture kit: the pieces of the chess-palace lobby, generated from code. Every piece is
 * centred on x/z with its base at y = 0 and its front facing +Z (wall pieces: centred on their
 * thickness, the room-facing side is +Z). UVs are in metres (1 uv unit = 1 m of surface) so the
 * tiling Poly Haven materials read at real scale. Ambient occlusion is baked into COLOR_0.
 */
import { Matrix4, Vector3 } from "three";
import {
  arc,
  bakeAO,
  boxC,
  boxR,
  Geo,
  gridSurface,
  lathe,
  prism,
  R,
  T,
  tube,
  type P3,
} from "./geom.ts";

type Pt = [number, number, boolean?];

export interface PieceData {
  name: string;
  /** Geometry per material name. */
  parts: Map<string, Geo>;
}

class Piece {
  parts = new Map<string, Geo>();
  readonly name: string;
  readonly ground: boolean;
  constructor(name: string, ground = true) {
    this.name = name;
    this.ground = ground;
  }
  add(mat: string, g: Geo, m?: Matrix4): this {
    let t = this.parts.get(mat);
    if (!t) this.parts.set(mat, (t = new Geo()));
    t.append(g, m);
    return this;
  }
}

const PI = Math.PI;
const NO_AO = new Set(["M_Screen", "M_Veil", "M_Glass"]);

/** Torus-section profile (outer half of a ring cross-section) from the bottom to the top. */
function torus(rc: number, yc: number, rad: number, n: number): Pt[] {
  return arc(rc, yc, rad, -PI / 2, PI / 2, n).map(
    ([r, y], i, a) => [r, y, i > 0 && i < a.length - 1] as Pt,
  );
}

/** Marks the first and last point hard and joins profile pieces. */
function join(...parts: Pt[][]): Pt[] {
  const out: Pt[] = [];
  for (const p of parts) {
    p.forEach((q, i) => {
      // Points between two parts are hard corners (unless explicitly set otherwise).
      out.push(i === 0 || i === p.length - 1 ? [q[0], q[1], q[2] ?? false] : q);
    });
  }
  return out;
}

export function buildKit(detail: 0 | 1): PieceData[] {
  const lo = detail === 1;
  const S = (n: number) => (lo ? Math.max(6, Math.round(n / 2)) : n);
  const pieces: Piece[] = [];
  const make = (name: string, ground = true) => {
    const p = new Piece(name, ground);
    pieces.push(p);
    return p;
  };

  // ───────────────────────────── Column ─────────────────────────────
  {
    const p = make("Kit_Column");
    const seg = S(32);
    p.add("M_Marble", boxR([-0.5, 0.5], [0, 0.25], [-0.5, 0.5], 0.018, "-y"));
    const base = join(
      torus(0.4, 0.31, 0.06, lo ? 3 : 6),
      [
        [0.37, 0.37, false],
        [0.352, 0.385],
        [0.346, 0.41],
        [0.352, 0.435],
        [0.37, 0.45, false],
      ],
      torus(0.385, 0.49, 0.04, lo ? 3 : 5),
      [
        [0.4, 0.53, false],
        [0.4, 0.55, false],
      ],
    );
    p.add("M_Marble", lathe(base, seg));
    // Fluted shaft.
    const flutes = lo ? 8 : 16;
    const per = 4;
    const y0 = 0.55;
    const y1 = 4.95;
    const nu = flutes * per;
    const flute = [0, 0.75, 1, 0.75];
    p.add(
      "M_Marble",
      gridSurface(
        nu,
        lo ? 2 : 4,
        (i, j) => {
          const th = (i / nu) * PI * 2;
          const t = j / (lo ? 2 : 4);
          const y = y0 + (y1 - y0) * t;
          const rad = 0.4 + (0.36 - 0.4) * t + 0.007 * Math.sin(PI * t) - 0.026 * flute[i % per]!;
          return { p: [rad * Math.cos(th), y, rad * Math.sin(th)], uv: [th * 0.38, y] };
        },
        true,
      ),
    );
    p.add("M_Gold", lathe(join(torus(0.355, 4.99, 0.04, lo ? 3 : 5)), seg));
    const cap = join(
      [
        [0.34, 5.03, false],
        [0.34, 5.09, false],
      ],
      (() => {
        const o: Pt[] = [];
        const n = lo ? 4 : 8;
        for (let i = 0; i <= n; i++) {
          const t = (i / n) * (PI / 2);
          o.push([0.34 + 0.17 * Math.sin(t), 5.09 + 0.21 * (1 - Math.cos(t)), true]);
        }
        return o;
      })(),
      [
        [0.51, 5.3, false],
        [0.51, 5.38, false],
        [0.525, 5.42, false],
        [0.525, 5.48, false],
      ],
    );
    p.add("M_Marble", lathe(cap, seg));
    p.add(
      "M_Gold",
      lathe(
        [
          [0.515, 5.3, false],
          [0.535, 5.31, false],
          [0.535, 5.37, false],
          [0.515, 5.38, false],
        ],
        seg,
      ),
    );
    p.add("M_Marble", boxR([-0.5, 0.5], [5.48, 5.6], [-0.5, 0.5], 0.015));
  }

  // ───────────────────────────── Pilaster ─────────────────────────────
  {
    const p = make("Kit_Pilaster");
    const z0 = -0.125;
    const step = (mat: string, hw: number, ya: number, yb: number, zf: number, b = 0.015) =>
      p.add(mat, boxR([-hw, hw], [ya, yb], [z0, zf], b, ya === 0 ? "-y-z" : "-z"));
    step("M_Marble", 0.35, 0, 0.25, 0.125);
    step("M_Marble", 0.33, 0.25, 0.31, 0.115, 0.02);
    step("M_Marble", 0.3, 0.31, 0.36, 0.1, 0.02);
    // Fluted shaft: cross-section with four chamfered grooves.
    const poly: Pt[] = [
      [-0.28, z0],
      [0.28, z0],
      [0.28, 0.085],
    ];
    const grooves = [0.21, 0.07, -0.07, -0.21];
    for (const gx of grooves) {
      poly.push([gx + 0.05, 0.085], [gx + 0.035, 0.065], [gx - 0.035, 0.065], [gx - 0.05, 0.085]);
    }
    poly.push([-0.28, 0.085]);
    p.add("M_Marble", prism(poly, 0.36, 5.5, "xz", "none"));
    step("M_Gold", 0.3, 5.5, 5.55, 0.095, 0.006);
    step("M_Marble", 0.32, 5.55, 5.7, 0.105, 0.02);
    step("M_Gold", 0.335, 5.7, 5.75, 0.115, 0.006);
    step("M_Marble", 0.35, 5.75, 5.88, 0.125, 0.02);
    step("M_Marble", 0.35, 5.88, 6.0, 0.125, 0.015);
  }

  // ───────────────────────────── Wall4 ─────────────────────────────
  {
    const p = make("Kit_Wall4");
    p.add("M_Plaster", boxR([-2, 2], [0, 6], [-0.15, 0.05], 0));
    p.add("M_Wood", boxR([-2, 2], [0.15, 1.2], [0.05, 0.1], 0, "+x-x-y"));
    for (const [a, b] of [
      [-1.8, -0.2],
      [0.2, 1.8],
    ] as const) {
      p.add("M_Wood", boxR([a, b], [0.3, 1.05], [0.1, 0.135], 0.025));
    }
    p.add(
      "M_Wood",
      prism(
        [
          [0.05, 0],
          [0.15, 0],
          [0.15, 0.13],
          [0.13, 0.15],
          [0.05, 0.15],
        ],
        -2,
        2,
        "zy",
        "none",
      ),
    );
    p.add(
      "M_Wood",
      prism(
        [
          [0.05, 1.2],
          [0.14, 1.2],
          [0.15, 1.22],
          [0.15, 1.27],
          [0.13, 1.3],
          [0.05, 1.3],
        ],
        -2,
        2,
        "zy",
        "none",
      ),
    );
    p.add("M_Gold", boxR([-2, 2], [1.33, 1.355], [0.05, 0.12], 0.004, "+x-x"));
    p.add(
      "M_Plaster",
      prism(
        [
          [0.05, 5.62],
          [0.11, 5.62],
          [0.11, 5.66],
          [0.15, 5.66],
          [0.15, 5.72],
          [0.12, 5.76],
          [0.12, 5.86],
          [0.15, 5.92],
          [0.15, 6],
          [0.05, 6],
        ],
        -2,
        2,
        "zy",
        "none",
      ),
    );
    p.add("M_Gold", boxR([-2, 2], [5.725, 5.765], [0.11, 0.158], 0.004, "+x-x"));
    p.add("M_Gold", boxR([-2, 2], [5.94, 5.975], [0.14, 0.158], 0.004, "+x-x"));
  }

  // ───────────────────────────── Balustrade4 ─────────────────────────────
  {
    const p = make("Kit_Balustrade4");
    p.add("M_Marble", boxR([-2, 2], [0, 0.14], [-0.15, 0.15], 0.016, "-y+x-x"));
    p.add("M_Marble", boxR([-2, 2], [0.84, 0.96], [-0.14, 0.14], 0.028, "+x-x"));
    p.add("M_Gold", boxR([-2, 2], [0.96, 0.985], [-0.095, 0.095], 0.005, "+x-x"));
    const bal: Pt[] = [
      [0.05, 0, false],
      [0.05, 0.035, false],
      [0.04, 0.045, false],
      [0.03, 0.07],
      [0.027, 0.12],
      [0.05, 0.2],
      [0.064, 0.3],
      [0.05, 0.42],
      [0.028, 0.54],
      [0.027, 0.6],
      [0.04, 0.65, false],
      [0.05, 0.665, false],
      [0.05, 0.7, false],
    ];
    const g = lathe(bal, S(12));
    for (let i = 0; i < 12; i++) p.add("M_Marble", g, T(-1.8 + (i * 3.6) / 11, 0.14, 0));
  }

  // ───────────────────────────── Arch ─────────────────────────────
  {
    const p = make("Kit_Arch");
    const n = S(28);
    for (const sx of [-1, 1]) {
      const X = (a: number, b: number): [number, number] => (sx > 0 ? [a, b] : [-b, -a]);
      p.add("M_Marble", boxR(X(1.3, 2.1), [0, 0.45], [-0.3, 0.3], 0.02, "-y"));
      p.add("M_Marble", boxR(X(1.32, 2.08), [0.45, 0.55], [-0.27, 0.27], 0.015));
      p.add("M_Marble", boxR(X(1.34, 2.06), [0.55, 2.15], [-0.25, 0.25], 0.01));
      p.add("M_Gold", boxR(X(1.32, 2.08), [2.15, 2.2], [-0.27, 0.27], 0.006));
      p.add("M_Marble", boxR(X(1.32, 2.08), [2.2, 2.32], [-0.27, 0.27], 0.015));
      p.add("M_Gold", boxR(X(1.31, 2.09), [2.32, 2.36], [-0.285, 0.285], 0.006));
      p.add("M_Marble", boxR(X(1.3, 2.1), [2.36, 2.5], [-0.3, 0.3], 0.02));
      // Gold strip up the inner side of the pier.
      p.add("M_Gold", boxR(X(1.3, 1.34), [0.55, 2.15], [-0.27, 0.27], 0.004));
    }
    const ring = (r0: number, r1: number): Pt[] => {
      const outer = arc(0, 2.5, r1, 0, PI, n);
      const inner = arc(0, 2.5, r0, PI, 0, n);
      return [
        ...outer.map(([x, y], i): Pt => [x, y, i > 0 && i < n]),
        ...inner.map(([x, y], i): Pt => [x, y, i > 0 && i < n]),
      ];
    };
    p.add("M_Marble", prism(ring(1.34, 2.06), -0.25, 0.25, "xy"));
    p.add("M_Gold", prism(ring(1.3, 1.34), -0.27, 0.27, "xy"));
    p.add("M_Gold", prism(ring(2.06, 2.1), -0.27, 0.27, "xy"));
    // Keystone.
    const ks: Pt[] = [
      ...arc(0, 2.5, 1.3, (97 * PI) / 180, (83 * PI) / 180, 2).map(([x, y]): Pt => [x, y, false]),
      ...arc(0, 2.5, 2.1, (83 * PI) / 180, (97 * PI) / 180, 2).map(([x, y]): Pt => [x, y, false]),
    ];
    p.add("M_Gold", prism(ks, -0.3, 0.3, "xy"));
  }

  // ───────────────────────────── SignFrame ─────────────────────────────
  {
    const p = make("Kit_SignFrame", false);
    const W = 2.4;
    const H = 0.7;
    const bw = 0.1;
    const z = [-0.04, 0.04] as const;
    p.add("M_Gold", boxR([-W / 2, W / 2], [0, bw], z, 0.012));
    p.add("M_Gold", boxR([-W / 2, W / 2], [H - bw, H], z, 0.012));
    p.add("M_Gold", boxR([-W / 2, -W / 2 + bw], [bw, H - bw], z, 0.012));
    p.add("M_Gold", boxR([W / 2 - bw, W / 2], [bw, H - bw], z, 0.012));
    // Inner bead + corner rosettes.
    p.add("M_Gold", boxR([-1.1, 1.1], [bw, bw + 0.02], [-0.04, 0.052], 0.006));
    p.add("M_Gold", boxR([-1.1, 1.1], [H - bw - 0.02, H - bw], [-0.04, 0.052], 0.006));
    p.add("M_Gold", boxR([-1.1, -1.08], [bw + 0.02, H - bw - 0.02], [-0.04, 0.052], 0.006));
    p.add("M_Gold", boxR([1.08, 1.1], [bw + 0.02, H - bw - 0.02], [-0.04, 0.052], 0.006));
    const rosette = lathe(
      [
        [0.0, 0, false],
        [0.05, 0.0, false],
        [0.05, 0.01, false],
        [0.035, 0.022],
        [0.012, 0.028],
        [0, 0.03, false],
      ].map((q) => q as Pt),
      S(12),
    );
    for (const sx of [-1, 1])
      for (const sy of [0.05, H - 0.05])
        p.add("M_Gold", rosette, R(sx * (W / 2 - 0.05), sy, 0.04, Math.PI / 2));
    // Recessed panel, uv 0..1 (v up: three's default CanvasTexture orientation).
    const s = new Geo();
    s.poly(
      [
        [-1.1, bw, -0.01],
        [1.1, bw, -0.01],
        [1.1, H - bw, -0.01],
        [-1.1, H - bw, -0.01],
      ],
      [0, 0, 1],
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
    );
    p.add("M_Screen", s);
  }

  // ───────────────────────────── ScreenFrame ─────────────────────────────
  {
    const p = make("Kit_ScreenFrame", false);
    const W = 10.6;
    const H = 6.2;
    const bw = 0.3;
    const z = [-0.15, 0.15] as const;
    p.add("M_Wood", boxR([-W / 2 + 0.05, W / 2 - 0.05], [0.05, H - 0.05], [-0.15, -0.02], 0.01));
    p.add("M_Gold", boxR([-W / 2, W / 2], [0, bw], z, 0.03));
    p.add("M_Gold", boxR([-W / 2, W / 2], [H - bw, H], z, 0.03));
    p.add("M_Gold", boxR([-W / 2, -W / 2 + bw], [bw, H - bw], z, 0.03));
    p.add("M_Gold", boxR([W / 2 - bw, W / 2], [bw, H - bw], z, 0.03));
    // Inner stepped bead (proud of the frame) and outer bead.
    const b = 0.07;
    p.add("M_Gold", boxR([-5.05, 5.05], [bw, bw + b], [-0.1, 0.18], 0.015));
    p.add("M_Gold", boxR([-5.05, 5.05], [H - bw - b, H - bw], [-0.1, 0.18], 0.015));
    p.add("M_Gold", boxR([-5.05, -5.05 + b], [bw + b, H - bw - b], [-0.1, 0.18], 0.015));
    p.add("M_Gold", boxR([5.05 - b, 5.05], [bw + b, H - bw - b], [-0.1, 0.18], 0.015));
    p.add("M_Gold", boxR([-W / 2 + 0.06, W / 2 - 0.06], [0.06, 0.1], [0.15, 0.185], 0.01));
    p.add("M_Gold", boxR([-W / 2 + 0.06, W / 2 - 0.06], [H - 0.1, H - 0.06], [0.15, 0.185], 0.01));
    p.add("M_Gold", boxR([-W / 2 + 0.06, -W / 2 + 0.1], [0.1, H - 0.1], [0.15, 0.185], 0.01));
    p.add("M_Gold", boxR([W / 2 - 0.1, W / 2 - 0.06], [0.1, H - 0.1], [0.15, 0.185], 0.01));
    const stud = lathe(
      [
        [0, 0, false],
        [0.11, 0, false],
        [0.11, 0.02, false],
        [0.08, 0.05],
        [0.03, 0.075],
        [0, 0.08, false],
      ].map((q) => q as Pt),
      S(16),
    );
    for (const sx of [-1, 1])
      for (const sy of [0.15, H - 0.15])
        p.add("M_Gold", stud, R(sx * (W / 2 - 0.15), sy, 0.15, Math.PI / 2));
    const s = new Geo();
    s.poly(
      [
        [-5, 0.3 + 0.0 + 0.0, 0.02],
        [5, 0.3, 0.02],
        [5, 5.9, 0.02],
        [-5, 5.9, 0.02],
      ],
      [0, 0, 1],
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
    );
    p.add("M_Screen", s);
  }

  // ───────────────────────────── Pedestal ─────────────────────────────
  {
    const p = make("Kit_Pedestal");
    const seg = S(40);
    p.add(
      "M_Marble",
      lathe(
        [
          [1.2, 0, false],
          [1.2, 0.1, false],
          [1.14, 0.15, false],
          [1.08, 0.17, false],
          [1.04, 0.22, false],
          [1.0, 0.3, false],
          [1.0, 0.56, false],
          [1.04, 0.6, false],
          [1.06, 0.66],
          [1.06, 0.72, false],
          [0, 0.72, false],
        ],
        seg,
      ),
    );
    p.add("M_Gold", lathe(join(torus(1.03, 0.72, 0.03, lo ? 3 : 5)), seg));
    p.add(
      "M_Gold",
      lathe(
        [
          [1.185, 0.0, false],
          [1.2, 0.0, false],
          [1.2, 0.02, false],
          [1.185, 0.02, false],
        ].map((q) => q as Pt),
        seg,
      ),
    );
  }

  // ───────────────────────────── Dais edge / corner ─────────────────────────────
  {
    const p = make("Kit_DaisEdge");
    p.add(
      "M_Marble",
      prism(
        [
          [-0.15, 0],
          [0.15, 0],
          [0.15, 0.04],
          [0.1, 0.1],
          [-0.15, 0.1],
        ],
        -0.5,
        0.5,
        "zy",
        "none",
      ),
    );
    const c = make("Kit_DaisCorner");
    const B: P3 = [0.15, 0, -0.15];
    const C: P3 = [0.15, 0, 0.15];
    const D: P3 = [-0.15, 0, 0.15];
    const g = new Geo();
    g.poly([B, C, [0.15, 0.04, 0.15], [0.15, 0.04, -0.15]], [1, 0, 0]);
    g.poly([C, D, [-0.15, 0.04, 0.15], [0.15, 0.04, 0.15]], [0, 0, 1]);
    const n1: P3 = [0.06 / 0.0781, 0.05 / 0.0781, 0];
    g.poly(
      [
        [0.15, 0.04, -0.15],
        [0.15, 0.04, 0.15],
        [0.1, 0.1, 0.1],
        [0.1, 0.1, -0.15],
      ],
      n1,
    );
    g.poly(
      [
        [0.15, 0.04, 0.15],
        [-0.15, 0.04, 0.15],
        [-0.15, 0.1, 0.1],
        [0.1, 0.1, 0.1],
      ],
      [0, 0.06 / 0.0781, 0.05 / 0.0781],
    );
    g.poly(
      [
        [-0.15, 0.1, -0.15],
        [0.1, 0.1, -0.15],
        [0.1, 0.1, 0.1],
        [-0.15, 0.1, 0.1],
      ],
      [0, 1, 0],
    );
    c.add("M_Marble", g);
  }

  // ───────────────────────────── Podium steps ─────────────────────────────
  for (const [rank, H] of [
    [1, 1.1],
    [2, 0.75],
    [3, 0.5],
  ] as const) {
    const p = make(`Kit_PodiumStep${rank}`);
    p.add("M_Marble", boxR([-0.625, 0.625], [0, H], [-0.5, 0.5], 0.025, "-y"));
    p.add("M_Gold", boxR([-0.64, 0.64], [H - 0.12, H - 0.07], [-0.515, 0.515], 0.01));
    p.add("M_Gold", boxR([-0.64, 0.64], [0.0, 0.05], [-0.515, 0.515], 0.01, "-y"));
    const y = H * 0.5 - 0.02;
    const k = Math.min(1, (H - 0.16) / 0.58);
    const ring: Pt[] = [
      [0.29 * k, 0, false],
      [0.29 * k, 0.025, false],
      [0.27 * k, 0.032],
      [0.25 * k, 0.025, false],
      [0.25 * k, 0, false],
    ];
    p.add("M_Gold", lathe(ring, S(32)), R(0, y, 0.5, Math.PI / 2));
    p.add(
      "M_Granite",
      lathe(
        [
          [0.25 * k, 0.012, false],
          [0, 0.012, false],
        ],
        S(32),
      ),
      R(0, y, 0.5, Math.PI / 2),
    );
    p.add(
      "M_Gold",
      numeral(rank),
      new Matrix4().makeTranslation(0, y, 0.5 + 0.012).scale(new Vector3(k, k, 1)),
    );
  }

  // ───────────────────────────── Trophy ─────────────────────────────
  {
    const p = make("Kit_Trophy");
    const seg = S(32);
    p.add(
      "M_Marble",
      lathe(
        [
          [0.17, 0, false],
          [0.17, 0.04, false],
          [0.15, 0.06, false],
          [0.13, 0.09],
          [0.12, 0.1, false],
          [0, 0.1, false],
        ],
        seg,
      ),
    );
    const cupProf: Pt[] = [
      [0.1, 0.1, false],
      [0.1, 0.12, false],
      [0.06, 0.14],
      [0.036, 0.17],
      [0.034, 0.22],
      [0.052, 0.25],
      [0.05, 0.28, false],
      [0.07, 0.3, false],
      [0.1, 0.33],
      [0.165, 0.42],
      [0.2, 0.52],
      [0.21, 0.62],
      [0.22, 0.7, false],
      [0.205, 0.7, false],
      [0.19, 0.6],
      [0.17, 0.5],
      [0.1, 0.42],
      [0, 0.4, false],
    ];
    p.add("M_Gold", lathe(cupProf, seg));
    const handle: [number, number][] = [
      [0.19, 0.62],
      [0.27, 0.63],
      [0.32, 0.56],
      [0.29, 0.47],
      [0.2, 0.43],
      [0.11, 0.41],
    ];
    for (const sgn of [-1, 1]) {
      const path = chaikin(handle, lo ? 1 : 3).map(([x, y]): P3 => [sgn * x, y, 0]);
      p.add("M_Gold", tube(path, 0.014, S(10)));
    }
  }

  // ───────────────────────────── ChessTable ─────────────────────────────
  {
    const p = make("Kit_ChessTable");
    p.add("M_Wood", boxR([-0.6, 0.6], [0.69, 0.745], [-0.6, 0.6], 0.012));
    p.add("M_Wood", boxR([-0.51, 0.51], [0.6, 0.69], [-0.51, 0.51], 0.008, "-y"));
    const sq = 0.12;
    for (let i = 0; i < 8; i++)
      for (let j = 0; j < 8; j++) {
        const x0 = -0.48 + i * sq;
        const z0 = -0.48 + j * sq;
        p.add(
          (i + j) % 2 ? "M_Granite" : "M_Marble",
          boxR([x0, x0 + sq], [0.745, 0.75], [z0, z0 + sq], 0, "-y"),
        );
      }
    const leg: Pt[] = [
      [0.04, 0, false],
      [0.04, 0.03, false],
      [0.028, 0.045],
      [0.026, 0.1],
      [0.05, 0.18],
      [0.056, 0.26],
      [0.04, 0.35],
      [0.027, 0.42],
      [0.027, 0.5],
      [0.04, 0.55, false],
      [0.04, 0.6, false],
      [0.03, 0.6, false],
    ];
    const lg = lathe(leg, S(12));
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        p.add("M_Wood", lg, T(sx * 0.53, 0, sz * 0.53));
        p.add("M_Wood", boxC(sx * 0.53, 0.64, sz * 0.53, 0.09, 0.1, 0.09, 0.006, "-y"));
      }
  }

  // ───────────────────────────── PortalGate ─────────────────────────────
  {
    const p = make("Kit_PortalGate");
    const n = S(24);
    // Single U-shaped frame outline: pillars + arch.
    const outline: Pt[] = [
      [1.0, 0, false],
      ...arc(0, 2.2, 1.0, 0, PI, n).map(([x, y], i): Pt => [x, y, i > 0 && i < n]),
      [-1.0, 0, false],
      [-0.78, 0, false],
      ...arc(0, 2.2, 0.78, PI, 0, n).map(([x, y], i): Pt => [x, y, i > 0 && i < n]),
      [0.78, 0, false],
    ];
    p.add("M_Gold", prism(outline, -0.08, 0.08, "xy"));
    // Raised beads along the opening, bases, capitals.
    const ring = (r0: number, r1: number): Pt[] => [
      ...arc(0, 2.2, r1, 0, PI, n).map(([x, y], i): Pt => [x, y, i > 0 && i < n]),
      ...arc(0, 2.2, r0, PI, 0, n).map(([x, y], i): Pt => [x, y, i > 0 && i < n]),
    ];
    p.add("M_Gold", prism(ring(0.78, 0.83), -0.11, 0.11, "xy"));
    p.add("M_Gold", prism(ring(0.96, 1.0), -0.11, 0.11, "xy"));
    for (const sx of [-1, 1]) {
      const X = (a: number, b: number): [number, number] => (sx > 0 ? [a, b] : [-b, -a]);
      p.add("M_Gold", boxR(X(0.7, 1.0), [0, 0.14], [-0.14, 0.14], 0.015, "-y"));
      p.add("M_Gold", boxR(X(0.74, 0.98), [0.14, 0.2], [-0.115, 0.115], 0.01));
      p.add("M_Gold", boxR(X(0.74, 0.98), [2.1, 2.16], [-0.115, 0.115], 0.01));
      p.add("M_Gold", boxR(X(0.7, 1.0), [2.16, 2.26], [-0.14, 0.14], 0.015));
    }
    // Keystone gem (a small gold lathe).
    p.add(
      "M_Gold",
      lathe(
        [
          [0, 0, false],
          [0.09, 0, false],
          [0.09, 0.02, false],
          [0.06, 0.05],
          [0.02, 0.07],
          [0, 0.075, false],
        ].map((q) => q as Pt),
        S(14),
      ),
      R(0, 3.1, 0.08, Math.PI / 2),
    );
    // Veil: pillars-wide rectangle + semicircle fan, uv 0..1 over the bounding box.
    const veil = new Geo();
    const W = 0.78;
    const top = 2.2 + W;
    const outlineV: P3[] = [
      [-W, 0.14, 0],
      [W, 0.14, 0],
    ];
    const arcPts = arc(0, 2.2, W, 0, PI, n);
    for (const [x, y] of arcPts) outlineV.push([x, y, 0]);
    const uvOf = (q: P3): [number, number] => [(q[0] + W) / (2 * W), (q[1] - 0.14) / (top - 0.14)];
    const cIdx = veil.vert([0, 1.2, 0], [0, 0, 1], uvOf([0, 1.2, 0]));
    const idxs = outlineV.map((q) => veil.vert(q, [0, 0, 1], uvOf(q)));
    for (let i = 0; i < idxs.length; i++) veil.tri(cIdx, idxs[i]!, idxs[(i + 1) % idxs.length]!);
    p.add("M_Veil", veil);
  }

  // ───────────────────────────── Mirror ─────────────────────────────
  {
    const p = make("Kit_Mirror");
    const fw = 0.08;
    const zr = [-0.035, 0.035] as const;
    p.add("M_Gold", boxR([-0.5, 0.5], [0.12, 0.12 + fw], zr, 0.012));
    p.add("M_Gold", boxR([-0.5, 0.5], [1.92 - fw, 1.92], zr, 0.012));
    p.add("M_Gold", boxR([-0.5, -0.5 + fw], [0.12 + fw, 1.92 - fw], zr, 0.012));
    p.add("M_Gold", boxR([0.5 - fw, 0.5], [0.12 + fw, 1.92 - fw], zr, 0.012));
    p.add("M_Gold", boxR([-0.42, 0.42], [0.2, 0.215], [-0.035, 0.05], 0.004));
    p.add("M_Gold", boxR([-0.42, 0.42], [1.825, 1.84], [-0.035, 0.05], 0.004));
    p.add("M_Wood", boxR([-0.42, 0.42], [0.2, 1.84], [-0.04, -0.025], 0.003));
    p.add(
      "M_Gold",
      lathe(
        [
          [0, 0, false],
          [0.05, 0, false],
          [0.05, 0.015, false],
          [0.035, 0.04],
          [0.04, 0.06],
          [0.02, 0.075],
          [0.03, 0.065, false],
          [0.0, 0.08, false],
        ].map((q) => q as Pt),
        S(12),
      ),
      T(0, 1.92, 0),
    );
    for (const sx of [-1, 1]) {
      p.add(
        "M_Wood",
        boxR(
          [sx * 0.46 - 0.04, sx * 0.46 + 0.04].sort((a, b) => a - b) as [number, number],
          [0, 0.12],
          [-0.28, 0.28],
          0.01,
          "-y",
        ),
      );
      p.add(
        "M_Gold",
        lathe(
          [
            [0.045, 0.12, false],
            [0.045, 0.15, false],
            [0.03, 0.17],
            [0.0, 0.18, false],
          ].map((q) => q as Pt),
          S(10),
        ),
        T(sx * 0.46, 0, 0),
      );
    }
    const glass = new Geo();
    glass.poly(
      [
        [-0.42, 0.215, 0.0],
        [0.42, 0.215, 0.0],
        [0.42, 1.825, 0.0],
        [-0.42, 1.825, 0.0],
      ],
      [0, 0, 1],
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
    );
    p.add("M_Glass", glass);
  }

  // ───────────────────────────── Wardrobe ─────────────────────────────
  {
    const p = make("Kit_Wardrobe");
    p.add("M_Wood", boxR([-0.8, 0.8], [0.12, 2.45], [-0.3, 0.26], 0.008, "-y"));
    p.add(
      "M_Wood",
      prism(
        [
          [-0.3, 0.0],
          [0.32, 0.0],
          [0.32, 0.08],
          [0.3, 0.12],
          [-0.3, 0.12],
        ],
        -0.8,
        0.8,
        "zy",
        "both",
      ),
    );
    p.add(
      "M_Wood",
      prism(
        [
          [-0.3, 2.45],
          [0.28, 2.45],
          [0.28, 2.5],
          [0.32, 2.52],
          [0.32, 2.58],
          [0.3, 2.6],
          [-0.3, 2.6],
        ],
        -0.82,
        0.82,
        "zy",
        "both",
      ),
    );
    for (const sx of [-1, 1]) {
      const X = (a: number, b: number): [number, number] => (sx > 0 ? [a, b] : [-b, -a]);
      p.add("M_Wood", boxR(X(0.01, 0.79), [0.18, 2.4], [0.26, 0.285], 0.008));
      p.add("M_Wood", boxR(X(0.1, 0.7), [0.3, 1.2], [0.285, 0.3], 0.02));
      p.add("M_Wood", boxR(X(0.1, 0.7), [1.3, 2.3], [0.285, 0.3], 0.02));
      p.add("M_Gold", boxR(X(0.045, 0.065), [1.0, 1.32], [0.285, 0.305], 0.006));
      p.add(
        "M_Gold",
        lathe(
          [
            [0, 0, false],
            [0.03, 0, false],
            [0.03, 0.006, false],
            [0.0, 0.008, false],
          ].map((q) => q as Pt),
          S(12),
        ),
        R(sx * 0.055, 1.16, 0.285, Math.PI / 2),
      );
    }
  }

  // ───────────────────────────── Planter ─────────────────────────────
  {
    const p = make("Kit_Planter");
    const seg = S(32);
    p.add(
      "M_Marble",
      lathe(
        [
          [0.19, 0, false],
          [0.19, 0.04, false],
          [0.16, 0.06, false],
          [0.1, 0.1],
          [0.09, 0.15],
          [0.15, 0.22],
          [0.27, 0.32],
          [0.325, 0.4],
          [0.3, 0.5],
          [0.23, 0.58],
          [0.215, 0.62, false],
          [0.26, 0.64],
          [0.3, 0.7, false],
          [0.27, 0.7, false],
          [0.24, 0.66, false],
          [0.0, 0.66, false],
        ],
        seg,
      ),
    );
    p.add("M_Gold", lathe(join(torus(0.318, 0.4, 0.014, 3)), seg));
    p.add(
      "M_Granite",
      lathe(
        [
          [0.245, 0.67, false],
          [0, 0.67, false],
        ],
        seg,
      ),
    );
  }

  // ───────────────────────────── Carpet ─────────────────────────────
  {
    const p = make("Kit_Carpet");
    p.add("M_Velvet", boxR([-0.5, 0.5], [0, 0.012], [-0.5, 0.5], 0.003, "-y"));
    const t = 0.015;
    p.add("M_Gold", boxR([-0.47, 0.47], [0.012, 0.0135], [-0.47, -0.47 + t], 0, "-y"));
    p.add("M_Gold", boxR([-0.47, 0.47], [0.012, 0.0135], [0.47 - t, 0.47], 0, "-y"));
    p.add("M_Gold", boxR([-0.47, -0.47 + t], [0.012, 0.0135], [-0.47 + t, 0.47 - t], 0, "-y"));
    p.add("M_Gold", boxR([0.47 - t, 0.47], [0.012, 0.0135], [-0.47 + t, 0.47 - t], 0, "-y"));
  }

  // Bake AO and return.
  return pieces.map((pc) => {
    const occluders = [...pc.parts.entries()]
      .filter(([m]) => m !== "M_Veil" && m !== "M_Glass")
      .map(([, g]) => g);
    const targets = [...pc.parts.entries()].filter(([m]) => !NO_AO.has(m)).map(([, g]) => g);
    bakeAO(targets, occluders, { rays: lo ? 24 : 40, maxDist: 0.6, ground: pc.ground });
    for (const [m, g] of pc.parts) {
      g.finalizeUV();
      if (NO_AO.has(m)) g.ao = new Array<number>(g.vcount).fill(1);
    }
    return { name: pc.name, parts: pc.parts };
  });
}

/** Chaikin corner cutting: smooths a polyline (ends kept). */
function chaikin(pts: [number, number][], rounds: number): [number, number][] {
  let cur = pts;
  for (let r = 0; r < rounds; r++) {
    const next: [number, number][] = [cur[0]!];
    for (let i = 0; i < cur.length - 1; i++) {
      const a = cur[i]!;
      const b = cur[i + 1]!;
      next.push(
        [0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]],
        [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]],
      );
    }
    next.push(cur[cur.length - 1]!);
    cur = next;
  }
  return cur;
}

/** Gold numeral "1" | "2" | "3" as thick strokes extruded 0.014 m, centred at the origin (XY). */
function numeral(rank: 1 | 2 | 3): Geo {
  const g = new Geo();
  const w = 0.06;
  const deg = (d: number) => (d * PI) / 180;
  const strokes: [number, number][][] =
    rank === 1
      ? [
          [
            [-0.06, 0.1],
            [0.03, 0.18],
            [0.03, -0.18],
          ],
          [
            [-0.08, -0.18],
            [0.14, -0.18],
          ],
        ]
      : rank === 2
        ? [[...arc(0, 0.085, 0.095, deg(150), deg(-40), 7), [-0.1, -0.18], [0.11, -0.18]]]
        : [arc(0, 0.09, 0.09, deg(150), deg(-90), 7), arc(0, -0.09, 0.095, deg(90), deg(-150), 7)];
  for (const pts of strokes) {
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i]!;
      const [x1, y1] = pts[i + 1]!;
      const dx = x1 - x0;
      const dy = y1 - y0;
      const l = Math.hypot(dx, dy) || 1;
      const nx = (-dy / l) * (w / 2);
      const ny = (dx / l) * (w / 2);
      g.append(
        prism(
          [
            [x0 + nx, y0 + ny],
            [x1 + nx, y1 + ny],
            [x1 - nx, y1 - ny],
            [x0 - nx, y0 - ny],
          ],
          0,
          0.014,
          "xy",
        ),
      );
    }
    for (const [x, y] of pts) {
      const hex = arc(x, y, w / 2, 0, PI * 2, 6).slice(0, 6);
      g.append(prism(hex, 0, 0.014, "xy"));
    }
  }
  return g;
}
