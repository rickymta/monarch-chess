import { CanvasTexture, SRGBColorSpace } from "three";

/**
 * Canvas textures for the hall's signs: the floating name above a zone's gateway (fits the inner
 * panel of `Kit_SignFrame`, UV 0..1 upright) and the leaderboard backdrop (`Kit_ScreenFrame`).
 * The drawing functions only need a 2D context, so tests pass a recording fake.
 */

export const SIGN_SIZE = { w: 1024, h: 300 } as const;
export const BOARD_SIZE = { w: 1024, h: 576 } as const;
/** The app's heading face (index.html loads it; `--mk-font-heading` in the UI tokens). */
const HEADING_FAMILY = "Cinzel";
const SERIF = `${HEADING_FAMILY}, Georgia, 'Times New Roman', serif`;
const GOLD = "#e8c872";

/** Minimal 2D-context surface the drawing code uses (a real CanvasRenderingContext2D fits). */
export type Ctx2D = Pick<
  CanvasRenderingContext2D,
  | "fillRect"
  | "strokeRect"
  | "fillText"
  | "measureText"
  | "createLinearGradient"
  | "beginPath"
  | "moveTo"
  | "lineTo"
  | "stroke"
  | "save"
  | "restore"
> & {
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  shadowColor: string;
  shadowBlur: number;
};

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

/** Largest font size (px) at which `text` fits `maxWidth`, starting from `start`. */
export function fitFontSize(
  ctx: Pick<Ctx2D, "measureText" | "font">,
  text: string,
  maxWidth: number,
  start: number,
  min = 24,
): number {
  let size = start;
  while (size > min) {
    ctx.font = `700 ${size}px ${SERIF}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 4;
  }
  return size;
}

/** Paints a zone sign: dark panel, gold frame, the title in serif, a strip of the zone colour. */
export function drawSign(
  ctx: Ctx2D,
  w: number,
  h: number,
  title: string,
  color: number,
): { fontSize: number } {
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, "#241c16");
  bg.addColorStop(1, "#15100c");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 6;
  ctx.strokeRect(14, 14, w - 28, h - 28);
  ctx.lineWidth = 2;
  ctx.strokeRect(26, 26, w - 52, h - 52);
  // Accent in the zone colour under the title.
  ctx.fillStyle = hex(color);
  ctx.fillRect(w / 2 - 120, h - 74, 240, 8);
  const fontSize = fitFontSize(ctx, title, w - 160, 132);
  ctx.font = `700 ${fontSize}px ${SERIF}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = hex(color);
  ctx.shadowBlur = 18;
  ctx.fillStyle = "#f6ecd2";
  ctx.fillText(title, w / 2, h / 2 - 14);
  ctx.shadowBlur = 0;
  return { fontSize };
}

/** Paints the leaderboard backdrop: a title and glowing placeholder rows (gold first). */
export function drawBoard(ctx: Ctx2D, w: number, h: number, title: string): void {
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, "#1c242c");
  bg.addColorStop(1, "#10151a");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const fontSize = fitFontSize(ctx, title, w - 160, 84);
  ctx.font = `700 ${fontSize}px ${SERIF}`;
  ctx.fillStyle = GOLD;
  ctx.fillText(title, w / 2, 86);
  for (let i = 0; i < 5; i++) {
    const rw = (w - 200) * (1 - i * 0.13);
    ctx.fillStyle = i === 0 ? GOLD : "#8fb7d9";
    ctx.fillRect(100, 170 + i * 74, rw, 30);
  }
}

export interface CanvasPanel {
  texture: CanvasTexture;
  dispose(): void;
}

function panel(
  w: number,
  h: number,
  paint: (ctx: Ctx2D) => void,
  onChange?: () => void,
  doc: Document = document,
): CanvasPanel {
  const canvas = doc.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (ctx) paint(ctx);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  let gone = false;
  // The heading font loads lazily: repaint once it is there (it would be the fallback otherwise).
  const fonts = doc.fonts;
  if (ctx && fonts && typeof fonts.load === "function") {
    void fonts
      .load(`700 48px ${HEADING_FAMILY}`)
      .then(() => {
        if (gone) return;
        paint(ctx);
        texture.needsUpdate = true;
        onChange?.();
      })
      .catch(() => undefined);
  }
  return {
    texture,
    dispose: () => {
      gone = true;
      texture.dispose();
    },
  };
}

export function createSignTexture(
  title: string,
  color: number,
  onChange?: () => void,
): CanvasPanel {
  return panel(
    SIGN_SIZE.w,
    SIGN_SIZE.h,
    (c) => drawSign(c, SIGN_SIZE.w, SIGN_SIZE.h, title, color),
    onChange,
  );
}

export function createBoardTexture(title: string, onChange?: () => void): CanvasPanel {
  return panel(
    BOARD_SIZE.w,
    BOARD_SIZE.h,
    (c) => drawBoard(c, BOARD_SIZE.w, BOARD_SIZE.h, title),
    onChange,
  );
}
