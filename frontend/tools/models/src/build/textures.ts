import sharp from "sharp";
import { HAIR_GAIN, SKIN_GAIN } from "../../../../apps/web/src/lobby/models/model-spec.ts";

/**
 * Texture authoring: tint-neutral skin and hair albedo (so one texture serves every colour the
 * player can pick), a procedural tileable fabric set, and WebP encoding at budget size.
 */

export interface Raw {
  data: Uint8Array;
  width: number;
  height: number;
}

const toLin = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
};
const toSrgb = (l: number) => {
  const v = Math.min(1, Math.max(0, l));
  return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));
};

export async function decode(bytes: Uint8Array): Promise<Raw> {
  const { data, info } = await sharp(bytes)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
}

/**
 * Skin albedo divided by the average skin colour (linear) and by SKIN_GAIN, so that
 * `texture × (chosenSkin × SKIN_GAIN)` reproduces the painted shading in the chosen tone.
 * Returns the reference colour (sRGB hex) for documentation.
 */
export function neutraliseSkin(img: Raw): string {
  const { data } = img;
  let r = 0,
    g = 0,
    b = 0,
    n = 0;
  for (let i = 0; i < data.length; i += 4) {
    const R = data[i]!,
      G = data[i + 1]!,
      B = data[i + 2]!;
    const mx = Math.max(R, G, B),
      mn = Math.min(R, G, B);
    const sat = mx ? (mx - mn) / mx : 0;
    if (sat < 0.18 || !(R >= G && G >= B) || mx < 60) continue;
    r += toLin(R);
    g += toLin(G);
    b += toLin(B);
    n++;
  }
  const ref = [r / n, g / n, b / n];
  for (let i = 0; i < data.length; i += 4) {
    for (let k = 0; k < 3; k++) data[i + k] = toSrgb(toLin(data[i + k]!) / ref[k]! / SKIN_GAIN);
  }
  return "#" + ref.map((v) => toSrgb(v).toString(16).padStart(2, "0")).join("");
}

/** Hair albedo → grey luminance normalised to mean 1 / HAIR_GAIN (linear). */
export function neutraliseHair(img: Raw): void {
  const { data } = img;
  let sum = 0,
    n = 0;
  const lum = new Float32Array(data.length / 4);
  for (let i = 0; i < data.length; i += 4) {
    const l =
      0.2126 * toLin(data[i]!) + 0.7152 * toLin(data[i + 1]!) + 0.0722 * toLin(data[i + 2]!);
    lum[i / 4] = l;
    sum += l;
    n++;
  }
  const mean = sum / n;
  for (let i = 0; i < data.length; i += 4) {
    const v = toSrgb(lum[i / 4]! / mean / HAIR_GAIN);
    data[i] = data[i + 1] = data[i + 2] = v;
  }
}

/** Deterministic value noise in [0, 1), tileable with period `p`. */
function noise2(x: number, y: number, p: number, seed: number): number {
  const h = (i: number, j: number) => {
    const ii = ((i % p) + p) % p,
      jj = ((j % p) + p) % p;
    let s = (ii * 374761393 + jj * 668265263 + seed * 2147483647) | 0;
    s = Math.imul(s ^ (s >>> 13), 1274126177);
    return ((s ^ (s >>> 16)) >>> 0) / 4294967296;
  };
  const xi = Math.floor(x),
    yi = Math.floor(y);
  const fx = x - xi,
    fy = y - yi;
  const u = fx * fx * (3 - 2 * fx),
    v = fy * fy * (3 - 2 * fy);
  const a = h(xi, yi),
    b = h(xi + 1, yi),
    c = h(xi, yi + 1),
    d = h(xi + 1, yi + 1);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

/**
 * Tileable twill fabric: grey albedo (tinted by material colour), tangent-space normal map and
 * metallic-roughness (G = roughness, B = metalness 0). Size must be a power of two.
 */
export function fabric(size: number): { albedo: Raw; normal: Raw; mr: Raw } {
  const cell = 4; // px per thread
  const H = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = Math.floor(x / cell),
        j = Math.floor(y / cell);
      const warpUp = (((i + j) % 4) + 4) % 4 < 2;
      const fx = (x % cell) / cell,
        fy = (y % cell) / cell;
      const thread = warpUp ? Math.sin(Math.PI * fx) : Math.sin(Math.PI * fy);
      const along = warpUp ? Math.sin(Math.PI * fy) : Math.sin(Math.PI * fx);
      const fibre = noise2((x / size) * 64, (y / size) * 8, warpUp ? 64 : 8, 3) * 0.25;
      H[y * size + x] =
        0.55 * thread +
        0.25 * along +
        fibre +
        0.25 * noise2((x / size) * 16, (y / size) * 16, 16, 7);
    }
  }
  const albedo = { data: new Uint8Array(size * size * 4), width: size, height: size };
  const normal = { data: new Uint8Array(size * size * 4), width: size, height: size };
  const mr = { data: new Uint8Array(size * size * 4), width: size, height: size };
  const at = (x: number, y: number) =>
    H[(((y % size) + size) % size) * size + (((x % size) + size) % size)]!;
  const strength = 1.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const h = at(x, y);
      const mottling = noise2((x / size) * 6, (y / size) * 6, 6, 11);
      const a = toSrgb(0.68 + 0.1 * h + 0.06 * (mottling - 0.5));
      albedo.data[i] = albedo.data[i + 1] = albedo.data[i + 2] = a;
      albedo.data[i + 3] = 255;
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const l = Math.hypot(dx, dy, 1);
      normal.data[i] = Math.round((-dx / l) * 127.5 + 127.5);
      normal.data[i + 1] = Math.round((dy / l) * 127.5 + 127.5);
      normal.data[i + 2] = Math.round((1 / l) * 127.5 + 127.5);
      normal.data[i + 3] = 255;
      mr.data[i] = 255;
      mr.data[i + 1] = Math.round(255 * (0.78 + 0.12 * (1 - h) + 0.05 * (mottling - 0.5)));
      mr.data[i + 2] = 0;
      mr.data[i + 3] = 255;
    }
  }
  return { albedo, normal, mr };
}

/** Resizes (if needed) and encodes WebP. Normal maps use higher quality. */
export async function webp(
  img: Raw | Uint8Array,
  size: number,
  kind: "color" | "normal" | "data",
): Promise<Uint8Array> {
  let s =
    img instanceof Uint8Array
      ? sharp(img)
      : sharp(img.data, { raw: { width: img.width, height: img.height, channels: 4 } });
  s = s.resize(size, size, { kernel: "lanczos3" });
  const quality = kind === "normal" ? 92 : kind === "data" ? 88 : 86;
  return new Uint8Array(
    await s.webp({ quality, alphaQuality: 80, effort: 6, smartSubsample: true }).toBuffer(),
  );
}
