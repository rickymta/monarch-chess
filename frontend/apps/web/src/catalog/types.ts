export type PieceCode =
  "wp" | "wn" | "wb" | "wr" | "wq" | "wk" | "bp" | "bn" | "bb" | "br" | "bq" | "bk";

export const PIECE_CODES: readonly PieceCode[] = [
  "wp",
  "wn",
  "wb",
  "wr",
  "wq",
  "wk",
  "bp",
  "bn",
  "bb",
  "br",
  "bq",
  "bk",
];

/** One item of `backend-go/db/assetseed/catalog.json`. Note the seed kind for boards is plural. */
export interface SeedItem {
  id: string;
  kind: "pieces3d" | "pieces2d" | "boards";
  name?: string;
  is_default?: boolean;
  version: number;
  format: string;
  manifest: {
    path?: string;
    nodes?: Record<PieceCode, string>;
    images?: Record<PieceCode, string>;
  };
}

export interface ManifestEntry {
  kind: "pieces3d" | "pieces2d" | "board";
  version: number;
  format: string;
  isDefault: boolean;
  /** pieces3d: `{ model }`; pieces2d: one url per piece code; board: `{ theme }`. */
  files: Record<string, string>;
  /** pieces3d only: piece code to GLB node name. */
  nodes?: Record<PieceCode, string>;
}

export type CatalogManifest = Record<string, ManifestEntry>;

export interface BoardTheme {
  light: string;
  dark: string;
  frame: string;
  trim: string;
}
