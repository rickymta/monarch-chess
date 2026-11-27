/**
 * Screenshot a URL with headless Chrome.
 *   node src/perf/shoot.ts <url> <out.png> [--w 1440 --h 900 --dpr 1 --mobile] [--wait-expr "window.__viewerReady"] [--settle 500]
 *   node src/perf/shoot.ts --batch shots.json [--port 9333]   # [{url,out,w,h,dpr,mobile,waitExpr,settle}, ...]
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gpuInfo, launchChrome, Page, sleep } from "./cdp.ts";

export interface Shot {
  url: string;
  out: string;
  w?: number;
  h?: number;
  dpr?: number;
  mobile?: boolean;
  waitExpr?: string;
  settle?: number;
}

export async function shootAll(shots: Shot[], port = 9333): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "shoot-"));
  const browser = await launchChrome({ port, userDataDir: dir });
  let gpu = "";
  try {
    for (const s of shots) {
      const page = await Page.open(port);
      const w = s.w ?? 1440;
      const h = s.h ?? 900;
      await page.emulate({ width: w, height: h, dpr: s.dpr ?? 1, mobile: s.mobile });
      await page.goto(s.url);
      if (!gpu) gpu = await gpuInfo(page);
      if (s.waitExpr) await page.waitFor(s.waitExpr, 60000);
      await sleep(s.settle ?? 500);
      await page.screenshot(s.out);
      console.log("wrote", s.out);
      await page.close();
    }
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
  return gpu;
}

function arg(a: string[], name: string): string | undefined {
  const i = a.indexOf(name);
  return i >= 0 ? a[i + 1] : undefined;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = process.argv.slice(2);
  const port = Number(arg(a, "--port") ?? 9333);
  let shots: Shot[];
  const batch = arg(a, "--batch");
  if (batch) shots = JSON.parse(readFileSync(batch, "utf8"));
  else {
    const [url, out] = a;
    shots = [
      {
        url: url!,
        out: out!,
        w: Number(arg(a, "--w") ?? 1440),
        h: Number(arg(a, "--h") ?? 900),
        dpr: Number(arg(a, "--dpr") ?? 1),
        mobile: a.includes("--mobile"),
        waitExpr: arg(a, "--wait-expr"),
        settle: Number(arg(a, "--settle") ?? 500),
      },
    ];
  }
  console.log("GPU:", await shootAll(shots, port));
}
