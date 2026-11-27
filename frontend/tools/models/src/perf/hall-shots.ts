/**
 * Screenshots of the logged-in lobby hall (desktop 1440x900 and mobile 390x844@3x).
 *   node src/perf/hall-shots.ts --base http://localhost:5195 --creds creds.json --prefix out/after [--wheel -600] [--port 9555]
 * Writes <prefix>-desktop.png and <prefix>-mobile.png. --wheel sends mouse-wheel ticks over the
 * canvas (negative = zoom in) so the character is prominent.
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
const port = Number(arg("--port", "9555"));
const wheel = Number(arg("--wheel", "0"));
const creds = { ...JSON.parse(readFileSync(arg("--creds")!, "utf8")), created: true };

const dir = mkdtempSync(join(tmpdir(), "hall-"));
const browser = await launchChrome({ port, userDataDir: dir });
try {
  const login = await Page.open(port);
  await authenticate(login, base, creds);
  await login.close();
  for (const [name, w, h, dpr, mobile] of [
    ["desktop", 1440, 900, 1, false],
    ["mobile", 390, 844, 3, true],
  ] as const) {
    const page = await Page.open(port);
    await page.emulate({ width: w, height: h, dpr, mobile });
    await page.send("Network.enable");
    await page.send("Network.setCacheDisabled", { cacheDisabled: true });
    await page.goto(`${base}/`);
    await page.waitFor(`document.querySelector('canvas[role="application"]')`, 60000);
    await sleep(6000); // models + animations
    if (wheel) {
      for (let i = 0; i < Math.abs(wheel) / 100; i++) {
        await page.send("Input.dispatchMouseEvent", {
          type: "mouseWheel",
          x: w / 2,
          y: h / 2,
          deltaX: 0,
          deltaY: Math.sign(wheel) * 100,
        });
        await sleep(60);
      }
      await sleep(800);
    }
    await page.screenshot(`${prefix}-${name}.png`);
    console.log("wrote", `${prefix}-${name}.png`);
    await page.close();
  }
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
