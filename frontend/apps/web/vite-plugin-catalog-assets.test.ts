// @vitest-environment node
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Plugin } from "vite";
import { describe, expect, it } from "vitest";
import { catalogAssets, resolveAssetFile } from "./vite-plugin-catalog-assets";

function makeRepo(opts: { withFile: boolean }) {
  const root = mkdtempSync(join(tmpdir(), "catalog-"));
  mkdirSync(join(root, "backend-go/db/assetseed"), { recursive: true });
  mkdirSync(join(root, "assets/boards/royal/v1"), { recursive: true });
  writeFileSync(
    join(root, "backend-go/db/assetseed/catalog.json"),
    JSON.stringify([
      {
        id: "royal",
        kind: "boards",
        is_default: true,
        version: 1,
        format: "json",
        manifest: { path: "assets/boards/royal/v1/theme.json" },
      },
    ]),
  );
  if (opts.withFile)
    writeFileSync(join(root, "assets/boards/royal/v1/theme.json"), '{"light":"#fff"}');
  writeFileSync(join(root, "secret.txt"), "nope");
  return root;
}

describe("resolveAssetFile", () => {
  const root = makeRepo({ withFile: true });
  it("accepts files under assets and rejects traversal", () => {
    expect(resolveAssetFile(root, "boards/royal/v1/theme.json")).toMatch(/theme\.json$/);
    expect(resolveAssetFile(root, "../secret.txt")).toBeUndefined();
    expect(resolveAssetFile(root, "%2e%2e/secret.txt")).toBeUndefined();
    expect(resolveAssetFile(root, "%2E%2E%2Fsecret.txt")).toBeUndefined();
    expect(resolveAssetFile(root, "/etc/passwd")).toBeUndefined();
    expect(resolveAssetFile(root, "boards/../../secret.txt")).toBeUndefined();
    expect(resolveAssetFile(root, "a\0b")).toBeUndefined();
  });
});

describe("catalogAssets build", () => {
  it("emits referenced files and the manifest", async () => {
    const plugin = catalogAssets({ repoRoot: makeRepo({ withFile: true }) }) as Plugin;
    const emitted: { fileName: string; source: string | Uint8Array }[] = [];
    const ctx = {
      emitFile: (f: { fileName: string; source: string | Uint8Array }) => emitted.push(f),
      error: (m: string) => {
        throw new Error(m);
      },
    };
    const hook = plugin.generateBundle as (this: unknown) => void;
    hook.call(ctx);
    expect(emitted.map((e) => e.fileName).sort()).toEqual([
      "catalog-assets/boards/royal/v1/theme.json",
      "catalog-assets/manifest.json",
    ]);
    const manifest = JSON.parse(
      String(emitted.find((e) => e.fileName.endsWith("manifest.json"))!.source),
    );
    expect(Object.keys(manifest)).toEqual(["royal"]);
  });

  it("fails clearly when a referenced file is missing", () => {
    const plugin = catalogAssets({ repoRoot: makeRepo({ withFile: false }) }) as Plugin;
    const ctx = {
      emitFile: () => {},
      error: (m: string) => {
        throw new Error(m);
      },
    };
    const hook = plugin.generateBundle as (this: unknown) => void;
    expect(() => hook.call(ctx)).toThrow(/catalog asset missing.*boards\/royal\/v1\/theme\.json/);
  });
});
