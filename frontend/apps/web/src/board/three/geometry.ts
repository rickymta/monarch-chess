import type { Square } from "chess.js";
import type { PieceCode } from "@/catalog/types";

/**
 * Pure board math for the 3D renderer (no three.js import, so it is testable in jsdom).
 * World units: one square = 1, board centered at the origin on y = 0, white side toward +z.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

const FILES = "abcdefgh";

/** Largest footprint a piece may have, as a fraction of a square. */
export const MAX_FOOTPRINT = 0.8;
/** Small models are enlarged at most this much. */
export const MAX_UPSCALE = 1.25;

export function squareToWorld(sq: Square): { x: number; z: number } {
  const file = FILES.indexOf(sq.charAt(0));
  const rank = Number(sq.charAt(1));
  return { x: file - 3.5, z: 4.5 - rank };
}

export function worldToSquare(x: number, z: number): Square | undefined {
  const file = Math.floor(x + 4);
  const rank = Math.floor(4 - z) + 1;
  if (file < 0 || file > 7 || rank < 1 || rank > 8) return undefined;
  return `${FILES.charAt(file)}${rank}` as Square;
}

export interface Box {
  min: Vec3;
  max: Vec3;
}

function footprint(box: Box): number {
  const f = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
  return Number.isFinite(f) && f > 0 ? f : 0;
}

/**
 * One scale for a whole piece set: the widest node's footprint fits 0.8 of a square, never
 * enlarged above 1.25. Using one scale keeps the pieces' relative sizes as the designer made them.
 */
export function setScale(boxes: readonly Box[]): number {
  const widest = Math.max(0, ...boxes.map(footprint));
  return widest > 0 ? Math.min(MAX_UPSCALE, MAX_FOOTPRINT / widest) : 1;
}

/** Lift that puts a box's base on y = 0 after scaling. */
export function baseOffset(box: Box, scale: number): number {
  return Number.isFinite(box.min.y) ? -box.min.y * scale : 0;
}

/** Scale that fits one model's footprint into a square, and the lift that puts its base on y = 0. */
export function fitScale(box: Box): { scale: number; yOffset: number } {
  if (footprint(box) === 0 || !Number.isFinite(box.min.y)) return { scale: 1, yOffset: 0 };
  const scale = setScale([box]);
  return { scale, yOffset: baseOffset(box, scale) };
}

export interface PointerSample {
  x: number;
  y: number;
  t: number;
}

/** A press that stays within 5 px and lasts at most 300 ms is a click, not an orbit drag. */
export function isClick(down: PointerSample, up: PointerSample): boolean {
  return Math.hypot(up.x - down.x, up.y - down.y) <= 5 && up.t - down.t <= 300;
}

export interface GateEvent {
  button: number;
  isPrimary: boolean;
  pointerId: number;
  clientX: number;
  clientY: number;
  timeStamp: number;
}

/**
 * Tells a square click (primary left press and release in place) apart from orbit drags and
 * other buttons. Any other press clears a pending left press.
 */
export function createClickGate() {
  let pending: (PointerSample & { id: number }) | undefined;
  return {
    down(e: GateEvent): void {
      pending =
        e.button !== 0 || !e.isPrimary
          ? undefined
          : { x: e.clientX, y: e.clientY, t: e.timeStamp, id: e.pointerId };
    },
    up(e: GateEvent): boolean {
      const d = pending;
      pending = undefined;
      if (!d || d.id !== e.pointerId || e.button !== 0) return false;
      return isClick(d, { x: e.clientX, y: e.clientY, t: e.timeStamp });
    },
    cancel(): void {
      pending = undefined;
    },
  };
}

export interface PieceDiff {
  moves: { from: Square; to: Square; code: PieceCode }[];
  removes: { sq: Square; code: PieceCode }[];
  adds: { sq: Square; code: PieceCode }[];
}

function distance(a: Square, b: Square): number {
  const pa = squareToWorld(a);
  const pb = squareToWorld(b);
  return Math.max(Math.abs(pa.x - pb.x), Math.abs(pa.z - pb.z));
}

/**
 * Changes between two positions. Pieces that stay put are omitted; a piece that vanished from
 * one square and appeared on another with the same code becomes a move (nearest match first).
 */
export function diffPieces(
  prev: ReadonlyMap<Square, PieceCode>,
  next: ReadonlyMap<Square, PieceCode>,
): PieceDiff {
  const gone: { sq: Square; code: PieceCode }[] = [];
  for (const [sq, code] of prev) if (next.get(sq) !== code) gone.push({ sq, code });
  const adds: { sq: Square; code: PieceCode }[] = [];
  const moves: PieceDiff["moves"] = [];
  for (const [sq, code] of next) {
    if (prev.get(sq) === code) continue;
    let best: { sq: Square; code: PieceCode } | undefined;
    for (const g of gone) {
      if (g.code !== code) continue;
      if (!best || distance(g.sq, sq) < distance(best.sq, sq)) best = g;
    }
    if (best) {
      moves.push({ from: best.sq, to: sq, code });
      gone.splice(gone.indexOf(best), 1);
    } else {
      adds.push({ sq, code });
    }
  }
  return { moves, removes: gone, adds };
}
