/**
 * Procedural, tileable stone textures (polished white marble, dark speckled granite): albedo,
 * OpenGL tangent-space normal map and ARM (R = AO, G = roughness, B = metal), 1024² PNG bytes.
 * All noise is periodic with a power-of-two period, so every texture tiles seamlessly.
 */
import sharp from "sharp";

const SIZE = 1024;

function hash(i: number, j: number, seed: number): number {
  let s = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 2147483647)) | 0;
  s = Math.imul(s ^ (s >>> 13), 1274126177);
  return ((s ^ (s >>> 16)) >>> 0) / 4294967296;
}

/** Value noise in [0,1) with period `p` cells over u,v ∈ [0,1). */
function vnoise(u: number, v: number, p: number, seed: number): number {
  const x = u * p;
  const y = v * p;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const w = (i: number) => ((i % p) + p) % p;
  const a = hash(w(xi), w(yi), seed);
  const b = hash(w(xi + 1), w(yi), seed);
  const c = hash(w(xi), w(yi + 1), seed);
  const d = hash(w(xi + 1), w(yi + 1), seed);
  return a * (1 - sx) * (1 - sy) + b * sx * (1 - sy) + c * (1 - sx) * sy + d * sx * sy;
}

function fbm(u: number, v: number, base: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = base;
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(u, v, p, seed + o * 17);
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const srgb = (l: number) =>
  Math.round(
    255 *
      Math.min(1, Math.max(0, l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055)),
  );
const hexLin = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [lin(((n >> 16) & 255) / 255), lin(((n >> 8) & 255) / 255), lin((n & 255) / 255)];
};
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export interface StoneMaps {
  diff: Uint8Array;
  nor: Uint8Array;
  arm: Uint8Array;
}

async function encode(rgba: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(
    await sharp(rgba, { raw: { width: SIZE, height: SIZE, channels: 4 } })
      .png()
      .toBuffer(),
  );
}

interface Texel {
  /** Linear albedo. */
  rgb: [number, number, number];
  rough: number;
  height: number;
}

async function build(
  texel: (u: number, v: number) => Texel,
  normalStrength: number,
): Promise<StoneMaps> {
  const diff = new Uint8Array(SIZE * SIZE * 4);
  const arm = new Uint8Array(SIZE * SIZE * 4);
  const h = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const t = texel(x / SIZE, y / SIZE);
      const i = (y * SIZE + x) * 4;
      diff[i] = srgb(t.rgb[0]);
      diff[i + 1] = srgb(t.rgb[1]);
      diff[i + 2] = srgb(t.rgb[2]);
      diff[i + 3] = 255;
      arm[i] = 255;
      arm[i + 1] = Math.round(255 * Math.min(1, Math.max(0, t.rough)));
      arm[i + 2] = 0;
      arm[i + 3] = 255;
      h[y * SIZE + x] = t.height;
    }
  }
  const nor = new Uint8Array(SIZE * SIZE * 4);
  const at = (x: number, y: number) => h[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)]!;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * normalStrength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * normalStrength;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * SIZE + x) * 4;
      nor[i] = Math.round((-dx / l) * 127.5 + 127.5);
      // glTF/OpenGL: +Y (green) points up the image.
      nor[i + 1] = Math.round((dy / l) * 127.5 + 127.5);
      nor[i + 2] = Math.round((1 / l) * 127.5 + 127.5);
      nor[i + 3] = 255;
    }
  }
  return { diff: await encode(diff), nor: await encode(nor), arm: await encode(arm) };
}

/** Polished warm-white marble: soft cloudiness, turbulent grey veins, a few thin gold veins. */
export function marbleMaps(): Promise<StoneMaps> {
  const base = hexLin("#e6e1d8");
  const grey = hexLin("#8d8b88");
  const gold = hexLin("#a8814a");
  return build((u, v) => {
    // Large-scale domain warp (periodic), then ridged noise = thin vein lines.
    const wx = (fbm(u, v, 2, 4, 3) - 0.5) * 0.9;
    const wy = (fbm(u, v, 2, 4, 9) - 0.5) * 0.9;
    const turb = fbm(u + wx, v + wy, 3, 6, 21);
    const ridge = 1 - Math.abs(turb * 2 - 1);
    const veinSoft = Math.pow(ridge, 6);
    const veinThin = Math.pow(ridge, 26);
    const t2 = fbm(u + wy * 0.7, v - wx * 0.7, 2, 6, 47);
    const ridge2 = 1 - Math.abs(t2 * 2 - 1);
    const goldVein = Math.pow(ridge2, 55) * smooth(0.45, 0.7, fbm(u, v, 2, 3, 61));
    const cloud = fbm(u, v, 4, 5, 77) - 0.5;
    const fine = fbm(u, v, 64, 3, 88) - 0.5;
    const shade = 1 + cloud * 0.12 + fine * 0.025;
    const g = Math.min(1, veinSoft * 0.22 + veinThin * 0.55);
    const rgb: [number, number, number] = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      let c = base[k]! * shade;
      c = c * (1 - g) + grey[k]! * g;
      c = c * (1 - goldVein * 0.85) + gold[k]! * goldVein * 0.85;
      rgb[k] = c;
    }
    return {
      rgb,
      rough: 0.2 + 0.05 * (cloud + 0.5) + 0.07 * g + 0.04 * goldVein,
      height: -(veinThin * 0.5 + veinSoft * 0.15 + goldVein * 0.3) * 0.02 + fine * 0.002,
    };
  }, 80);
}

/** Dark polished granite: charcoal with fine light/dark speckle. */
export function graniteMaps(): Promise<StoneMaps> {
  const base = hexLin("#26292b");
  const light = hexLin("#8a8f93");
  return build((u, v) => {
    const cloud = fbm(u, v, 4, 4, 5) - 0.5;
    const sp = fbm(u, v, 256, 2, 13);
    const sp2 = vnoise(u, v, 512, 29);
    const lightSpeck = smooth(0.72, 0.9, sp) * 0.55 + smooth(0.86, 0.97, sp2) * 0.6;
    const darkSpeck = smooth(0.3, 0.12, sp) * 0.35;
    const shade = 1 + cloud * 0.35 - darkSpeck;
    const rgb: [number, number, number] = [0, 0, 0];
    for (let k = 0; k < 3; k++)
      rgb[k] = base[k]! * shade * (1 - lightSpeck) + light[k]! * lightSpeck;
    return { rgb, rough: 0.3 + 0.08 * lightSpeck - 0.04 * cloud, height: (sp - 0.5) * 0.004 };
  }, 35);
}
