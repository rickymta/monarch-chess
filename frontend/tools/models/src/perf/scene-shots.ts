/**
 * Lobby scene screenshots (hall, wide hall, every interior, wardrobe panel, podium) at desktop and
 * mobile sizes, logged in with the --creds account.
 *   node src/perf/scene-shots.ts --base http://localhost:5195 --creds creds.json --prefix out/after [--port 9666]
 * Writes <prefix>-<scene>-<desktop|mobile>.png.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchChrome, Page, sleep } from "./cdp.ts";
import { authenticate } from "./perf.ts";

interface Scene {
  name: string;
  path: string;
  wheel?: number;
  click?: string;
}
const SCENES: Scene[] = [
  { name: "hall", path: "/" },
  { name: "hall-wide", path: "/", wheel: 1500 },
  { name: "interior-ghep-tran", path: "/?khu=ghep-tran" },
  { name: "interior-phong-game", path: "/?khu=phong-game" },
  { name: "interior-khan-dai", path: "/?khu=khan-dai" },
  { name: "interior-cua-hang", path: "/?khu=cua-hang" },
  { name: "interior-phong-thay-do", path: "/?khu=phong-thay-do" },
  { name: "wardrobe-panel", path: "/?khu=phong-thay-do", click: "Mở bảng" },
  { name: "podium-bang-xep-hang", path: "/?khu=bang-xep-hang" },
];

const a = process.argv.slice(2);
const arg = (n: string, d?: string) => (a.includes(n) ? a[a.indexOf(n) + 1] : d);
const base = arg("--base")!;
const prefix = arg("--prefix")!;
const port = Number(arg("--port", "9666"));
const creds = { ...JSON.parse(readFileSync(arg("--creds")!, "utf8")), created: true };

const dir = mkdtempSync(join(tmpdir(), "scenes-"));
const browser = await launchChrome({ port, userDataDir: dir });
try {
  const login = await Page.open(port);
  await authenticate(login, base, creds);
  await login.close();
  for (const [dev, w, h, dpr, mobile] of [
    ["desktop", 1440, 900, 1, false],
    ["mobile", 390, 844, 3, true],
  ] as const) {
    for (const s of SCENES) {
      const page = await Page.open(port);
      await page.emulate({ width: w, height: h, dpr, mobile });
      await page.send("Network.enable");
      await page.send("Network.setCacheDisabled", { cacheDisabled: true });
      await page.goto(`${base}${s.path}`);
      try {
        await page.waitFor(
          `document.querySelector('canvas[role="application"], .lobby-interior') && !document.querySelector('.lobby-hall__loading')`,
          60000,
        );
      } catch {
        console.error("timeout waiting for", s.name, dev);
      }
      await sleep(5000);
      if (s.click) {
        await page.evaluate(
          `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(s.click)})?.click()`,
        );
        await sleep(2000);
      }
      if (s.wheel) {
        for (let i = 0; i < s.wheel / 100; i++) {
          await page.send("Input.dispatchMouseEvent", {
            type: "mouseWheel",
            x: w / 2,
            y: h / 2,
            deltaX: 0,
            deltaY: 100,
          });
          await sleep(60);
        }
        await sleep(1000);
      }
      const out = `${prefix}-${s.name}-${dev}.png`;
      await page.screenshot(out);
      console.log("wrote", out);
      await page.close();
    }
  }
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
