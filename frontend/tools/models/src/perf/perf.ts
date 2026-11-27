/**
 * Lobby performance probe (headless Chrome over CDP, counts WebGL draw calls / triangles).
 *
 *   node src/perf/perf.ts --base http://localhost:5195 --label after --creds creds.json \
 *        --out after.json [--runs 3] [--profiles desktop,mobile] [--gpu metal|swiftshader] [--port 9444]
 *   node src/perf/perf.ts --table before.json after.json     # markdown comparison
 *
 * The first run registers a test account through the app's /dang-ky page (credentials are written
 * to --creds, outside the repo) and later runs log in through /dang-nhap. The measured page load
 * uses a disabled HTTP cache, so /models bytes are real transfer sizes.
 * Phases: load -> 2 s settle -> 10 s idle -> 10 s holding "W" (walk). The app only needs to run
 * with an API reachable at the same origin (see the proxy note in README of the task).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gpuInfo, launchChrome, Page, sleep } from "./cdp.ts";

interface Profile {
  width: number;
  height: number;
  dpr: number;
  mobile: boolean;
  cpuThrottle: number;
}
const PROFILES: Record<string, Profile> = {
  desktop: { width: 1440, height: 900, dpr: 1, mobile: false, cpuThrottle: 1 },
  mobile: { width: 390, height: 844, dpr: 3, mobile: true, cpuThrottle: 4 },
};

const counter = (extraReady: string) => `(() => {
  performance.setResourceTimingBufferSize(10000);
  const st = (window.__perf = { draws: 0, tris: 0, ticks: [], firstHallFrame: null });
  const tri = (mode, count) => (mode === 4 ? count / 3 : mode === 5 || mode === 6 ? Math.max(0, count - 2) : 0);
  for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) {
    const wrap = (name, f) => {
      const o = C.prototype[name];
      if (!o) return;
      C.prototype[name] = function (...a) { st.draws++; st.tris += f(...a); return o.apply(this, a); };
    };
    wrap('drawElements', (m, c) => tri(m, c));
    wrap('drawArrays', (m, f, c) => tri(m, c));
    wrap('drawElementsInstanced', (m, c, t, o, n) => tri(m, c) * n);
    wrap('drawArraysInstanced', (m, f, c, n) => tri(m, c) * n);
    wrap('drawRangeElements', (m, s, e, c) => tri(m, c));
  }
  const rec = (ts) => {
    st.ticks.push([ts, st.draws, st.tris]);
    if (st.firstHallFrame === null && st.draws > 0 && document.querySelector('canvas[role="application"]') && !document.querySelector('.lobby-hall__loading') && (${extraReady})) st.firstHallFrame = ts;
    st.draws = 0; st.tris = 0;
    requestAnimationFrame(rec);
  };
  requestAnimationFrame(rec);
})()`;

interface Creds {
  email: string;
  password: string;
  created: boolean;
}
type Tick = [number, number, number];

async function setInput(page: Page, selector: string, value: string) {
  await page.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
}

export async function authenticate(page: Page, base: string, creds: Creds) {
  if (!creds.created) {
    await page.goto(`${base}/dang-ky`);
    await page.waitFor(`document.querySelector('input[type=password]')`);
    await setInput(page, "input[autocomplete=nickname]", "Perf Tester");
    await setInput(page, "input[type=email]", creds.email);
    await setInput(page, "input[type=password]", creds.password);
    await page.evaluate(`document.querySelector('form button[type=submit]').click()`);
  } else {
    await page.goto(`${base}/dang-nhap`);
    await page.waitFor(`document.querySelector('input[type=password]')`);
    await setInput(page, "input[type=email]", creds.email);
    await setInput(page, "input[type=password]", creds.password);
    await page.evaluate(`document.querySelector('form button[type=submit]').click()`);
  }
  await page.waitFor(`!location.pathname.startsWith('/dang-')`, 20000);
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? NaN;
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const median = (xs: number[]) => pct(xs, 0.5);

function phaseStats(ticks: Tick[], t0: number, t1: number) {
  const f = ticks.filter((t) => t[0] >= t0 && t[0] < t1);
  const dts = f.slice(1).map((t, i) => t[0] - f[i]![0]);
  const drawn = f.filter((t) => t[1] > 0);
  return {
    fps: (f.length / (t1 - t0)) * 1000,
    renderedFps: (drawn.length / (t1 - t0)) * 1000,
    frameP95Ms: pct(dts, 0.95),
    frameMeanMs: mean(dts),
    drawCalls: mean(drawn.map((t) => t[1])),
    triangles: mean(drawn.map((t) => t[2])),
  };
}

async function runOnce(
  base: string,
  port: number,
  name: string,
  creds: Creds,
  gpu: "metal" | "swiftshader",
  opts: { path: string; walk: boolean },
) {
  const p = PROFILES[name]!;
  const dir = mkdtempSync(join(tmpdir(), "perf-"));
  const browser = await launchChrome({ port, userDataDir: dir, gpu });
  try {
    // 1. authenticate (desktop viewport, same profile -> shared cookies)
    const login = await Page.open(port);
    await authenticate(login, base, creds);
    creds.created = true;
    await login.close();

    // 2. measured page
    const page = await Page.open(port);
    await page.emulate({
      width: p.width,
      height: p.height,
      dpr: p.dpr,
      mobile: p.mobile,
      cpuThrottle: p.cpuThrottle,
    });
    await page.send("Network.enable");
    await page.send("Network.setCacheDisabled", { cacheDisabled: true });
    await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: counter(
        opts.path.includes("khu=") ? "document.querySelector('.lobby-interior__name')" : "true",
      ),
    });
    await page.goto(`${base}${opts.path}`);
    await page.waitFor(`window.__perf && window.__perf.firstHallFrame !== null`, 90000);
    await sleep(3000);
    await sleep(2000);

    const now = () => page.evaluate<number>("performance.now()");
    const gpuName = await gpuInfo(page);
    const quality = await page.evaluate<Record<string, unknown>>(
      `({ narrow: matchMedia('(max-width: 767px)').matches, cores: navigator.hardwareConcurrency, dpr: devicePixelRatio, w: innerWidth })`,
    );
    const idle0 = await now();
    await sleep(10000);
    const idle1 = await now();

    await page.evaluate(
      `(() => { const c = document.querySelector('canvas[role="application"]'); c && c.focus(); })()`,
    );
    await page.key("keyDown", "KeyW", "w", 87);
    const walk0 = await now();
    await sleep(opts.walk ? 10000 : 1000);
    const walk1 = await now();
    await page.key("keyUp", "KeyW", "w", 87);

    const ticks = await page.evaluate<Tick[]>("window.__perf.ticks");
    const hallFrame = await page.evaluate<number>("window.__perf.firstHallFrame");
    const res = await page.evaluate<{ name: string; end: number; transfer: number; enc: number }[]>(
      `performance.getEntriesByType('resource').filter(e => /\\/models\\/(characters|env)\\/[^?]*\\.(glb|hdr|json)/.test(e.name)).map(e => ({ name: e.name, end: e.responseEnd, transfer: e.transferSize, enc: e.encodedBodySize }))`,
    );
    const pageTotal = await page.evaluate<number>(
      "performance.getEntriesByType('resource').reduce((a, e) => a + e.transferSize, 0) + (performance.getEntriesByType('navigation')[0]?.transferSize ?? 0)",
    );
    const modelsEnd = res.length ? Math.max(...res.map((r) => r.end)) : 0;
    const charFrame = ticks.find((t) => t[0] >= modelsEnd && t[1] > 0)?.[0] ?? hallFrame;
    await page.send("HeapProfiler.collectGarbage").catch(() => {});
    const metrics = (await page.send("Performance.getMetrics").catch(() => ({ metrics: [] }))) as {
      metrics?: { name: string; value: number }[];
    };
    const heap = metrics.metrics?.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0;
    await page.send("Performance.enable").catch(() => {});
    const heap2 = await page.evaluate<number>(
      "performance.memory ? performance.memory.usedJSHeapSize : 0",
    );
    await page.close();
    return {
      profile: name,
      gpu: gpuName,
      quality,
      firstHallFrameMs: hallFrame,
      charReadyMs: res.length ? charFrame : hallFrame,
      modelsFiles: res.map((r) => ({
        file: r.name.split("/models/")[1],
        transfer: r.transfer,
        encoded: r.enc,
      })),
      charactersKB:
        res
          .filter((r) => r.name.includes("/models/characters/"))
          .reduce((a, r) => a + r.transfer, 0) / 1024,
      envKB:
        res.filter((r) => r.name.includes("/models/env/")).reduce((a, r) => a + r.transfer, 0) /
        1024,
      pageTotalKB: pageTotal / 1024,
      modelsTransferBytes: res.reduce((a, r) => a + r.transfer, 0),
      modelsEncodedBytes: res.reduce((a, r) => a + r.enc, 0),
      idle: phaseStats(ticks, idle0, idle1),
      walk: phaseStats(ticks, walk0, walk1),
      heapMB: Math.max(heap, heap2) / 1048576,
    };
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : "-");

type Run = Awaited<ReturnType<typeof runOnce>>;
type Summary = ReturnType<typeof summarise>;

function summarise(runs: Run[]) {
  const m = (get: (r: Run) => number) => median(runs.map(get));
  return {
    runs: runs.length,
    charReadyMs: m((r) => r.charReadyMs),
    firstHallFrameMs: m((r) => r.firstHallFrameMs),
    modelsEncodedKB: m((r) => r.modelsEncodedBytes) / 1024,
    modelsTransferKB: m((r) => r.modelsTransferBytes) / 1024,
    charactersKB: m((r) => r.charactersKB),
    envKB: m((r) => r.envKB),
    pageTotalKB: m((r) => r.pageTotalKB),
    idleFps: m((r) => r.idle.fps),
    idleRenderedFps: m((r) => r.idle.renderedFps),
    idleP95: m((r) => r.idle.frameP95Ms),
    idleDraws: m((r) => r.idle.drawCalls),
    idleTris: m((r) => r.idle.triangles),
    walkFps: m((r) => r.walk.fps),
    walkRenderedFps: m((r) => r.walk.renderedFps),
    walkP95: m((r) => r.walk.frameP95Ms),
    walkDraws: m((r) => r.walk.drawCalls),
    walkTris: m((r) => r.walk.triangles),
    heapMB: m((r) => r.heapMB),
  };
}

function table(files: string[]) {
  const data = files.map((f) => JSON.parse(readFileSync(f, "utf8")));
  for (const profile of Object.keys(data[0].profiles)) {
    console.log(
      `\n### ${profile}  (GPU: ${data[0].profiles[profile].runs[0].gpu}; runs: ${data.map((d) => d.profiles[profile]?.runs.length).join("/")})\n`,
    );
    console.log(`| metric | ${data.map((d) => d.label).join(" | ")} |`);
    console.log(`|---|${data.map(() => "---").join("|")}|`);
    const rows: [string, (s: Summary) => string][] = [
      ["character ready (ms from nav start)", (s) => f1(s.charReadyMs)],
      ["first drawn frame, env ready (ms)", (s) => f1(s.firstHallFrameMs)],
      ["/models/characters KB (transfer)", (s) => f1(s.charactersKB)],
      ["/models/env KB (transfer)", (s) => f1(s.envKB)],
      ["page total transfer KB (incl. dev modules)", (s) => f1(s.pageTotalKB)],
      ["FPS idle (rAF)", (s) => f1(s.idleFps)],
      ["rendered frames/s idle", (s) => f1(s.idleRenderedFps)],
      ["p95 frame ms idle", (s) => f1(s.idleP95)],
      ["draw calls/frame idle", (s) => f1(s.idleDraws)],
      ["triangles/frame idle", (s) => Math.round(s.idleTris).toString()],
      ["FPS walk (rAF)", (s) => f1(s.walkFps)],
      ["rendered frames/s walk", (s) => f1(s.walkRenderedFps)],
      ["p95 frame ms walk", (s) => f1(s.walkP95)],
      ["draw calls/frame walk", (s) => f1(s.walkDraws)],
      ["triangles/frame walk", (s) => Math.round(s.walkTris).toString()],
      ["JS heap (MB)", (s) => f1(s.heapMB)],
    ];
    for (const [n, fn] of rows)
      console.log(`| ${n} | ${data.map((d) => fn(d.profiles[profile].summary)).join(" | ")} |`);
  }
}

function arg(a: string[], name: string) {
  const i = a.indexOf(name);
  return i >= 0 ? a[i + 1] : undefined;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = process.argv.slice(2);
  if (a[0] === "--table") table(a.slice(1));
  else {
    const base = arg(a, "--base")!;
    const label = arg(a, "--label") ?? "run";
    const credsPath = arg(a, "--creds")!;
    const out = arg(a, "--out")!;
    const runs = Number(arg(a, "--runs") ?? 2);
    const port = Number(arg(a, "--port") ?? 9444);
    const gpu = (arg(a, "--gpu") ?? "metal") as "metal" | "swiftshader";
    const path = arg(a, "--path") ?? "/";
    const profiles = (arg(a, "--profiles") ?? "desktop,mobile").split(",");
    const creds = existsSync(credsPath)
      ? { ...JSON.parse(readFileSync(credsPath, "utf8")), created: true }
      : {
          email: `perf-${Date.now()}@example.test`,
          password: randomBytes(12).toString("base64url"),
          created: false,
        };
    if (!creds.created)
      writeFileSync(credsPath, JSON.stringify({ email: creds.email, password: creds.password }), {
        mode: 0o600,
      });
    const result: {
      label: string;
      base: string;
      profiles: Record<string, { runs: Run[]; summary: Summary }>;
    } = {
      label,
      base,
      profiles: {},
    };
    for (const name of profiles) {
      const rs = [];
      for (let i = 0; i < runs; i++) {
        console.error(`[${label}] ${name} run ${i + 1}/${runs}`);
        rs.push(
          await runOnce(base, port, name, creds, gpu, { path, walk: !a.includes("--no-walk") }),
        );
      }
      result.profiles[name] = { runs: rs, summary: summarise(rs) };
    }
    writeFileSync(out, JSON.stringify(result, null, 2));
    table([out]);
  }
}
