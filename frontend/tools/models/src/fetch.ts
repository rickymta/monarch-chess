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
];

async function fetchPack(p: Pack): Promise<void> {
  const dir = resolve(CACHE_DIR, p.dir);
  const zip = resolve(dir, "pack.zip");
  mkdirSync(dir, { recursive: true });
  if (!existsSync(zip) || sha256(readFileSync(zip)) !== p.sha256) {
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
    if (got !== p.sha256) throw new Error(`${p.dir}: sha256 ${got} != ${p.sha256} (pack updated?)`);
    writeFileSync(zip, bin);
  }
  execFileSync("unzip", ["-q", "-o", zip, "-d", dir]);
  console.log(`${p.dir}: ok`);
}

function sha256(b: Uint8Array): string {
  return createHash("sha256").update(b).digest("hex");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const p of PACKS) await fetchPack(p);
}
