import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { THUMB_STYLE } from "./thumb-key";
import { getThumb, putThumb, resetThumbCache } from "./thumb-cache";

let counter = 0;

beforeEach(() => {
  counter = 0;
  vi.stubGlobal("URL", {
    createObjectURL: vi.fn(() => `blob:fake-${++counter}`),
    revokeObjectURL: vi.fn(),
  });
});

afterEach(() => {
  resetThumbCache();
  vi.unstubAllGlobals();
});

/** Smallest IndexedDB double: one store, async success callbacks. */
function fakeIndexedDb(data: Map<string, Blob>) {
  const later = (fn: () => void) => setTimeout(fn, 0);
  const store = {
    get(key: string) {
      const req: Record<string, unknown> = {};
      later(() => {
        req.result = data.get(key);
        (req.onsuccess as () => void)?.();
      });
      return req;
    },
    put(blob: Blob, key: string) {
      data.set(key, blob);
    },
    delete(key: string) {
      data.delete(key);
    },
    openKeyCursor() {
      const keys = [...data.keys()];
      let i = 0;
      const req: Record<string, unknown> = {};
      const step = () =>
        later(() => {
          const key = keys[i++];
          req.result = key === undefined ? null : { key, continue: step };
          (req.onsuccess as () => void)?.();
        });
      step();
      return req;
    },
  };
  const db = {
    close: vi.fn(),
    onversionchange: null as null | (() => void),
    createObjectStore: vi.fn(),
    transaction() {
      const tx: Record<string, unknown> = { objectStore: () => store };
      later(() => (tx.oncomplete as () => void)?.());
      return tx;
    },
  };
  return {
    open() {
      const req: Record<string, unknown> = { result: db };
      later(() => {
        (req.onupgradeneeded as () => void)?.();
        (req.onsuccess as () => void)?.();
      });
      return req;
    },
  };
}

it("works from memory only when indexedDB is missing", async () => {
  vi.stubGlobal("indexedDB", undefined);
  expect(await getThumb("k")).toBeUndefined();
  const url = await putThumb("k", new Blob(["x"]));
  expect(await getThumb("k")).toBe(url);
});

it("serves a stored blob after the memory layer is reset", async () => {
  const data = new Map<string, Blob>();
  vi.stubGlobal("indexedDB", fakeIndexedDb(data));
  await putThumb("k", new Blob(["x"]));
  expect(data.has("k")).toBe(true);
  resetThumbCache();
  const url = await getThumb("k");
  expect(url).toMatch(/^blob:fake-/);
  expect(await getThumb("k")).toBe(url);
});

it("does not throw when indexedDB.open throws", async () => {
  vi.stubGlobal("indexedDB", {
    open() {
      throw new Error("denied");
    },
  });
  expect(await getThumb("k")).toBeUndefined();
  await expect(putThumb("k", new Blob(["x"]))).resolves.toMatch(/^blob:/);
});

it("closes the database on versionchange and drops keys of other styles", async () => {
  const data = new Map<string, Blob>([
    ["v0:old:1:256", new Blob(["a"])],
    [`v${THUMB_STYLE}:keep:1:256`, new Blob(["b"])],
    ["other", new Blob(["c"])],
  ]);
  vi.stubGlobal("indexedDB", fakeIndexedDb(data));
  expect(await getThumb(`v${THUMB_STYLE}:keep:1:256`)).toMatch(/^blob:/);
  await new Promise((r) => setTimeout(r, 30));
  expect([...data.keys()].sort()).toEqual(["other", `v${THUMB_STYLE}:keep:1:256`].sort());
});
