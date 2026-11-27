/**
 * Pure state machine for moving between the hall and a zone's interior scene:
 *
 *   hall ──enter──▶ fading-out ──swap──▶ fading-in ──▶ interior
 *   interior ──exit──▶ fading-out ──swap──▶ fading-in ──▶ hall
 *
 * Time is fed in by the render loop; nothing here touches the DOM or three.js.
 */

export type Phase = "hall" | "fading-out" | "fading-in" | "interior";
export type Direction = "enter" | "exit";

export interface Transition {
  readonly phase: Phase;
  readonly direction: Direction;
  /** Seconds spent in the current fading phase. */
  readonly elapsed: number;
  readonly reduced: boolean;
}

export const FADE_SECONDS = 0.5;
export const REDUCED_FADE_SECONDS = 0.15;

export const fadeSeconds = (reduced: boolean) => (reduced ? REDUCED_FADE_SECONDS : FADE_SECONDS);

export function createTransition(reduced = false): Transition {
  return { phase: "hall", direction: "enter", elapsed: 0, reduced };
}

/** True while a fade runs (input is locked). */
export const isBusy = (t: Transition) => t.phase === "fading-out" || t.phase === "fading-in";

/** Which scene should be drawn right now. */
export function visibleScene(t: Transition): "hall" | "interior" {
  switch (t.phase) {
    case "hall":
      return "hall";
    case "interior":
      return "interior";
    case "fading-out":
      return t.direction === "enter" ? "hall" : "interior";
    case "fading-in":
      return t.direction === "enter" ? "interior" : "hall";
  }
}

/** Begins entering (from the hall) or leaving (from the interior); ignored in any other phase. */
export function startTransition(t: Transition, direction: Direction): Transition {
  const from = direction === "enter" ? "hall" : "interior";
  if (t.phase !== from) return t;
  return { ...t, phase: "fading-out", direction, elapsed: 0 };
}

export interface Advance {
  state: Transition;
  /** The scenes swapped during this step (the screen is fully black): the new visible scene. */
  swapped?: "hall" | "interior";
  /** The transition finished during this step. */
  finished?: boolean;
}

/** Advances by `dt` seconds. A large `dt` can pass the swap and finish in one step. */
export function advance(t: Transition, dt: number): Advance {
  if (!isBusy(t)) return { state: t };
  const dur = fadeSeconds(t.reduced);
  const elapsed = t.elapsed + Math.max(0, dt);
  if (t.phase === "fading-out") {
    if (elapsed < dur) return { state: { ...t, elapsed } };
    const next: Transition = { ...t, phase: "fading-in", elapsed: 0 };
    const rest = advance(next, elapsed - dur);
    return {
      state: rest.state,
      swapped: t.direction === "enter" ? "interior" : "hall",
      finished: rest.finished,
    };
  }
  if (elapsed < dur) return { state: { ...t, elapsed } };
  return {
    state: { ...t, phase: t.direction === "enter" ? "interior" : "hall", elapsed: 0 },
    finished: true,
  };
}

const ease = (x: number) => x * x * (3 - 2 * x);

/** Opacity of the black cover, 0 (clear) .. 1 (black). */
export function blackAlpha(t: Transition): number {
  const k = Math.min(1, t.elapsed / fadeSeconds(t.reduced));
  if (t.phase === "fading-out") return ease(k);
  if (t.phase === "fading-in") return 1 - ease(k);
  return 0;
}

/**
 * How far the camera has flown towards the zone, 0..1: rises while fading out and falls while
 * fading in (the pull-back). Always 0 with reduced motion.
 */
export function flyProgress(t: Transition): number {
  if (t.reduced) return 0;
  const k = Math.min(1, t.elapsed / fadeSeconds(t.reduced));
  if (t.phase === "fading-out") return ease(k);
  if (t.phase === "fading-in") return 1 - ease(k);
  return 0;
}
