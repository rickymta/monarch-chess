/**
 * Downloads the free (Standard) CC0 Quaternius packs the character pipeline is built from into
 * `.cache/` and checks their SHA-256. No account or payment: the free files are served by
 * itch.io's public download endpoint for $0 "name your own price" items.
 *
 *   node src/fetch.ts
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { CACHE_DIR } from "./paths.ts";

interface Pack {
  dir: string;
  page: string;
  uploadId: number;
  sha256: string;
  license: string;
}

export const PACKS: readonly Pack[] = [
  {
    dir: "ubc",
    page: "https://quaternius.itch.io/universal-base-characters",
    uploadId: 15861669, // "Universal Base Characters[Standard].zip", 122 MB
    sha256: "fdbf1804c90dfc1ea03e992bff7da2dfd1a79318e13270a660180f9308455f40",
    license: "CC0 1.0",
  },
  {
    dir: "ual",
    page: "https://quaternius.itch.io/universal-animation-library",
    uploadId: 17958403, // "Universal Animation Library[Standard].zip", 15 MB
    sha256: "cc73fc4e495b82958207316596317a3f40b9fa38065bde1027937452da537724",
    license: "CC0 1.0",
  },
  {
    dir: "props",
    page: "https://quaternius.itch.io/fantasy-props-megakit",
    uploadId: 13887750, // "Fantasy Props MegaKit[Standard].zip", 143 MB
    sha256: "8b6f7e806d222e585478f0e1bdc6b271bbc7bc6f84dd6af8ca703a7c64f0cb1e",
    license: "CC0 1.0",
  },
  {
    dir: "nature",
    page: "https://quaternius.itch.io/stylized-nature-megakit",
    uploadId: 11055123, // "Stylized Nature MegaKit[Standard].zip", 99 MB
    sha256: "298f6732b872e4cf7b30e6e7abf9641c7f6dc6b326df37ac089533ed7e3d58c9",
    license: "CC0 1.0",
  },
];

async function fetchPack(p: Pack): Promise<void> {
  const dir = resolve(CACHE_DIR, p.dir);
  const zip = resolve(dir, "pack.zip");
  mkdirSync(dir, { recursive: true });
  if (!existsSync(zip) || (p.sha256 && sha256(readFileSync(zip)) !== p.sha256)) {
    const page = await fetch(p.page);
    const cookie = page.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const html = await page.text();
    const csrf = /name="csrf_token" value="([^"]+)"/.exec(html)?.[1];
    if (!csrf) throw new Error(`no csrf token on ${p.page}`);
    const res = await fetch(`${p.page}/file/${p.uploadId}?source=game_download`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie },
      body: new URLSearchParams({ csrf_token: csrf }),
    });
    const { url } = (await res.json()) as { url?: string };
    if (!url) throw new Error(`itch.io refused the download of ${p.page}`);
    const bin = new Uint8Array(await (await fetch(url)).arrayBuffer());
    const got = sha256(bin);
    if (p.sha256 && got !== p.sha256)
      throw new Error(`${p.dir}: sha256 ${got} != ${p.sha256} (pack updated?)`);
    writeFileSync(zip, bin);
  }
  execFileSync("unzip", ["-q", "-n", zip, "-d", dir]); // -n: some packs ship read-only files
  console.log(`${p.dir}: ok`);
}

function sha256(b: Uint8Array): string {
  return createHash("sha256").update(b).digest("hex");
}

/** Poly Haven (CC0) textures at 1k (colour, OpenGL normal, AO/rough/metal) and one HDRI. */
export const POLYHAVEN = {
  textures: [
    "marble_01",
    "herringbone_parquet",
    "dark_wood",
    "velour_velvet",
    "beige_wall_001",
    "granite_tile",
  ],
  hdris: ["ballroom"],
} as const;

interface PhFile {
  url: string;
  md5: string;
}

async function fetchPolyHaven(): Promise<void> {
  const dir = resolve(CACHE_DIR, "polyhaven");
  mkdirSync(dir, { recursive: true });
  const get = async (f: PhFile) => {
    const out = resolve(dir, f.url.split("/").pop()!);
    if (existsSync(out) && createHash("md5").update(readFileSync(out)).digest("hex") === f.md5)
      return;
    const bin = new Uint8Array(await (await fetch(f.url)).arrayBuffer());
    const md5 = createHash("md5").update(bin).digest("hex");
    if (md5 !== f.md5) throw new Error(`${f.url}: md5 ${md5} != ${f.md5}`);
    writeFileSync(out, bin);
  };
  for (const id of POLYHAVEN.textures) {
    const files = (await (await fetch(`https://api.polyhaven.com/files/${id}`)).json()) as Record<
      string,
      Record<string, Record<string, PhFile>>
    >;
    const pick = (keys: string[]) => {
      const k = keys.find((x) => files[x]?.["1k"]);
      if (!k) throw new Error(`${id}: none of ${keys.join("/")} at 1k`);
      return files[k]!["1k"]!.jpg ?? files[k]!["1k"]!.png!;
    };
    await get(pick(["Diffuse", "col_01", "diff"]));
    await get(pick(["nor_gl"]));
    await get(pick(["arm"]));
    console.log(`polyhaven ${id}: ok`);
  }
  for (const id of POLYHAVEN.hdris) {
    const files = (await (await fetch(`https://api.polyhaven.com/files/${id}`)).json()) as {
      hdri: Record<string, { hdr: PhFile }>;
    };
    await get(files.hdri["1k"]!.hdr);
    console.log(`polyhaven ${id}: ok`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const p of PACKS) await fetchPack(p);
  await fetchPolyHaven();
}
