import { describe, expect, it } from "vitest";
import { boardThemeUrl, buildManifest, pieceImageUrl, pieceModel } from "./assets";
import type { SeedItem } from "./types";

const codes = ["wp", "wn", "wb", "wr", "wq", "wk", "bp", "bn", "bb", "br", "bq", "bk"] as const;
const nodes = Object.fromEntries(codes.map((c) => [c, c])) as Record<
  (typeof codes)[number],
  string
>;
const images = (id: string) =>
  Object.fromEntries(codes.map((c) => [c, `assets/pieces2d/${id}/v1/${c}.webp`])) as Record<
    (typeof codes)[number],
    string
  >;

const fixture: SeedItem[] = [
  {
    id: "classic",
    kind: "pieces3d",
    is_default: true,
    version: 1,
    format: "glb",
    manifest: { path: "assets/pieces3d/classic/v1/model.glb", nodes },
  },
  {
    id: "ink-classic",
    kind: "pieces2d",
    is_default: true,
    version: 1,
    format: "webp",
    manifest: { images: images("ink-classic") },
  },
  {
    id: "royal",
    kind: "boards",
    is_default: true,
    version: 1,
    format: "json",
    manifest: { path: "assets/boards/royal/v1/theme.json" },
  },
  {
    id: "other2d",
    kind: "pieces2d",
    version: 2,
    format: "webp",
    manifest: { images: images("other2d") },
  },
];

describe("buildManifest", () => {
  const m = buildManifest(fixture);

  it("maps each kind to /catalog-assets urls", () => {
    expect(m.classic).toMatchObject({
      kind: "pieces3d",
      version: 1,
      format: "glb",
      files: { model: "/catalog-assets/pieces3d/classic/v1/model.glb" },
      nodes,
    });
    expect(m["ink-classic"]!.files.wq).toBe("/catalog-assets/pieces2d/ink-classic/v1/wq.webp");
    expect(Object.keys(m["ink-classic"]!.files)).toHaveLength(12);
    expect(m.royal).toMatchObject({
      kind: "board",
      files: { theme: "/catalog-assets/boards/royal/v1/theme.json" },
    });
  });

  it("resolves helpers with default fallback", () => {
    expect(pieceImageUrl(m, "ink-classic", "wq")).toBe(
      "/catalog-assets/pieces2d/ink-classic/v1/wq.webp",
    );
    expect(pieceImageUrl(m, "other2d", "bk")).toBe("/catalog-assets/pieces2d/other2d/v1/bk.webp");
    expect(pieceImageUrl(m, "missing", "wq")).toBe(
      "/catalog-assets/pieces2d/ink-classic/v1/wq.webp",
    );
    // an id of the wrong kind also falls back
    expect(pieceImageUrl(m, "royal", "wq")).toBe("/catalog-assets/pieces2d/ink-classic/v1/wq.webp");
    expect(pieceModel(m, "nope")).toEqual({
      url: "/catalog-assets/pieces3d/classic/v1/model.glb",
      nodes,
    });
    expect(boardThemeUrl(m, "nope")).toBe("/catalog-assets/boards/royal/v1/theme.json");
  });
});
