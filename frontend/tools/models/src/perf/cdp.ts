/** Minimal Chrome DevTools Protocol client (Node 26: built-in WebSocket + fetch, no deps). */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Browser {
  port: number;
  proc: ChildProcess;
  close(): Promise<void>;
}

/** Launch headless Chrome with a remote-debugging port. `gpu`: "metal" (default) or "swiftshader". */
export async function launchChrome(opts: {
  port: number;
  userDataDir: string;
  gpu?: "metal" | "swiftshader";
  extraArgs?: string[];
}): Promise<Browser> {
  const gpu = opts.gpu ?? "metal";
  const args = [
    "--headless=new",
    `--remote-debugging-port=${opts.port}`,
    `--user-data-dir=${opts.userDataDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--enable-unsafe-swiftshader",
    ...(gpu === "metal"
      ? ["--use-angle=metal"]
      : ["--use-angle=swiftshader", "--use-gl=angle", "--ignore-gpu-blocklist"]),
    ...(opts.extraArgs ?? []),
    "about:blank",
  ];
  const proc = spawn(CHROME, args, { stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${opts.port}/json/version`);
      if (r.ok) break;
    } catch {
      // not up yet
    }
    await sleep(100);
    if (i === 99) throw new Error("Chrome did not start");
  }
  return {
    port: opts.port,
    proc,
    async close() {
      proc.kill("SIGTERM");
      await new Promise((r) => (proc.exitCode !== null ? r(0) : proc.once("exit", r)));
    },
  };
}

interface EvalResult {
  exceptionDetails?: { text: string; exception?: { description?: string } };
  result: { value?: unknown };
}
type Listener = (params: Record<string, unknown>) => void;

export class Page {
  private id = 0;
  private pending = new Map<number, { res: (v: never) => void; rej: (e: Error) => void }>();
  private listeners = new Map<string, Set<Listener>>();
  private ws: WebSocket;
  readonly targetId: string;
  private port: number;
  private constructor(ws: WebSocket, targetId: string, port: number) {
    this.ws = ws;
    this.targetId = targetId;
    this.port = port;
    ws.addEventListener("message", (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.id !== undefined) {
        const p = this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id);
        if (m.error) p.rej(new Error(`${m.error.message} (${m.error.code})`));
        else p.res(m.result as never);
      } else if (m.method) {
        this.listeners.get(m.method)?.forEach((l) => l(m.params));
      }
    });
  }

  /** Open a new tab (about:blank) in the browser on `port`. */
  static async open(port: number): Promise<Page> {
    const r = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" });
    const t = (await r.json()) as { id: string; webSocketDebuggerUrl: string };
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise<void>((res, rej) => {
      ws.addEventListener("open", () => res());
      ws.addEventListener("error", () => rej(new Error("ws error")));
    });
    const p = new Page(ws, t.id, port);
    await p.send("Page.enable");
    await p.send("Runtime.enable");
    return p;
  }

  send<T = unknown>(method: string, params: object = {}): Promise<T> {
    const id = ++this.id;
    return new Promise<T>((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method: string, fn: Listener): () => void {
    let s = this.listeners.get(method);
    if (!s) this.listeners.set(method, (s = new Set()));
    s.add(fn);
    return () => s.delete(fn);
  }

  once(method: string, timeoutMs = 30000): Promise<Record<string, unknown>> {
    return new Promise((res, rej) => {
      const t = setTimeout(() => (off(), rej(new Error(`timeout waiting ${method}`))), timeoutMs);
      const off = this.on(method, (p) => (clearTimeout(t), off(), res(p)));
    });
  }

  /** Evaluate an expression (awaits promises) and return its JSON value. */
  async evaluate<T = unknown>(expression: string): Promise<T> {
    const r = await this.send<EvalResult>("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails)
      throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value as T;
  }

  /** Poll an expression until truthy. */
  async waitFor(expression: string, timeoutMs = 60000, intervalMs = 100): Promise<void> {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      try {
        if (await this.evaluate(`!!(${expression})`)) return;
      } catch {
        // page not ready, retry
      }
      await sleep(intervalMs);
    }
    throw new Error(`timeout waiting for: ${expression}`);
  }

  async goto(url: string, timeoutMs = 60000): Promise<void> {
    const loaded = this.once("Page.loadEventFired", timeoutMs);
    await this.send("Page.navigate", { url });
    await loaded;
  }

  async emulate(o: {
    width: number;
    height: number;
    dpr: number;
    mobile?: boolean;
    cpuThrottle?: number;
  }) {
    await this.send("Emulation.setDeviceMetricsOverride", {
      width: o.width,
      height: o.height,
      deviceScaleFactor: o.dpr,
      mobile: !!o.mobile,
    });
    if (o.mobile) {
      await this.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
      await this.send("Emulation.setUserAgentOverride", {
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
        platform: "iPhone",
      });
    }
    if (o.cpuThrottle && o.cpuThrottle > 1)
      await this.send("Emulation.setCPUThrottlingRate", { rate: o.cpuThrottle });
  }

  async screenshot(outPath: string): Promise<void> {
    const r = await this.send<{ data: string }>("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, Buffer.from(r.data, "base64"));
  }

  async key(type: "keyDown" | "keyUp", code: string, key: string, vk: number) {
    await this.send("Input.dispatchKeyEvent", {
      type,
      code,
      key,
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
      ...(type === "keyDown" && key.length === 1 ? { text: key } : {}),
    });
  }

  async close(): Promise<void> {
    try {
      await fetch(`http://127.0.0.1:${this.port}/json/close/${this.targetId}`);
    } catch {
      // target already gone
    }
    this.ws.close();
  }
}

export async function gpuInfo(page: Page): Promise<string> {
  return page.evaluate(`(() => {
    const c = document.createElement('canvas'); const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return 'no-webgl';
    const e = gl.getExtension('WEBGL_debug_renderer_info');
    return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown';
  })()`);
}
export { sleep };
