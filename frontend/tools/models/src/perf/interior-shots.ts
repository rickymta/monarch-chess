/**
 * Screenshots of every interior zone, logged in (desktop 1440x900 and mobile 390x844@3x).
 *   node src/perf/interior-shots.ts --base http://localhost:5198 --creds creds.json --prefix out/interior-v1 [--zones a,b] [--port 9556]
 * Writes <prefix>-<zone>-<desktop|mobile>.png.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchChrome, Page, sleep } from "./cdp.ts";
import { authenticate } from "./perf.ts";

const a = process.argv.slice(2);
const arg = (n: string, d?: string) => (a.includes(n) ? a[a.indexOf(n) + 1] : d);
const base = arg("--base")!;
const prefix = arg("--prefix")!;
const port = Number(arg("--port", "9556"));
const zones = arg("--zones", "ghep-tran,phong-game,khan-dai,cua-hang,phong-thay-do")!.split(",");
const creds = { ...JSON.parse(readFileSync(arg("--creds")!, "utf8")), created: true };

const dir = mkdtempSync(join(tmpdir(), "interior-"));
const browser = await launchChrome({ port, userDataDir: dir });
try {
  const login = await Page.open(port);
  await authenticate(login, base, creds);
  await login.close();
  for (const zone of zones) {
    for (const [name, w, h, dpr, mobile] of [
      ["desktop", 1440, 900, 1, false],
      ["mobile", 390, 844, 3, true],
    ] as const) {
      const page = await Page.open(port);
      await page.emulate({ width: w, height: h, dpr, mobile });
      await page.send("Network.enable");
      await page.send("Network.setCacheDisabled", { cacheDisabled: true });
      // Count GL draw calls (all passes) per frame.
      await page.send("Page.addScriptToEvaluateOnNewDocument", {
        source: `window.__draws=0;for(const C of [WebGL2RenderingContext,WebGLRenderingContext])for(const n of ["drawElements","drawArrays","drawElementsInstanced","drawArraysInstanced"]){const o=C.prototype[n];C.prototype[n]=function(...a){window.__draws++;return o.apply(this,a)}}window.__frames=0;const r=requestAnimationFrame;(function t(){window.__frames++;r(t)})();`,
      });
      await page.goto(`${base}/?khu=${zone}`);
      await page.waitFor(`document.querySelector('canvas[role="application"]')`, 60000);
      await sleep(12000); // load, fade, greeting
      const f0 = await page.evaluate<number>("window.__frames");
      await page.evaluate("window.__draws=0");
      await sleep(1000);
      const f1 = await page.evaluate<number>("window.__frames");
      const draws = await page.evaluate<number>("window.__draws");
      console.log(zone, name, "draw calls/frame", Math.round(draws / Math.max(1, f1 - f0)));
      await page.screenshot(`${prefix}-${zone}-${name}.png`);
      console.log("wrote", `${prefix}-${zone}-${name}.png`);
      await page.close();
    }
  }
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
